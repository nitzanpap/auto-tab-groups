/**
 * Simplified Tab Group Service - Browser as SSOT
 * Uses browser state as the single source of truth, no complex state management
 */

import type { Browser } from "wxt/browser"
import type { CustomRule, TabGroupColor } from "../types"
import { getRandomTabGroupColor } from "../utils/Constants"
import { extractDomain, getDomainDisplayName } from "../utils/DomainUtils"
import { getGroupColor, groupColorMapping, updateGroupColor } from "../utils/storage"
import { withTabEditRetry } from "../utils/withTabEditRetry"
import { type MatchedRule, rulesService } from "./RulesService"
import { tabGroupState } from "./TabGroupState"
import { stripIndexPrefix, tabSortService } from "./TabSortService"

/**
 * One group's tabs moving to the window that already holds most of that group
 */
export interface ConsolidationMove {
  title: string
  fromWindowId: number
  toWindowId: number
  tabIds: number[]
}

/**
 * Collapse state result
 */
interface CollapseState {
  isCollapsed: boolean
}

/** Put a moved-out tab back at most this many times per window (#109) */
const MAX_REFILES = 3
const REFILE_WINDOW_MS = 60_000

/** What is known about the page in a tab, in rules-only mode */
interface PageNote {
  /** The group the page belongs in. Null if none, or if the user chose the tab's place. */
  group: string | null
  /** Whether the page has loaded and has its title, so only the title can still change */
  isSettled: boolean
}

/** Where the browser session keeps a tab's PageNote */
const pageNoteKey = (tabId: number) => `page:${tabId}`

class TabGroupServiceSimplified {
  private recentlyCreatedTabIds = new Set<number>()
  private processingTabs = new Map<number, Promise<boolean>>()
  /** Tabs to go over again, and whether the user asked for that */
  private missedUpdates = new Map<number, boolean>()
  // ponytail: entries for closed tabs linger until the service worker restarts; tiny
  private refileTimes = new Map<number, number[]>()
  /** The address of tabs that went to another page since their PageNote was written */
  private newPages = new Map<number, string>()
  /** Tabs whose page has reported its title */
  private titledPages = new Set<number>()
  private bulkOperationInProgress = false
  private windowsToSortAfterBulk = new Set<number>()
  private groupingUnviewedTabs = false
  private lastTurn: Promise<unknown> = Promise.resolve()
  private nextThresholdCheck: Promise<void> | null = null

