/**
 * Handles sorting of tab groups: pinned tabs, then the sorted groups, then
 * ungrouped tabs. Browser is SSOT — reads current state, computes desired
 * order, applies moves.
 *
 * Minimizes visual flash by moving only groups that are out of their slot.
 */

import { withTabEditRetry } from "../utils/withTabEditRetry"
import { tabGroupState } from "./TabGroupState"

/**
 * tabGroups API with move(), which Chrome and Firefox have but the
 * webextension-polyfill types lack
 */
interface TabGroupsWithMove {
  move(groupId: number, moveProperties: { index: number }): Promise<void>
  query(
    queryInfo: Record<string, unknown>
  ): Promise<Array<{ id: number; title?: string; windowId: number }>>
}

const INDEX_PREFIX_PATTERN = /^\d+\. /

/**
 * Strips a leading index prefix (e.g., "1. GitHub" → "GitHub").
 * Returns the title unchanged if no prefix is present.
 */
export function stripIndexPrefix(title: string): string {
  return title.replace(INDEX_PREFIX_PATTERN, "")
}

/** A window's tabs in tab-strip order */
async function tabsInStripOrder(windowId: number) {
  const tabs = await browser.tabs.query({ windowId })
  return [...tabs].sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
}

/**
 * Counts the groups, in desired order, that already sit together right after
 * the pinned tabs, and returns the tab index just past them. Positions in
 * tabsByIndex are tab indices, since the query covers the whole window.
 */
function countGroupsInPlace(
  tabsByIndex: Array<{ groupId?: number; pinned?: boolean }>,
  desiredOrder: Array<{ id: number }>
): { placed: number; nextIndex: number } {
  let i = tabsByIndex.filter(tab => tab.pinned).length
  let placed = 0
  while (placed < desiredOrder.length && tabsByIndex[i]?.groupId === desiredOrder[placed].id) {
    while (tabsByIndex[i]?.groupId === desiredOrder[placed].id) i++
    placed++
  }
  return { placed, nextIndex: i }
}

class TabSortService {
  /** Settles once the changes to the order and numbers asked for so far are made */
  private lastTurn: Promise<void> = Promise.resolve()

  /** Sorts that haven't begun yet, by window: more requests can share them */
  private waitingSorts = new Map<number, Promise<void>>()

  /**
   * One at a time: a sort works from the groups it found when it began, so one
   * still running would undo the order of a later one that knows a newer group.
   * The work must never wait for another turn.
   */
  private inTurn(work: () => Promise<void>): Promise<void> {
    this.lastTurn = this.lastTurn.then(work, work)
    return this.lastTurn
  }

  /** The window in use, or undefined if the browser can't say */
  private async currentWindowId(): Promise<number | undefined> {
    try {
      return (await browser.windows.getCurrent()).id
    } catch (error) {
      console.error("[TabSortService] Error finding the current window:", error)
      return undefined
    }
  }

  /** Sorts a window's groups, the current window's unless given, see sortWindow */
  async sortGroups(inWindowId?: number): Promise<void> {
    // Right away: another window may be in use by the time the sort begins
    const windowId = inWindowId ?? (await this.currentWindowId())
    if (!windowId) return

    const waiting = this.waitingSorts.get(windowId)
    if (waiting) return await waiting

    const sort = this.inTurn(() => {
      this.waitingSorts.delete(windowId)
      return this.sortWindow(windowId)
    })
    this.waitingSorts.set(windowId, sort)
    await sort
  }

