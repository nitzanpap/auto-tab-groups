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
  /**
   * Sorts tab groups alphabetically by title (A-Z or Z-A) in the current
   * window and keeps them right after the pinned tabs, so ungrouped tabs end
   * up after every group. When indexing is enabled, applies numbered
   * prefixes to titles.
   *
   * Only groups are moved, never ungrouped tabs, and a group already in its
   * slot is not moved.
   */
  async sortGroups(): Promise<void> {
    const tabGroups = browser.tabGroups as unknown as TabGroupsWithMove | undefined

    if (!tabGroups?.move) {
      console.log("[TabSortService] tabGroups.move unavailable, skipping sort")
      return
    }

    try {
      const currentWindow = await browser.windows.getCurrent()
      if (!currentWindow.id) {
        return
      }

      const queriedGroups = await tabGroups.query({ windowId: currentWindow.id })

      if (queriedGroups.length === 0) {
        return
      }

      // browser.tabGroups.query() does not return groups in visual tab-strip
      // order (it's stable by creation/ID). Derive visual order from the
      // first tab of each group in tab-index order, so groups with the same
      // title keep their current order. Falls back to queried order if no
      // tabs resolve groups (e.g., in tests).
      const tabsByIndex = await tabsInStripOrder(currentWindow.id)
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
        const strip = await tabsInStripOrder(currentWindow.id)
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
   * Removes all index prefixes from group titles in the current window.
   * Called when the indexing feature is disabled.
   */
  async stripAllIndexPrefixes(): Promise<void> {
    try {
      if (!browser.tabGroups) return

      const currentWindow = await browser.windows.getCurrent()
      if (!currentWindow.id) return

      const groups = await browser.tabGroups.query({ windowId: currentWindow.id })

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
  async applySorting(): Promise<void> {
    if (tabGroupState.sortGroupsAlphabetically) {
      await this.sortGroups()
    }
  }
}

export const tabSortService = new TabSortService()