  /**
   * Files tabs one at a time. Handled together, several could each find that
   * their group doesn't exist yet, and each make one. A tab can change while it
   * waits, so look at it in the turn, not before.
   *
   * Work done in a turn must not wait for another turn: that would be waiting
   * for itself, and all grouping would stop.
   *
   * ponytail: one line for all windows and groups. A browser call that never
   * answers holds up the rest until the background worker restarts; give turns
   * a time limit if that turns out to happen.
   */
  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const turn = this.lastTurn.then(work)
    this.lastTurn = turn.catch(() => {})
    return turn
  }

  markAsNewTab(tabId: number): void {
    this.recentlyCreatedTabIds.add(tabId)
  }

  private consumeNewTabFlag(tabId: number): boolean {
    return this.recentlyCreatedTabIds.delete(tabId)
  }

  /**
   * Whether this tab was opened in the background and the user hasn't switched
   * to it yet, with the "wait until I view it" setting on.
   *
   * Filing a tab the moment it appears is what makes it seem to vanish: you
   * middle-click a search result, look away, and it has been moved to a group
   * elsewhere in the strip before you ever saw it. Waiting until the tab is
   * activated leaves it next to the tab it came from, where you expect it, and
   * changes nothing for tabs that open in the foreground — those are active
   * immediately, so they group exactly as before.
   *
   * Only applies to tabs opened from another tab (openerTabId) that this
   * service saw created, so restored sessions and address-bar tabs are
   * untouched.
   */
  private shouldWaitForFirstView(tab: Browser.tabs.Tab): boolean {
    if (!tabGroupState.deferGroupingUntilSeen || this.groupingUnviewedTabs) return false
    if (tab.active) return false
    if (!tab.openerTabId) return false
    return tab.id !== undefined && this.recentlyCreatedTabIds.has(tab.id)
  }

  /**
   * Whether this is Firefox View: a hidden tab behind a button of its own, and
   * blank at first. In a group, it would keep that group on screen without
   * anything to see or close in it.
   */
  private isFirefoxView(tab: Browser.tabs.Tab): boolean {
    const { hidden } = tab as { hidden?: boolean } // Only Firefox has it
    return hidden === true && /^about:(blank|firefoxview)\b/.test(tab.url || "")
  }

  /**
   * Checks if a URL is a new tab URL
   */
  isNewTabUrl(url: string): boolean {
    if (!url || typeof url !== "string") {
      return false
    }

    const newTabUrls = [
      "chrome://newtab/",
      "chrome-extension://",
      "moz-extension://",
      "about:newtab",
      "about:home",
      "edge://newtab/",
      "about:blank"
    ]

    return newTabUrls.some(newTabUrl => url.startsWith(newTabUrl))
  }

  /**
   * Handles a tab update - moves tab to correct group based on its current URL
   */
  async handleTabUpdate(tabId: number, forceGrouping = false): Promise<boolean> {
    // Never process the same tab twice at once. The update may carry a new
    // address though, such as the real one of a tab that opened blank, so go
    // over the tab again afterwards.
    const running = this.processingTabs.get(tabId)
    if (running) {
      console.log(`[TabGroupService] Tab ${tabId} already being processed, will check it again`)
      this.missedUpdates.set(tabId, forceGrouping || this.missedUpdates.get(tabId) === true)
      return await running
    }

    const processing = this.processTab(tabId, forceGrouping)
    this.processingTabs.set(tabId, processing)
    return await processing
  }

  /** Files a tab, and again for as long as updates came in meanwhile */
  private async processTab(tabId: number, forceGrouping: boolean): Promise<boolean> {
    try {
      let result = false
      let force: boolean | undefined = forceGrouping

      while (force !== undefined) {
        const isForced: boolean = force
        const moved = await this.inTurn(() => this._doHandleTabUpdate(tabId, isForced))
        if (moved) {
          // Its group may be in another window than the one in use
          const tab = await browser.tabs.get(tabId).catch(() => null)
          if (!this.bulkOperationInProgress) await tabSortService.applySorting(tab?.windowId)
          else if (tab) this.windowsToSortAfterBulk.add(tab.windowId)
        }
        result = moved || result

        force = this.missedUpdates.get(tabId)
        this.missedUpdates.delete(tabId)
      }

      return result
    } finally {
      // Right after the last look at missedUpdates, so no update falls in between
      this.processingTabs.delete(tabId)
    }
  }

  /** Sorts the window in use, and any others where tabs were filed meanwhile */
  private async finishBulkOperation(): Promise<void> {
    this.bulkOperationInProgress = false
    const windowIds = [...this.windowsToSortAfterBulk]
    this.windowsToSortAfterBulk.clear()

    await tabSortService.applySorting()
    for (const windowId of windowIds) await tabSortService.applySorting(windowId)
  }

  private async _doHandleTabUpdate(tabId: number, forceGrouping: boolean): Promise<boolean> {
    if (!forceGrouping && !tabGroupState.autoGroupingEnabled) return await this.leaveAlone(tabId)

    try {
      console.log(`[TabGroupService] Processing tab ${tabId}`)

      const tab = await browser.tabs.get(tabId)
      console.log(`[TabGroupService] Tab URL: ${tab.url}`)

      // Skip pinned tabs
      if (tab.pinned) {
        console.log(`[TabGroupService] Tab ${tabId} is pinned, skipping`)
        return await this.leaveAlone(tabId)
      }

      // Never move a tab out of a group the user marked protected. This runs
      // before every grouping path — rules, domain, catch-all and the
      // below-threshold ungroup — so protection holds everywhere.
      if (await this.isInProtectedGroup(tab)) {
        console.log(`[TabGroupService] Tab ${tabId} is in a protected group, leaving it alone`)
        return await this.leaveAlone(tabId)
      }

      // Same for a group we didn't create: one the user made by hand, or one
      // another extension manages, often under a title that changes (#96).
      if (tab.groupId && tab.groupId !== -1 && !(await this.isOwnGroupId(tab.groupId))) {
        console.log(`[TabGroupService] Tab ${tabId} is in a group we didn't create, leaving it`)
        return await this.leaveAlone(tabId)
      }

      if (this.isFirefoxView(tab)) {
        // Earlier versions did put it in a group
        if (tab.groupId && tab.groupId !== -1) {
          await withTabEditRetry(() => browser.tabs.ungroup([tabId]))
        }
        return await this.leaveAlone(tabId)
      }

      // Leave a background tab where it was opened until the user looks at it.
      // forceGrouping bypasses this, so "Group Tabs" still files everything.
      if (!forceGrouping && this.shouldWaitForFirstView(tab)) {
        console.log(`[TabGroupService] Tab ${tabId} not viewed yet, leaving it next to its opener`)
        return false
      }

      // Check if this is a system URL and user has disabled grouping system tabs.
      // systemGroupEnabled wins over forceGrouping: when the System group is off
      // it must never appear, not even from an explicit "Group Tabs" click.
      if (!tabGroupState.systemGroupEnabled || (!forceGrouping && !tabGroupState.groupNewTabs)) {
        const domain = extractDomain(tab.url || "", false)
        if (domain === "system") {
          console.log(
            `[TabGroupService] Tab ${tabId} has a system URL and grouping system tabs is disabled`
          )
          return await this.skipSystemPage(tabId, tab)
        }
      }

      // Check blacklist rules — if matched, ungroup the tab and skip all grouping
      const blacklistMatch = await rulesService.findBlacklistMatch(tab.url || "", tab.title)
      if (blacklistMatch) {
        console.log(
          `[TabGroupService] Tab ${tabId} matches blacklist rule "${blacklistMatch.name}", skipping grouping`
        )
        if (tab.groupId && tab.groupId !== -1) {
          await withTabEditRetry(() => browser.tabs.ungroup([tabId]))
        }
        return await this.leaveAlone(tabId)
      }

      // Handle rules-only mode
      if (tabGroupState.groupByMode === "rules-only") {
        const customRule = await rulesService.findMatchingRule(tab.url || "", tab.title)

        // Handle system URLs
        const domain = extractDomain(tab.url || "", false)
        if (!customRule && domain === "system") {
          if (!tabGroupState.systemGroupEnabled) return false
          return await this.moveTabToTargetGroup(tabId, tab, "System", null, "grey")
        }

        // Nothing matched — fall back to a catch-all ("*") rule if the user has one
        const effectiveRule =
          customRule ?? (await rulesService.findCatchAllRule(tab.url || "", tab.title))

        if (!effectiveRule) {
          console.log(`[TabGroupService] Rules-only mode: No rule found for ${tab.url}`)
          return await this.leaveGroupOfLastPage(tabId, tab)
        }

        const groupName = effectiveRule.effectiveGroupName || effectiveRule.name
        return await this.moveTabToTargetGroup(tabId, tab, groupName, effectiveRule)
      }

      // Domain/subdomain mode
      const expectedTitle = await this.getExpectedGroupTitle(tab)
      if (!expectedTitle) {
        console.log(`[TabGroupService] No domain extracted, skipping`)
        return false
      }

      const customRule = await rulesService.findMatchingRule(tab.url || "", tab.title)

      console.log(`[TabGroupService] Expected group title: "${expectedTitle}"`)

      return await this.moveTabToTargetGroup(tabId, tab, expectedTitle, customRule)
    } catch (error) {
      console.error(`[TabGroupService] Error processing tab ${tabId}:`, error)
      return false
    }
  }

  /**
   * Notes are kept for the browser session, because the worker is usually
   * restarted before a tab goes to its next page.
   *
   * ponytail: those of closed tabs stay until the browser closes; tiny
   */
  private async setPageNote(tabId: number, note: PageNote): Promise<void> {
    if (tabGroupState.groupByMode !== "rules-only") return
    try {
      await browser.storage.session.set({ [pageNoteKey(tabId)]: note })
    } catch (error) {
      console.warn(`[TabGroupService] Could not write a note about tab ${tabId}:`, error)
    }
  }

  private async getPageNote(tabId: number): Promise<PageNote | undefined> {
    if (tabGroupState.groupByMode !== "rules-only") return undefined
    const key = pageNoteKey(tabId)
    try {
      return (await browser.storage.session.get(key))[key] as PageNote | undefined
    } catch (error) {
      console.warn(`[TabGroupService] Could not read the note about tab ${tabId}:`, error)
      return undefined
    }
  }

  /** Notes that the page in a tab belongs in this group */
  private async notePageGroup(tabId: number, tab: Browser.tabs.Tab, group: string): Promise<void> {
    const last = await this.getPageNote(tabId)
    const newPage = this.newPages.get(tabId)
    // It may have gone to yet another page while it was being moved
    const isOutdated = newPage !== undefined && newPage !== tab.url
    if (!isOutdated) this.newPages.delete(tabId)
    const wasSettled = newPage === undefined && last?.isSettled === true
    const hasLoaded = !isOutdated && tab.status !== "loading" && this.titledPages.has(tabId)
    await this.setPageNote(tabId, { group, isSettled: wasSettled || hasLoaded })
  }

  /**
   * For a page that isn't filed. From here on, whichever group the tab is in is
   * where the user wants it.
   */
  private async leaveAlone(tabId: number): Promise<false> {
    this.newPages.delete(tabId)
    await this.setPageNote(tabId, { group: null, isSettled: false })
    return false
  }

  /** Call when a tab goes to another page, before filing it */
  markNewPage(tabId: number, url: string): void {
    this.newPages.set(tabId, url)
    this.titledPages.delete(tabId)
  }

  /** Call when a tab gets a new title, before filing it */
  markNewTitle(tabId: number): void {
    this.titledPages.add(tabId)
  }

  /**
   * Call when the mode changes: notes are only kept up to date in rules-only
   * mode. Nothing else is in the session storage.
   */
  async forgetPages(): Promise<void> {
    await this.inTurn(async () => {
      try {
        await browser.storage.session.clear()
      } catch (error) {
        console.warn("[TabGroupService] Could not clear the notes about tabs:", error)
      }
    })
  }

  /**
   * A link opens in the group of the tab it is in, so for the new tab the page
   * with the link counts as its last one. Noted as soon as the tab opens: when
   * its turn comes, the other tab may have gone elsewhere, or the user may have
   * put this one in a group.
   */
  async noteOpenedFromGroup(tab: Browser.tabs.Tab): Promise<void> {
    const { id, openerTabId, groupId } = tab
    if (id === undefined || openerTabId === undefined || !groupId || groupId === -1) return

    // An empty tab is there because the user opened it in the group. In Firefox,
    // a link starts out as about:blank.
    const address = tab.pendingUrl || tab.url || ""
    if (address !== "about:blank" && this.isNewTabUrl(address)) return

    await this.inTurn(async () => {
      const title = (await this.getPageNote(openerTabId))?.group
      if (!title) return
      // The user may have moved the other tab to a group its page isn't for
      const group = await browser.tabGroups.get(groupId).catch(() => null)
      if (group && this.hasTitle(group, title)) {
        await this.setPageNote(id, { group: title, isSettled: false })
      }
    })
  }

  /**
   * Writes the missing notes about open tabs, in every window. They are lost
   * when the extension is updated, for example.
   */
  private async noteOpenPages(): Promise<void> {
    if (tabGroupState.groupByMode !== "rules-only" || !browser.tabGroups) return
    try {
      const notes = await browser.storage.session.get(null)
      const groups = await browser.tabGroups.query({})
      for (const tab of await browser.tabs.query({})) {
        const group = groups.find(({ id }) => id === tab.groupId)
        if (tab.id === undefined || !tab.url || pageNoteKey(tab.id) in notes) continue

        const title = group && (await this.getExpectedGroupTitle(tab))
        // While it loads, its title may still match a rule
        const mayStillMatch = group && tab.status === "loading" && rulesService.hasTitleRules()
        if (title && this.hasTitle(group, title)) await this.notePageGroup(tab.id, tab, title)
        else if (!mayStillMatch) await this.leaveAlone(tab.id)
      }
    } catch (error) {
      console.warn("[TabGroupService] Could not write notes about the open tabs:", error)
    }
  }

  /** Browser pages aren't filed, but in rules-only mode they don't stay in a rule's group */
  private async skipSystemPage(tabId: number, tab: Browser.tabs.Tab): Promise<boolean> {
    if (tabGroupState.groupByMode !== "rules-only") return false
    if (await rulesService.findMatchingRule(tab.url || "", tab.title)) return false
    return await this.leaveGroupOfLastPage(tabId, tab)
  }

  /**
   * Takes a tab that no rule matches out of its group, if its last page is why
   * it's there. A tab that the user put in the group stays.
   */
  private async leaveGroupOfLastPage(tabId: number, tab: Browser.tabs.Tab): Promise<boolean> {
    // Its page is still to come
    if (!tab.url || tab.url === "about:blank") return false

    const isGrouped = tab.groupId && tab.groupId !== -1
    const group = isGrouped ? await browser.tabGroups.get(tab.groupId) : null
    const note = await this.getPageNote(tabId)
    if (!group || !note?.group || !this.hasTitle(group, note.group)) {
      return await this.leaveAlone(tabId)
    }

    if (rulesService.hasTitleRules()) {
      // Only its title changed. If tabs left for that, a page that keeps
      // changing its title would make its tab jump in and out of the group.
      if (note.isSettled && !this.newPages.has(tabId)) return false

      // The title is still to come, and a rule may match it
      if (tab.status === "loading") {
        this.newPages.delete(tabId)
        await this.setPageNote(tabId, { ...note, isSettled: false })
        return false
      }
    }

    await withTabEditRetry(() => browser.tabs.ungroup([tabId]))
    await this.disbandIfTooSmall(group.id)
    await this.leaveAlone(tabId)
    return true
  }

  /** Whether a group goes by this title, with or without its sort number */
  private hasTitle(group: Pick<Browser.tabGroups.TabGroup, "title">, title: string): boolean {
    return group.title === title || stripIndexPrefix(group.title || "") === title
  }

  /**
   * Whether a group title is on the user's protected list.
   * Titles are compared with any sort-index prefix stripped, so protection
   * survives the "number groups" setting being toggled.
   */
  isProtectedTitle(title: string | undefined): boolean {
    if (tabGroupState.protectedGroupTitles.length === 0) return false
    if (!title) return false
    return tabGroupState.protectedGroupTitles.includes(stripIndexPrefix(title))
  }

  /**
   * Whether a tab currently sits in a group the user marked protected.
   * Cheap no-op when nothing is protected, which is the default.
   */
  private async isInProtectedGroup(tab: Browser.tabs.Tab): Promise<boolean> {
    if (tabGroupState.protectedGroupTitles.length === 0) return false
    if (!tab.groupId || tab.groupId === -1) return false
    if (!browser.tabGroups) return false

    try {
      const group = await browser.tabGroups.get(tab.groupId)
      return this.isProtectedTitle(group?.title)
    } catch {
      // Group vanished between reads — nothing to protect
      return false
    }
  }

  /**
   * Whether a group is one this extension would have built itself.
   *
   * Other extensions create and manage their own tab groups, and they often
   * name them per session, so no title list can protect them (#96). The
   * cheapest reliable signal is the title: if it is not a title Auto Tab
   * Groups produces, the group belongs to someone else and we leave it alone.
   *
   * A title counts as ours when it is "System", an enabled rule's name, a
   * title we have created before, or the title a tab currently in the group
   * would be filed under. Untitled groups are never ours — every group this
   * extension creates gets a title.
   *
   * This runs on every URL change of a grouped tab, so the group's tabs are
   * only fetched when the title alone doesn't settle it.
   */
  private async isOwnGroup(
    group: Pick<Browser.tabGroups.TabGroup, "id" | "title">
  ): Promise<boolean> {
    const title = stripIndexPrefix(group.title || "")
    if (!title) return false
    if (title === "System") return true

    const rules = Object.values(tabGroupState.getCustomRulesObject())
    if (rules.some(rule => rule.enabled && rule.name === title)) return true

    // Creating a group records its colour under its title, which makes the
    // colour mapping a ledger of every title this extension has produced —
    // it still recognises our group after its last tab navigates elsewhere.
    if (await getGroupColor(title)) return true

    for (const tab of await browser.tabs.query({ groupId: group.id })) {
      if ((await this.getExpectedGroupTitle(tab)) === title) return true
    }

    return false
  }

  /**
   * isOwnGroup for a group we only have the id of. Errs on "not ours", so a
   * group that disappears mid-read is left alone rather than dismantled.
   */
  private async isOwnGroupId(groupId: number): Promise<boolean> {
    try {
      return await this.isOwnGroup(await browser.tabGroups.get(groupId))
    } catch {
      return false
    }
  }

  /**
   * Ids of every protected group in the current window
   */
  private async getProtectedGroupIds(): Promise<Set<number>> {
    if (tabGroupState.protectedGroupTitles.length === 0) return new Set()
    if (!browser.tabGroups) return new Set()

    const groups = await browser.tabGroups.query({ windowId: browser.windows.WINDOW_ID_CURRENT })
    return new Set(groups.filter(g => this.isProtectedTitle(g.title)).map(g => g.id))
  }

  /**
   * One group's worth of tabs that would move to another window.
   */
  private buildConsolidationMove(
    group: Browser.tabGroups.TabGroup,
    target: { windowId: number; groupId: number },
    tabs: Browser.tabs.Tab[]
  ): ConsolidationMove | null {
    const tabIds = tabs
      .filter(tab => tab.groupId === group.id && !tab.pinned && tab.id !== undefined)
      .map(tab => tab.id as number)

    if (tabIds.length === 0) return null

    return {
      title: stripIndexPrefix(group.title || ""),
      fromWindowId: group.windowId,
      toWindowId: target.windowId,
      tabIds
    }
  }

  /**
   * Works out which groups are split across windows, and where each one would
   * end up if they were merged.
   *
   * A group's home is the window already holding most of its tabs, decided up
   * front so it can't shift while tabs are moving. Deliberately keyed on the
   * group title rather than on rules: this merges groups that already exist,
   * so the question is which window owns a title, not where a URL belongs.
   */
  async planGroupConsolidation(): Promise<ConsolidationMove[]> {
    try {
      if (!browser.tabGroups) return []

      const groups = await browser.tabGroups.query({})
      const tabs = await browser.tabs.query({})

      const sizeOf = new Map<number, number>()
      for (const tab of tabs) {
        if (tab.groupId && tab.groupId !== -1) {
          sizeOf.set(tab.groupId, (sizeOf.get(tab.groupId) ?? 0) + 1)
        }
      }

      const home = new Map<string, { windowId: number; groupId: number; size: number }>()
      for (const group of groups) {
        const title = stripIndexPrefix(group.title || "")
        if (!title) continue

        // "Never auto-group this" should also mean "don't haul it between
        // windows in a bulk sweep". System is the extension's own bucket for
        // browser pages, not a topic anyone arranges windows around.
        if (title === "System" || this.isProtectedTitle(title)) continue

        const size = sizeOf.get(group.id) ?? 0
        const best = home.get(title)
        if (!best || size > best.size || (size === best.size && group.id < best.groupId)) {
          home.set(title, { windowId: group.windowId, groupId: group.id, size })
        }
      }

      const moves: ConsolidationMove[] = []
      for (const group of groups) {
        const target = home.get(stripIndexPrefix(group.title || ""))
        if (!target || target.windowId === group.windowId) continue

        const move = this.buildConsolidationMove(group, target, tabs)
        if (move) moves.push(move)
      }

      return moves
    } catch (error) {
      console.error(`[TabGroupService] Error planning group consolidation:`, error)
      return []
    }
  }

  /**
   * Merges every group that is split across windows into a single window each.
   *
   * Recomputes the plan rather than replaying one the UI captured earlier:
   * group ids go stale as soon as anything moves, and "consolidate everything
   * as it is now" is the honest reading of the button.
   *
   * There is no undo — nothing records where a tab came from — which is why
   * the UI shows the plan and asks before calling this.
   */
  async consolidateGroups(): Promise<{ movedTabs: number; movedGroups: number }> {
    const moves = await this.planGroupConsolidation()
    if (moves.length === 0) return { movedTabs: 0, movedGroups: 0 }

    this.bulkOperationInProgress = true
    try {
      let movedTabs = 0
      let movedGroups = 0

      for (const move of moves) {
        try {
          const target = (await browser.tabGroups.query({ windowId: move.toWindowId })).find(
            group => stripIndexPrefix(group.title || "") === move.title
          )
          if (!target) continue

          const tabIds = move.tabIds as [number, ...number[]]
          await withTabEditRetry(() =>
            browser.tabs.move(tabIds, { windowId: move.toWindowId, index: -1 })
          )
          await withTabEditRetry(() => browser.tabs.group({ tabIds, groupId: target.id }))

          movedTabs += move.tabIds.length
          movedGroups += 1
        } catch (error) {
          // One group failing shouldn't strand the rest half-done
          console.error(`[TabGroupService] Could not consolidate "${move.title}":`, error)
        }
      }

      console.log(`[TabGroupService] Consolidated ${movedGroups} group(s), ${movedTabs} tab(s)`)
      return { movedTabs, movedGroups }
    } finally {
      await this.finishBulkOperation()
    }
  }

  /**
   * The group title this tab would be filed under, or null if it wouldn't be.
   *
   * Shared with the "move to its group's window" command so a manual move and
   * automatic grouping can never disagree about where a tab belongs.
   */
  async getExpectedGroupTitle(tab: Browser.tabs.Tab): Promise<string | null> {
    if (this.isFirefoxView(tab)) return null

    const url = tab.url || ""
    const title = tab.title

    if (tabGroupState.groupByMode === "rules-only") {
      const customRule = await rulesService.findMatchingRule(url, title)

      if (!customRule && extractDomain(url, false) === "system") {
        return tabGroupState.systemGroupEnabled ? "System" : null
      }

      const effectiveRule = customRule ?? (await rulesService.findCatchAllRule(url, title))
      if (!effectiveRule) return null

      return effectiveRule.effectiveGroupName || effectiveRule.name
    }

    const domain = extractDomain(url, tabGroupState.groupByMode === "subdomain")
    if (!domain) return null

    const customRule = await rulesService.findMatchingRule(url, title)
    return customRule
      ? customRule.effectiveGroupName || customRule.name
      : getDomainDisplayName(domain)
  }

  /**
   * Sends a tab to the window where its group already lives.
   *
   * Requested in #68: when you keep windows roughly by topic, a tab opened in
   * the wrong one is easier to deal with by sending it home than by hunting for
   * it later. Nothing automatic — the user asks for this per tab.
   *
   * When several windows hold a group of that name, the largest wins, which is
   * almost always the "main" one for that topic.
   */
  async moveTabToItsGroupWindow(
    tabId: number
  ): Promise<{ moved: boolean; reason?: "pinned" | "no-title" | "no-group" }> {
    try {
      if (!browser.tabGroups) return { moved: false, reason: "no-group" }

      const tab = await browser.tabs.get(tabId)
      if (tab.pinned) return { moved: false, reason: "pinned" }

      const title = await this.getExpectedGroupTitle(tab)
      if (!title) return { moved: false, reason: "no-title" }

      const groups = await browser.tabGroups.query({})
      const candidates = groups.filter(
        group => group.windowId !== tab.windowId && stripIndexPrefix(group.title || "") === title
      )
      if (candidates.length === 0) return { moved: false, reason: "no-group" }

      const withCounts = await Promise.all(
        candidates.map(async group => ({
          group,
          count: (await browser.tabs.query({ groupId: group.id })).length
        }))
      )
      withCounts.sort((a, b) => b.count - a.count || a.group.id - b.group.id)
      const target = withCounts[0].group

      await withTabEditRetry(() =>
        browser.tabs.move(tabId, { windowId: target.windowId, index: -1 })
      )
      await withTabEditRetry(() => browser.tabs.group({ tabIds: [tabId], groupId: target.id }))

      console.log(`[TabGroupService] Moved tab ${tabId} to "${title}" in window ${target.windowId}`)
      return { moved: true }
    } catch (error) {
      console.error(`[TabGroupService] Error moving tab ${tabId} to its group's window:`, error)
      return { moved: false, reason: "no-group" }
    }
  }

  /**
   * Gets the effective minimum tabs required for a group
   */
  getEffectiveMinimumTabs(customRule: MatchedRule | CustomRule | null): number {
    if (customRule && customRule.minimumTabs !== null && customRule.minimumTabs !== undefined) {
      return customRule.minimumTabs
    }

    // A catch-all group collects what nothing else wanted, so the global minimum
    // does not apply: needing N leftovers before bucketing them is the opposite
    // of what a leftovers group is for. An explicit per-rule minimum still wins.
    if (customRule && rulesService.isCatchAllRule(customRule)) {
      return 1
    }

    return tabGroupState.minimumTabsForGroup || 1
  }

  /**
   * The minimum size an existing group has to keep. A rule with a capture names
   * its groups after what it captured, not after itself, so its groups are
   * recognised by the tabs in them.
   *
   * Several rules, or a rule and a site, can share a group. The lowest of their
   * minimums counts: the tab it belongs to would form the group again anyway.
   */
  private async getMinimumTabsOfGroup(
    group: Pick<Browser.tabGroups.TabGroup, "id" | "title">
  ): Promise<number> {
    const globalMinimum = this.getEffectiveMinimumTabs(null)
    const rules = Object.values(tabGroupState.getCustomRulesObject()).filter(rule => rule.enabled)

    const namesake = rules.find(rule => this.hasTitle(group, rule.name))
    if (namesake) return this.getEffectiveMinimumTabs(namesake)

    // Matching tabs against every rule is slow, so skip it when no rule would
    // change the answer, or when the group is big enough for any of them
    const ruleMinimums = rules.map(rule => this.getEffectiveMinimumTabs(rule))
    if (ruleMinimums.every(minimum => minimum === globalMinimum)) return globalMinimum

    const tabs = await browser.tabs.query({ groupId: group.id })
    const tabCount = tabs.filter(tab => !tab.pinned).length
    if (tabCount >= Math.max(globalMinimum, ...ruleMinimums)) return globalMinimum

    const minimums: number[] = []
    for (const tab of tabs) {
      const url = tab.url || ""
      const rule =
        (await rulesService.findMatchingRule(url, tab.title)) ??
        (await rulesService.findCatchAllRule(url, tab.title))
      if (rule && this.hasTitle(group, rule.effectiveGroupName)) {
        minimums.push(this.getEffectiveMinimumTabs(rule))
      } else if (this.hasTitle(group, (await this.getExpectedGroupTitle(tab)) || "")) {
        minimums.push(globalMinimum)
      }
    }

    return minimums.length > 0 ? Math.min(...minimums) : globalMinimum
  }

  /**
   * The tabs that a new group with this title would get: ungrouped ones, and
   * ones waiting in the catch-all group until this group exists. Tabs in any
   * other group stay where they are.
   *
   * Both the minimum size check and the filling of a new group use this list. A
   * group that gets fewer tabs than were counted is taken apart when the next
   * tab closes, only to be made again.
   */
  private async findTabsForNewGroup(
    expectedTitle: string,
    windowId: number,
    customRule: MatchedRule | CustomRule | null
  ): Promise<Browser.tabs.Tab[]> {
    const isCatchAll = !!customRule && rulesService.isCatchAllRule(customRule)
    // One that needs a single tab leaves the others to be filed when they change
    const takesLeftovers = isCatchAll && this.getEffectiveMinimumTabs(customRule) > 1

    const groups = await browser.tabGroups.query({ windowId })
    const found: Browser.tabs.Tab[] = []

    for (const tab of await browser.tabs.query({ windowId })) {
      // A blank tab is about to load its real address, which decides its group
      if (tab.pinned || !tab.url) continue

      // Checked before the rules: it settles most tabs, and matching every rule
      // against every tab is slow
      if (!customRule && this.getSiteTitle(tab.url) !== expectedTitle) continue

      const isGrouped = tab.groupId && tab.groupId !== -1
      if (isGrouped && !(await this.isWaitingInCatchAll(tab, expectedTitle, groups))) continue
      if (await rulesService.findBlacklistMatch(tab.url, tab.title)) continue

      let title: string | null | undefined
      if (isCatchAll) {
        const rule =
          (await rulesService.findMatchingRule(tab.url, tab.title)) ??
          (takesLeftovers && this.isLeftover(tab, groups)
            ? await rulesService.findCatchAllRule(tab.url, tab.title)
            : null)
        title = rule?.effectiveGroupName
      } else {
        title = await this.getExpectedGroupTitle(tab)
      }
      if (title === expectedTitle) found.push(tab)
    }

    return found
  }

  /** The title of the group a page's site gets when no rule takes it */
  private getSiteTitle(url: string): string {
    const domain = extractDomain(url, tabGroupState.groupByMode === "subdomain")
    return getDomainDisplayName(domain || "")
  }

  /**
   * Whether a new catch-all group may take this ungrouped tab, which no rule
   * matches: not if it waits to be viewed, or if its site has a group.
   *
   * ponytail: takes tabs of a site with enough of them for a group that isn't
   * made yet. They move there the next time they change.
   */
  private isLeftover(tab: Browser.tabs.Tab, groups: Browser.tabGroups.TabGroup[]): boolean {
    if (this.shouldWaitForFirstView(tab)) return false
    if (tabGroupState.groupByMode === "rules-only") return true

    const siteTitle = this.getSiteTitle(tab.url || "")
    return !groups.some(group => this.hasTitle(group, siteTitle))
  }

  /**
   * Counts the tabs a new group with this title would have, including the tab
   * it is made for, wherever that one is now
   */
  async countTabsForGroup(
    expectedTitle: string,
    windowId: number,
    customRule: MatchedRule | CustomRule | null,
    tabId?: number
  ): Promise<number> {
    try {
      const tabs = await this.findTabsForNewGroup(expectedTitle, windowId, customRule)
      const others = tabs.filter(tab => tab.id !== tabId).length
      return tabId === undefined ? others : others + 1
    } catch (error) {
      console.error(`[TabGroupService] Error counting tabs:`, error)
      return 0
    }
  }

  /**
   * Moves a tab to the target group
   */
  async moveTabToTargetGroup(
    tabId: number,
    tab: Browser.tabs.Tab,
    expectedTitle: string,
    customRule: MatchedRule | CustomRule | null = null,
    defaultColor: TabGroupColor | null = null,
    allowCatchAllFallback = true
  ): Promise<boolean> {
    // Check for tabGroups API availability
    if (!browser.tabGroups) {
      console.warn("[TabGroupService] tabGroups API not available")
      return false
    }

    const existingGroup = await this.findGroupByTitle(expectedTitle, tab.windowId!, tab.groupId)

    if (existingGroup) {
      if (tab.groupId === existingGroup.id) {
        console.log(`[TabGroupService] Tab ${tabId} already in correct group`)

        // If the last page didn't belong here, the user put the tab in this
        // group. It stays then, whichever pages follow.
        const note = await this.getPageNote(tabId)
        if (note && note.group !== expectedTitle) await this.leaveAlone(tabId)
        else await this.notePageGroup(tabId, tab, expectedTitle)

        if (this.consumeNewTabFlag(tabId) && tabGroupState.openTabNextToCurrent) {
          await this.repositionTabNextToOpener(tabId, tab, existingGroup.id)
        }
        // Return false — no group change occurred, so no re-sorting needed
        return false
      }

      console.log(`[TabGroupService] Moving tab ${tabId} to existing group ${existingGroup.id}`)
      await withTabEditRetry(() =>
        browser.tabs.group({
          tabIds: [tabId],
          groupId: existingGroup.id
        })
      )
      await this.notePageGroup(tabId, tab, expectedTitle)

      this.consumeNewTabFlag(tabId)
      if (tabGroupState.openTabNextToCurrent) {
        await this.repositionTabNextToOpener(tabId, tab, existingGroup.id)
      }

      // Update color if from custom rule
      if (customRule?.color && existingGroup.color !== customRule.color) {
        try {
          await withTabEditRetry(() =>
            browser.tabGroups.update(existingGroup.id, {
              color: customRule.color
            })
          )
        } catch (error) {
          console.warn(`[TabGroupService] Failed to update group color:`, error)
        }
      }

      return true
    }

    // Check minimum threshold before creating new group. Counting is slow, and
    // this tab is enough for a minimum of 1
    const minimumTabs = this.getEffectiveMinimumTabs(customRule)
    const tabCount =
      minimumTabs > 1
        ? await this.countTabsForGroup(expectedTitle, tab.windowId!, customRule, tabId)
        : 1

    console.log(
      `[TabGroupService] Tab count for "${expectedTitle}": ${tabCount}, minimum: ${minimumTabs}`
    )

    if (tabCount < minimumTabs) {
      console.log(`[TabGroupService] Not enough tabs to create group "${expectedTitle}"`)

      // A tab that can't form its own group is exactly what a catch-all rule is for
      if (allowCatchAllFallback) {
        const catchAll = await rulesService.findCatchAllRule(tab.url || "", tab.title)
        const catchAllTitle = catchAll ? catchAll.effectiveGroupName || catchAll.name : null

        if (catchAllTitle && catchAllTitle !== expectedTitle) {
          console.log(`[TabGroupService] Falling back to catch-all group "${catchAllTitle}"`)
          return await this.moveTabToTargetGroup(tabId, tab, catchAllTitle, catchAll, null, false)
        }
      }

      // Only pull the tab out of a group we built. A group another extension
      // owns must survive its tabs navigating around (#96).
      if (tab.groupId && tab.groupId !== -1 && (await this.isOwnGroupId(tab.groupId))) {
        await withTabEditRetry(() => browser.tabs.ungroup([tabId]))
      }

      return await this.leaveAlone(tabId)
    }

    // Create new group
    console.log(`[TabGroupService] Creating new group "${expectedTitle}"`)

    // Without a window, the browser makes the group in the one used last and
    // moves the tab there. Read on every try: tabs can't be edited while one is
    // dragged, and the drag may end in another window.
    const groupId = await withTabEditRetry(async () => {
      const { windowId } = await browser.tabs.get(tabId)
      return await browser.tabs.group({ tabIds: [tabId], createProperties: { windowId } })
    })
    await this.notePageGroup(tabId, tab, expectedTitle)

    try {
      const updateOptions: Browser.tabGroups.UpdateProperties = {
        title: expectedTitle
      }

      if (customRule?.color) {
        updateOptions.color = customRule.color as Browser.tabGroups.Color
      } else {
        const savedColor = await getGroupColor(expectedTitle)
        if (savedColor) {
          updateOptions.color = savedColor as Browser.tabGroups.Color
        } else {
          updateOptions.color = (defaultColor ||
            getRandomTabGroupColor()) as Browser.tabGroups.Color
        }
      }

      await withTabEditRetry(() => browser.tabGroups.update(groupId, updateOptions))

      if (updateOptions.color) {
        await updateGroupColor(expectedTitle, updateOptions.color)
      }

      console.log(`[TabGroupService] Created group ${groupId} with title "${expectedTitle}"`)
    } catch (error) {
      console.error(`[TabGroupService] Failed to update group ${groupId} title:`, error)
    }

    // Group matching ungrouped tabs
    await this.groupMatchingUngroupedTabs(expectedTitle, tab.windowId!, customRule)

    return true
  }

  /**
   * Whether a tab is only in the catch-all group because the group it belongs
   * in, now created under this title, didn't exist yet.
   */
  private async isWaitingInCatchAll(
    tab: Browser.tabs.Tab,
    title: string,
    groups: Browser.tabGroups.TabGroup[]
  ): Promise<boolean> {
    const group = groups.find(({ id }) => id === tab.groupId)
    if (!group || this.hasTitle(group, title) || this.isProtectedTitle(group.title)) return false

    // Checked before the rules: it settles most tabs, and matching every rule
    // against every grouped tab is slow
    const catchAll = await rulesService.findCatchAllRule(tab.url || "", tab.title)
    if (!catchAll || !this.hasTitle(group, catchAll.effectiveGroupName || catchAll.name)) {
      return false
    }

    return (await this.getExpectedGroupTitle(tab)) === title
  }

  /**
   * Groups any other tabs that match the given group criteria: ungrouped ones,
   * and ones the catch-all group was holding until this group existed
   */
  async groupMatchingUngroupedTabs(
    expectedTitle: string,
    windowId: number,
    customRule: MatchedRule | CustomRule | null
  ): Promise<void> {
    try {
      const existingGroup = await this.findGroupByTitle(expectedTitle, windowId)
      if (!existingGroup) return

      const tabs = await this.findTabsForNewGroup(expectedTitle, windowId, customRule)
      // One by one: adding several just-opened tabs at once crashes Chrome 143
      for (const tab of tabs) {
        const { id } = tab
        if (id === undefined) continue
        try {
          await withTabEditRetry(() =>
            browser.tabs.group({ tabIds: [id], groupId: existingGroup.id })
          )
          await this.notePageGroup(id, tab, expectedTitle)
        } catch (error) {
          // Closed meanwhile, for example. The others still belong in the group.
          console.warn(`[TabGroupService] Could not add tab ${id} to "${expectedTitle}":`, error)
        }
      }
    } catch (error) {
      console.error(`[TabGroupService] Error grouping matching tabs:`, error)
    }
  }

  /**
   * Finds an existing group by title, among groups with a tab tabs.query can
   * see.
   *
   * Zen keeps every workspace in one window: tabGroups.query returns all
   * their groups, while tabs.query only sees the workspace in view. Filing a
   * tab into another workspace's group moves the tab there, out of sight.
   * Elsewhere every group has visible tabs, so nothing changes.
   *
   * The group the tab is already in wins without a check: it is where the tab
   * belongs, even when its workspace is out of view.
   */
  async findGroupByTitle(
    title: string,
    windowId: number,
    currentGroupId?: number
  ): Promise<Browser.tabGroups.TabGroup | null> {
    try {
      if (!browser.tabGroups) return null

      const groups = await browser.tabGroups.query({ windowId })
      const matches = groups.filter(group => {
        if (group.title === title) return true
        if (tabGroupState.indexGroupTitles) {
          return stripIndexPrefix(group.title || "") === title
        }
        return false
      })
      const current = matches.find(group => group.id === currentGroupId)
      if (current) return current

      for (const group of matches) {
        const tabs = await browser.tabs.query({ windowId, groupId: group.id })
        if (tabs.length > 0) return group
      }
      return null
    } catch (error) {
      console.error(`[TabGroupService] Error finding group:`, error)
      return null
    }
  }

  /**
   * Files a tab that has no address yet under System. It doesn't go through
   * handleTabUpdate, so check here for the tabs that one leaves alone.
   */
  private async groupBlankTab(tabId: number, forceGrouping: boolean): Promise<void> {
    const address = await this.inTurn(async () => {
      const tab = await browser.tabs.get(tabId).catch(() => null)
      if (!tab || tab.url) return tab?.url

      if (!tabGroupState.groupNewTabs || !tabGroupState.systemGroupEnabled) return
      if (tab.pinned || (await this.isInProtectedGroup(tab))) return
      if (tab.groupId && tab.groupId !== -1 && !(await this.isOwnGroupId(tab.groupId))) return

      await this.moveTabToTargetGroup(tabId, tab, "System", null, "grey")
    })

    if (!address) return
    const isAllowed = tabGroupState.groupNewTabs && tabGroupState.systemGroupEnabled
    if (isAllowed || extractDomain(address, false) !== "system") {
      await this.handleTabUpdate(tabId, forceGrouping)
    }
  }

  /**
   * Groups all tabs in the current window
   */
  async groupAllTabs(): Promise<boolean> {
    if (!tabGroupState.autoGroupingEnabled) {
      return false
    }

    this.bulkOperationInProgress = true
    try {
      console.log(`[TabGroupService] Starting bulk grouping`)
      await this.inTurn(() => this.noteOpenPages())

      const tabs = await browser.tabs.query({ currentWindow: true })

      for (const tab of tabs) {
        if (tab.id) {
          // Skip extension pages but process all other tabs including empty URLs
          if (tab.url?.startsWith("chrome-extension://")) {
            continue
          }

          // Handle tabs with empty/undefined URLs as potential new tabs
          if (!tab.url || tab.url === "") {
            await this.groupBlankTab(tab.id, false)
            continue
          }

          await this.handleTabUpdate(tab.id)
          await new Promise(resolve => setTimeout(resolve, 10))
        }
      }

      console.log(`[TabGroupService] Bulk grouping completed`)
      return true
    } catch (error) {
      console.error(`[TabGroupService] Error during bulk grouping:`, error)
      return false
    } finally {
      await this.finishBulkOperation()
    }
  }

  /**
   * Manually groups all tabs (ignores auto-group setting but respects groupNewTabs)
   */
  async groupAllTabsManually(): Promise<boolean> {
    this.bulkOperationInProgress = true
    this.groupingUnviewedTabs = true
    try {
      console.log(`[TabGroupService] Starting manual bulk grouping`)

      const tabs = await browser.tabs.query({ currentWindow: true })

      for (const tab of tabs) {
        if (tab.id) {
          // Skip extension pages but process all other tabs including empty URLs
          if (tab.url?.startsWith("chrome-extension://")) {
            continue
          }

          // Handle tabs with empty/undefined URLs as potential new tabs
          if (!tab.url || tab.url === "") {
            await this.groupBlankTab(tab.id, true)
            continue
          }

          // For system URLs, respect the groupNewTabs setting
          const domain = extractDomain(tab.url, false)
          if (
            domain === "system" &&
            !(tabGroupState.groupNewTabs && tabGroupState.systemGroupEnabled)
          ) {
            console.log(`[TabGroupService] Skipping system tab ${tab.id} - groupNewTabs disabled`)
            continue
          }

          await this.handleTabUpdate(tab.id, true)
          await new Promise(resolve => setTimeout(resolve, 10))
        }
      }

      console.log(`[TabGroupService] Manual bulk grouping completed`)
      return true
    } catch (error) {
      console.error(`[TabGroupService] Error during manual bulk grouping:`, error)
      return false
    } finally {
      this.groupingUnviewedTabs = false
      await this.finishBulkOperation()
    }
  }

  /**
   * Ungroups all tabs in the current window
   */
  async ungroupAllTabs(): Promise<boolean> {
    try {
      console.log(`[TabGroupService] Ungrouping all tabs`)
      const tabs = await browser.tabs.query({ currentWindow: true })
      const allGrouped = tabs.filter(tab => tab.groupId && tab.groupId !== -1)

      // "Ungroup All" is still the extension acting, so protected groups and
      // groups we didn't create survive it. Rule edits and mode changes run it
      // before regrouping. Users can dissolve one from the browser's own menu.
      const protectedGroupIds = await this.getProtectedGroupIds()
      const groupIds = [...new Set(allGrouped.map(tab => tab.groupId as number))]
      const ownGroupIds = new Set(
        (
          await Promise.all(
            groupIds.map(async id =>
              !protectedGroupIds.has(id) && (await this.isOwnGroupId(id)) ? id : null
            )
          )
        ).filter(id => id !== null)
      )
      const groupedTabs = allGrouped.filter(tab => ownGroupIds.has(tab.groupId as number))

      if (groupedTabs.length > 0) {
        const tabIds = groupedTabs.map(tab => tab.id!).filter(id => id !== undefined)
        if (tabIds.length > 0) {
          await withTabEditRetry(() => browser.tabs.ungroup(tabIds as [number, ...number[]]))
        }
        console.log(`[TabGroupService] Ungrouped ${groupedTabs.length} tabs`)
      }

      return true
    } catch (error) {
      console.error(`[TabGroupService] Error ungrouping tabs:`, error)
      return false
    }
  }

  /**
   * Removes an empty group
   */
  async removeEmptyGroup(groupId: number): Promise<boolean> {
    await this.checkGroupThreshold(groupId)
    return true
  }

  /**
   * Files a tab under the catch-all rule, if one takes it, after its own group
   * was disbanded for being too small. A tab the user had put in that group
   * from elsewhere stays ungrouped.
   */
  private async returnToCatchAll(
    tab: Browser.tabs.Tab,
    disbanded: Browser.tabGroups.TabGroup
  ): Promise<void> {
    const url = tab.url || ""
    const catchAll = await rulesService.findCatchAllRule(url, tab.title)
    if (!catchAll || tab.id === undefined) return

    const title = catchAll.effectiveGroupName || catchAll.name
    if (this.hasTitle(disbanded, title)) return
    if (!this.hasTitle(disbanded, (await this.getExpectedGroupTitle(tab)) || "")) return
    if (await rulesService.findBlacklistMatch(url, tab.title)) return

    const ungrouped = { ...tab, groupId: -1 }
    await this.moveTabToTargetGroup(tab.id, ungrouped, title, catchAll, null, false)
  }

  /**
   * Check if group should be ungrouped based on threshold. In turn, or a group
   * still being filled would look too small.
   */
  async checkGroupThreshold(groupId: number): Promise<boolean> {
    return await this.inTurn(() => this.disbandIfTooSmall(groupId))
  }

  private async disbandIfTooSmall(groupId: number): Promise<boolean> {
    try {
      if (!browser.tabGroups) return false

      const groups = await browser.tabGroups.query({})
      const group = groups.find(g => g.id === groupId)
      if (!group) return false

      const minimumTabs = await this.getMinimumTabsOfGroup(group)
      if (minimumTabs <= 1) return false

      if (this.isProtectedTitle(group.title)) {
        console.log(`[TabGroupService] Group "${group.title}" is protected, leaving it alone`)
        return false
      }

      const tabs = await browser.tabs.query({ groupId })

      // The sweep runs over every group in the window, including ones other
      // extensions or the user created — disbanding those is not ours to do.
      if (!(await this.isOwnGroup(group))) {
        console.log(`[TabGroupService] Group "${group.title}" was not created by us, skipping`)
        return false
      }

      const tabCount = tabs.filter(tab => !tab.pinned).length

      if (tabCount < minimumTabs) {
        console.log(`[TabGroupService] Group "${group.title}" below threshold, ungrouping`)
        const tabIds = tabs.map(tab => tab.id!).filter(id => id !== undefined)
        if (tabIds.length > 0) {
          await withTabEditRetry(() => browser.tabs.ungroup(tabIds as [number, ...number[]]))
        }
        for (const tab of tabs) {
          await this.returnToCatchAll(tab, group)
        }
        return true
      }

      return false
    } catch (error) {
      console.error(`[TabGroupService] Error checking threshold:`, error)
      return false
    }
  }

  /**
   * Check all groups against threshold and disband those below minimum. Runs on
   * every closed tab, so closing many shares the check that is still to start.
   */
  async checkAllGroupsThreshold(): Promise<void> {
    this.nextThresholdCheck ??= this.inTurn(async () => {
      this.nextThresholdCheck = null
      await this.disbandGroupsTooSmall()
    })
    await this.nextThresholdCheck
  }

  private async disbandGroupsTooSmall(): Promise<void> {
    try {
      if (!browser.tabGroups) return

      const groups = await browser.tabGroups.query({ windowId: browser.windows.WINDOW_ID_CURRENT })
      console.log(`[TabGroupService] Checking ${groups.length} groups against threshold`)

      for (const group of groups) {
        await this.disbandIfTooSmall(group.id)
      }
    } catch (error) {
      console.error(`[TabGroupService] Error checking all groups threshold:`, error)
    }
  }

  /**
   * Ungroups all tabs from every System group (used when the System group or
   * groupNewTabs is disabled). Covers all windows — turning the System group off
   * should not leave one behind in a window that happens not to be focused.
   */
  async ungroupSystemTabs(): Promise<boolean> {
    try {
      if (!browser.tabGroups) return false

      const groups = await browser.tabGroups.query({})
      const systemGroups = groups.filter(group => stripIndexPrefix(group.title || "") === "System")

      if (systemGroups.length === 0) {
        console.log(`[TabGroupService] No System group found`)
        return true
      }

      for (const systemGroup of systemGroups) {
        const tabs = await browser.tabs.query({ groupId: systemGroup.id })
        const tabIds = tabs.map(tab => tab.id!).filter(id => id !== undefined)
        if (tabIds.length > 0) {
          await withTabEditRetry(() => browser.tabs.ungroup(tabIds as [number, ...number[]]))
          console.log(`[TabGroupService] Ungrouped ${tabIds.length} tabs from System group`)
        }
      }

      return true
    } catch (error) {
      console.error(`[TabGroupService] Error ungrouping System tabs:`, error)
      return false
    }
  }

  /**
   * Puts a tab that was moved out of its group back
   */
  async moveTabToGroup(tabId: number): Promise<boolean> {
    // Something else (another extension, a browser feature) can keep pulling
    // the same tab out. Putting it back every time makes it blink in and out
    // of the group forever (#109), so after a few tries we let it be, and pick
    // it up again once it has been left alone for a minute.
    const now = Date.now()
    const recent = (this.refileTimes.get(tabId) ?? []).filter(t => now - t < REFILE_WINDOW_MS)

    if (recent.length >= MAX_REFILES) {
      // Every pull-out while we hold off keeps the minute running
      this.refileTimes.set(tabId, [...recent, now])
      console.warn(`[TabGroupService] Tab ${tabId} keeps being moved out of its group, leaving it`)
      return false
    }

    // Our own tabs.group() and sorting move tabs too. A move brings no new
    // address, and going over the tab again for each one could go on forever.
    if (this.processingTabs.has(tabId)) return false

    const refiled = await this.handleTabUpdate(tabId)
    if (refiled) {
      this.refileTimes.set(tabId, [...recent, now])
    }
    return refiled
  }

  /**
   * Whether a rule with its own color made this group. A rule with a capture
   * names its groups after what it captured, so its tabs have to tell.
   */
  private async isNamedByColoredRule(group: Browser.tabGroups.TabGroup): Promise<boolean> {
    for (const tab of await browser.tabs.query({ groupId: group.id })) {
      const url = tab.url || ""
      const rule =
        (await rulesService.findMatchingRule(url, tab.title)) ??
        (await rulesService.findCatchAllRule(url, tab.title))
      if (rule?.color && this.hasTitle(group, rule.effectiveGroupName)) return true
    }
    return false
  }

  /**
   * Generates new random colors for all groups
   */
  async generateNewColors(): Promise<boolean> {
    try {
      if (!browser.tabGroups) return false

      console.log(`[TabGroupService] Generating new colors`)

      const groups = await browser.tabGroups.query({})
      const customRules = await rulesService.getCustomRules()
      const customRuleNames = new Set<string>()

      for (const rule of Object.values(customRules)) {
        if (rule.color && rule.name) {
          customRuleNames.add(rule.name)
        }
      }

      const colorMappingValue = await groupColorMapping.getValue()
      const newColorMapping = { ...colorMappingValue }

      for (const group of groups) {
        const title = stripIndexPrefix(group.title || "")
        if (customRuleNames.has(title) || customRuleNames.has(group.title || "")) {
          continue
        }

        // Someone else's group keeps its colour, and stays out of the mapping,
        // which doubles as the record of which groups are ours (#96)
        if (!(await this.isOwnGroup(group))) {
          continue
        }

        if (await this.isNamedByColoredRule(group)) continue

        const randomColor = getRandomTabGroupColor()

        try {
          await browser.tabGroups.update(group.id, {
            color: randomColor as Browser.tabGroups.Color
          })
          newColorMapping[title] = randomColor
        } catch (error) {
          console.warn(`[TabGroupService] Failed to update color:`, error)
        }
      }

      await groupColorMapping.setValue(newColorMapping)
      console.log(`[TabGroupService] Finished generating colors`)
      return true
    } catch (error) {
      console.error(`[TabGroupService] Error generating colors:`, error)
      return false
    }
  }

  /**
   * The groups that can be collapsed without hiding the page in view, in any
   * window
   */
  private async getGroupsOutOfView(
    groups: Browser.tabGroups.TabGroup[]
  ): Promise<Browser.tabGroups.TabGroup[]> {
    const activeTabs = await browser.tabs.query({ active: true })
    const inView = new Set(activeTabs.map(tab => tab.groupId))
    return groups.filter(group => !inView.has(group.id))
  }

  /**
   * Toggles collapse state of all groups
   */
  async toggleAllGroupsCollapse(): Promise<CollapseState> {
    try {
      if (!browser.tabGroups) return { isCollapsed: false }

      const groups = await browser.tabGroups.query({})
      if (groups.length === 0) return { isCollapsed: false }

      const outOfView = await this.getGroupsOutOfView(groups)
      const newState = outOfView.some(group => !group.collapsed)

      for (const group of newState ? outOfView : groups) {
        try {
          await browser.tabGroups.update(group.id, { collapsed: newState })
        } catch (error) {
          console.warn(`[TabGroupService] Failed to toggle group:`, error)
        }
      }

      return { isCollapsed: newState }
    } catch (error) {
      console.error(`[TabGroupService] Error toggling collapse:`, error)
      return { isCollapsed: false }
    }
  }

  /**
   * Gets current collapse state
   */
  async getGroupsCollapseState(): Promise<CollapseState> {
    try {
      if (!browser.tabGroups) return { isCollapsed: false }

      const groups = await browser.tabGroups.query({})
      if (groups.length === 0) return { isCollapsed: false }

      const outOfView = await this.getGroupsOutOfView(groups)
      if (outOfView.length === 0) return { isCollapsed: false }

      return { isCollapsed: outOfView.every(group => group.collapsed) }
    } catch (error) {
      console.error(`[TabGroupService] Error getting collapse state:`, error)
      return { isCollapsed: false }
    }
  }

  /**
   * Records a group's current colour under its title.
   *
   * The colour mapping is what a group is rebuilt from, so a colour the user
   * picked by hand has to land there too — otherwise the next rebuild or
   * startup restore silently reverts it to whatever we last chose (#102).
   */
  async rememberGroupColor(group: Browser.tabGroups.TabGroup): Promise<boolean> {
    try {
      const title = stripIndexPrefix(group.title || "")
      if (!title) return false

      // The mapping doubles as our ownership ledger — writing a foreign group
      // into it would make us start managing someone else's group (#96).
      if (!(await this.isOwnGroup(group))) return false

      if ((await getGroupColor(title)) === group.color) return false

      await updateGroupColor(title, group.color as TabGroupColor)
      console.log(`[TabGroupService] Remembered color "${group.color}" for "${title}"`)
      return true
    } catch (error) {
      console.warn(`[TabGroupService] Failed to remember group color:`, error)
      return false
    }
  }

  /**
   * Restores saved colors
   */
  async restoreSavedColors(): Promise<boolean> {
    try {
      if (!browser.tabGroups) return false

      const groups = await browser.tabGroups.query({})
      const colorMappingValue = await groupColorMapping.getValue()
      let restoredCount = 0

      for (const group of groups) {
        const savedColor = colorMappingValue[stripIndexPrefix(group.title || "")]
        if (savedColor && savedColor !== group.color) {
          try {
            await browser.tabGroups.update(group.id, {
              color: savedColor as Browser.tabGroups.Color
            })
            restoredCount++
          } catch (error) {
            console.warn(`[TabGroupService] Failed to restore color:`, error)
          }
        }
      }

      console.log(`[TabGroupService] Restored colors for ${restoredCount} groups`)
      return true
    } catch (error) {
      console.error(`[TabGroupService] Error restoring colors:`, error)
      return false
    }
  }

  /**
   * Collapses all groups
   */
  async collapseAllGroups(): Promise<boolean> {
    try {
      if (!browser.tabGroups) return false

      const groups = await browser.tabGroups.query({})

      for (const group of await this.getGroupsOutOfView(groups)) {
        try {
          await browser.tabGroups.update(group.id, { collapsed: true })
        } catch (error) {
          console.warn(`[TabGroupService] Failed to collapse group:`, error)
        }
      }

      return true
    } catch (error) {
      console.error(`[TabGroupService] Error collapsing groups:`, error)
      return false
    }
  }

  /**
   * Expands all groups
   */
  async expandAllGroups(): Promise<boolean> {
    try {
      if (!browser.tabGroups) return false

      const groups = await browser.tabGroups.query({})

      for (const group of groups) {
        try {
          await browser.tabGroups.update(group.id, { collapsed: false })
        } catch (error) {
          console.warn(`[TabGroupService] Failed to expand group:`, error)
        }
      }

      return true
    } catch (error) {
      console.error(`[TabGroupService] Error expanding groups:`, error)
      return false
    }
  }

  /**
   * Repositions a tab directly after its opener tab within the same group.
   * Only acts when the tab has an openerTabId and the opener is in the same group.
   * Fails silently since positioning is a best-effort enhancement.
   */
  private async repositionTabNextToOpener(
    tabId: number,
    tab: Browser.tabs.Tab,
    groupId: number
  ): Promise<void> {
    if (!tab.openerTabId) return

    try {
      const openerTab = await browser.tabs.get(tab.openerTabId)
      if (openerTab.groupId !== groupId) return
      if (typeof openerTab.index !== "number") return

      await withTabEditRetry(() => browser.tabs.move(tabId, { index: openerTab.index + 1 }))
    } catch {
      // Best-effort — opener may have been closed
    }
  }

  /**
   * Helper to update a tab group with retry logic using exponential backoff.
   * Chrome throws "Tabs cannot be edited right now" during tab transitions.
   */
  private async updateTabGroupWithRetry(
    groupId: number,
    updateProperties: { collapsed?: boolean; title?: string; color?: TabGroupColor }
  ): Promise<boolean> {
    try {
      await withTabEditRetry(() => browser.tabGroups.update(groupId, updateProperties))
      return true
    } catch {
      return false
    }
  }

  /**
   * Collapse all groups except the one containing the active tab.
   * Used by auto-collapse feature.
   *
   * Note: We query for the current active tab fresh instead of using the
   * tab ID from the event, because browser.tabs.get() can return stale
   * groupId data immediately after tab activation.
   */
  async collapseOtherGroups(activeTabId: number): Promise<void> {
    try {
      if (!browser.tabGroups) return

      // Get the window from the original tab ID
      const targetTab = await browser.tabs.get(activeTabId)
      const windowId = targetTab.windowId

      // Query for the CURRENT active tab in this window to get fresh state
      // This is more reliable than using browser.tabs.get(tabId) which can
      // return stale groupId data immediately after tab activation
      const activeTabs = await browser.tabs.query({ active: true, windowId })
      const currentActiveTab = activeTabs[0]

      if (!currentActiveTab) {
        console.warn("[TabGroupService] No active tab found in window")
        return
      }

      const activeGroupId = currentActiveTab.groupId

      // Tab not in a group - collapse all groups
      if (!activeGroupId || activeGroupId === -1) {
        await this.collapseAllGroups()
        return
      }

      const groups = await browser.tabGroups.query({ windowId })

      for (const group of groups) {
        if (group.id !== activeGroupId && !group.collapsed) {
          await this.updateTabGroupWithRetry(group.id, { collapsed: true })
        }
      }

      // Expand the active group if collapsed
      const activeGroup = groups.find(g => g.id === activeGroupId)
      if (activeGroup?.collapsed) {
        await this.updateTabGroupWithRetry(activeGroup.id, { collapsed: false })
      }
    } catch (error) {
      console.error(`[TabGroupService] Error in collapseOtherGroups:`, error)
    }
  }

  // Legacy aliases
  async groupTabsWithRules(): Promise<boolean> {
    return await this.groupAllTabs()
  }

  async preserveExistingGroupColors(): Promise<boolean> {
    return true
  }
}

export const tabGroupService = new TabGroupServiceSimplified()