  /**
   * Sorts tab groups alphabetically by title (A-Z or Z-A) in a window, and
   * keeps them right after the pinned tabs, so ungrouped tabs end up after
   * every group. When indexing is enabled, applies numbered prefixes to titles.
   *
   * Only groups are moved, never ungrouped tabs, and a group already in its
   * slot is not moved.
   */
  private async sortWindow(windowId: number): Promise<void> {
    const tabGroups = browser.tabGroups as unknown as TabGroupsWithMove | undefined

    if (!tabGroups?.move) {
      console.log("[TabSortService] tabGroups.move unavailable, skipping sort")
      return
    }

    try {
      const queriedGroups = await tabGroups.query({ windowId })

      if (queriedGroups.length === 0) {
        return
      }

      // browser.tabGroups.query() does not return groups in visual tab-strip
      // order (it's stable by creation/ID). Derive visual order from the
      // first tab of each group in tab-index order, so groups with the same
      // title keep their current order. Falls back to queried order if no
      // tabs resolve groups (e.g., in tests).
      const tabsByIndex = await tabsInStripOrder(windowId)
      const groupById = new Map(queriedGroups.map(g => [g.id, g]))
      const visualGroupIds: number[] = []
      const seenGroupIds = new Set<number>()
      for (const tab of tabsByIndex) {
        const gid = tab.groupId
        if (gid && gid !== -1 && !seenGroupIds.has(gid) && groupById.has(gid)) {
          seenGroupIds.add(gid)
          visualGroupIds.push(gid)
        }
      }
      const groups =
        visualGroupIds.length > 0
          ? visualGroupIds
              .map(id => groupById.get(id))
              .filter((g): g is NonNullable<typeof g> => g !== undefined)
          : queriedGroups

      // Compute desired alphabetical order by stripped title, respecting
      // the configured direction ("asc" = A-Z, "desc" = Z-A)
      const directionFactor = tabGroupState.sortGroupsDirection === "desc" ? -1 : 1
      const sorted = [...groups].sort(
        (a, b) =>
          directionFactor *
          stripIndexPrefix(a.title ?? "").localeCompare(
            stripIndexPrefix(b.title ?? ""),
            undefined,
            {
              sensitivity: "base"
            }
          )
      )

      console.log(
        `[TabSortService] sortGroups: direction=${tabGroupState.sortGroupsDirection}`,
        "current=",
        groups.map(g => g.title),
        "desired=",
        sorted.map(g => g.title)
      )

      // Update index prefixes if enabled (title-only, no moves yet)
      if (tabGroupState.indexGroupTitles) {
        // Groups without a name get no number: one just created has none until
        // its creator sets it, and a number would replace the name set meanwhile
        let position = 0
        for (const group of sorted) {
          const strippedTitle = stripIndexPrefix(group.title || "")
          const indexedTitle = strippedTitle ? `${++position}. ${strippedTitle}` : ""

          if ((group.title || "") !== indexedTitle) {
            await withTabEditRetry(() =>
              browser.tabGroups.update(group.id, { title: indexedTitle })
            )
          }
        }
      }

      // Ungrouped tabs are never moved: Firefox puts a tab moved to the end of
      // the strip into the group sitting last there. Instead, the next group
      // in sorted order goes right after the groups already in order, which
      // is always a move to the left. The strip is read again before each
      // move, since the renames above and other tab events shift tab indices.
      for (let step = 0; step < sorted.length; step++) {
        const strip = await tabsInStripOrder(windowId)
        const { placed, nextIndex } = countGroupsInPlace(strip, sorted)
        if (placed === sorted.length) break
        await withTabEditRetry(() => tabGroups.move(sorted[placed].id, { index: nextIndex }))
        await new Promise(resolve => setTimeout(resolve, 10))
      }
    } catch (error) {
      console.error("[TabSortService] Error sorting groups:", error)
    }
  }

  /**
   * Removes all index prefixes from group titles, in every window. A number
   * left behind would keep new tabs from finding their group.
   * Called when the indexing feature is disabled.
   */
  stripAllIndexPrefixes(): Promise<void> {
    // Numbers may be turned on again meanwhile, which takes a sort after this one
    this.waitingSorts.clear()
    return this.inTurn(() => this.stripPrefixes())
  }

  private async stripPrefixes(): Promise<void> {
    try {
      if (!browser.tabGroups) return

      const groups = await browser.tabGroups.query({})

      for (const group of groups) {
        const strippedTitle = stripIndexPrefix(group.title || "")
        if (group.title !== strippedTitle) {
          await withTabEditRetry(() => browser.tabGroups.update(group.id, { title: strippedTitle }))
        }
      }
    } catch (error) {
      console.error("[TabSortService] Error stripping index prefixes:", error)
    }
  }

  /**
   * Applies sorting if the setting is enabled.
   * Called after grouping operations complete.
   */
  async applySorting(inWindowId?: number): Promise<void> {
    if (tabGroupState.sortGroupsAlphabetically) {
      await this.sortGroups(inWindowId)
    }
  }
}

export const tabSortService = new TabSortService()
