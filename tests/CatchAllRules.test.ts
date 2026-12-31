import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { tabGroupState } from "../services/TabGroupState"
import type { CustomRule } from "../types"
import { DEFAULT_STATE } from "../types/storage"
import { mockBrowser } from "./setup"

// Mock storage utilities before importing the services
vi.mock("../utils/storage", () => ({
  saveAllStorage: vi.fn().mockResolvedValue(undefined),
  getGroupColor: vi.fn().mockResolvedValue(null),
  updateGroupColor: vi.fn().mockResolvedValue(undefined),
  groupColorMapping: {
    getValue: vi.fn().mockResolvedValue({})
  }
}))

import { rulesService } from "../services/RulesService"
import { tabGroupService } from "../services/TabGroupService"

/**
 * Tests for catch-all rules — a rule whose pattern is a lone "*".
 * It never competes with normal rules; it only collects what nothing else took.
 */
describe("Catch-all rules", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    tabGroupState.updateFromStorage(DEFAULT_STATE)
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  function createRule(overrides: Partial<CustomRule> & { id: string }): CustomRule {
    return {
      name: "Test Rule",
      domains: ["example.com"],
      color: "blue",
      enabled: true,
      priority: 1,
      isBlacklist: false,
      createdAt: "2026-01-01T00:00:00.000Z",
      ...overrides
    }
  }

  function setupRules(rules: Record<string, CustomRule>): void {
    tabGroupState.updateFromStorage({
      ...DEFAULT_STATE,
      autoGroupingEnabled: true,
      customRules: rules
    })
  }

  const catchAll = (overrides: Partial<CustomRule> = {}) =>
    createRule({ id: "rule-catch", name: "Other", domains: ["*"], ...overrides })

  describe("isCatchAllRule", () => {
    it("should detect a lone wildcard pattern", () => {
      expect(rulesService.isCatchAllRule(catchAll())).toBe(true)
    })

    it("should detect a catch-all that also carries exclusions", () => {
      expect(rulesService.isCatchAllRule(catchAll({ domains: ["*", "!github.com"] }))).toBe(true)
    })

    it("should not treat a scoped wildcard as catch-all", () => {
      expect(rulesService.isCatchAllRule(createRule({ id: "r", domains: ["*.github.com"] }))).toBe(
        false
      )
      expect(rulesService.isCatchAllRule(createRule({ id: "r", domains: ["google.**"] }))).toBe(
        false
      )
    })
  })

  describe("findMatchingRule", () => {
    it("should never return a catch-all rule", async () => {
      setupRules({ "rule-catch": catchAll() })

      expect(await rulesService.findMatchingRule("https://example.com")).toBeNull()
    })

    it("should still return normal rules when a catch-all exists", async () => {
      setupRules({
        "rule-catch": catchAll(),
        "rule-gh": createRule({ id: "rule-gh", name: "GitHub", domains: ["github.com"] })
      })

      const match = await rulesService.findMatchingRule("https://github.com/foo")
      expect(match?.name).toBe("GitHub")
    })
  })

  describe("findCatchAllRule", () => {
    it("should match any URL", async () => {
      setupRules({ "rule-catch": catchAll() })

      const match = await rulesService.findCatchAllRule("https://anything.example.org/page")
      expect(match?.name).toBe("Other")
    })

    it("should return null when no catch-all rule exists", async () => {
      setupRules({
        "rule-gh": createRule({ id: "rule-gh", name: "GitHub", domains: ["github.com"] })
      })

      expect(await rulesService.findCatchAllRule("https://example.com")).toBeNull()
    })

    it("should respect exclusion patterns", async () => {
      setupRules({ "rule-catch": catchAll({ domains: ["*", "!github.com"] }) })

      expect(await rulesService.findCatchAllRule("https://example.com")).not.toBeNull()
      expect(await rulesService.findCatchAllRule("https://github.com/foo")).toBeNull()
    })

    it("should ignore disabled catch-all rules", async () => {
      setupRules({ "rule-catch": catchAll({ enabled: false }) })

      expect(await rulesService.findCatchAllRule("https://example.com")).toBeNull()
    })

    it("should not match system URLs", async () => {
      setupRules({ "rule-catch": catchAll() })

      expect(await rulesService.findCatchAllRule("about:blank")).toBeNull()
      expect(await rulesService.findCatchAllRule("chrome://settings/")).toBeNull()
    })

    it("should match a website whose name has no dot", async () => {
      setupRules({ "rule-catch": catchAll() })

      expect(await rulesService.findCatchAllRule("http://intranet/")).not.toBeNull()
    })
  })

  describe("rules-only mode", () => {
    beforeEach(() => {
      mockBrowser.tabGroups.query.mockResolvedValue([])
      mockBrowser.tabs.group.mockResolvedValue(100)
    })

    function setMode(rules: Record<string, CustomRule>) {
      setupRules(rules)
      tabGroupState.groupByMode = "rules-only"
    }

    it("should group unmatched tabs into the catch-all group", async () => {
      setMode({ "rule-catch": catchAll() })
      mockBrowser.tabs.get.mockResolvedValue({
        id: 1,
        url: "https://unmatched.com",
        pinned: false,
        windowId: 1,
        groupId: -1
      })
      mockBrowser.tabs.query.mockResolvedValue([
        { id: 1, url: "https://unmatched.com", pinned: false, windowId: 1, groupId: -1 }
      ])

      const result = await tabGroupService.handleTabUpdate(1)

      expect(result).toBe(true)
      expect(mockBrowser.tabGroups.update).toHaveBeenCalledWith(
        100,
        expect.objectContaining({ title: "Other" })
      )
    })

    it("should prefer a normal rule over the catch-all", async () => {
      setMode({
        "rule-catch": catchAll(),
        "rule-gh": createRule({ id: "rule-gh", name: "GitHub", domains: ["github.com"] })
      })
      mockBrowser.tabs.get.mockResolvedValue({
        id: 1,
        url: "https://github.com/foo",
        pinned: false,
        windowId: 1,
        groupId: -1
      })
      mockBrowser.tabs.query.mockResolvedValue([
        { id: 1, url: "https://github.com/foo", pinned: false, windowId: 1, groupId: -1 }
      ])

      await tabGroupService.handleTabUpdate(1)

      expect(mockBrowser.tabGroups.update).toHaveBeenCalledWith(
        100,
        expect.objectContaining({ title: "GitHub" })
      )
    })

    it("should leave tabs ungrouped when no catch-all rule exists", async () => {
      setMode({
        "rule-gh": createRule({ id: "rule-gh", name: "GitHub", domains: ["github.com"] })
      })
      mockBrowser.tabs.get.mockResolvedValue({
        id: 1,
        url: "https://unmatched.com",
        pinned: false,
        windowId: 1,
        groupId: -1
      })

      const result = await tabGroupService.handleTabUpdate(1)

      expect(result).toBe(false)
      expect(mockBrowser.tabs.group).not.toHaveBeenCalled()
    })

    it("should not let the catch-all swallow blacklisted tabs", async () => {
      setMode({
        "rule-catch": catchAll(),
        "rule-bl": createRule({
          id: "rule-bl",
          name: "Blocked",
          domains: ["blocked.com"],
          isBlacklist: true
        })
      })
      mockBrowser.tabs.get.mockResolvedValue({
        id: 1,
        url: "https://blocked.com/page",
        pinned: false,
        windowId: 1,
        groupId: -1
      })

      const result = await tabGroupService.handleTabUpdate(1)

      expect(result).toBe(false)
      expect(mockBrowser.tabs.group).not.toHaveBeenCalled()
    })
  })

  describe("domain mode", () => {
    beforeEach(() => {
      mockBrowser.tabGroups.query.mockResolvedValue([])
      mockBrowser.tabs.group.mockResolvedValue(100)
    })

    it("should not swallow tabs that domain grouping can handle", async () => {
      setupRules({ "rule-catch": catchAll() })
      mockBrowser.tabs.get.mockResolvedValue({
        id: 1,
        url: "https://example.com",
        pinned: false,
        windowId: 1,
        groupId: -1
      })
      mockBrowser.tabs.query.mockResolvedValue([
        { id: 1, url: "https://example.com", pinned: false, windowId: 1, groupId: -1 }
      ])

      await tabGroupService.handleTabUpdate(1)

      expect(mockBrowser.tabGroups.update).toHaveBeenCalledWith(
        100,
        expect.objectContaining({ title: "Example" })
      )
    })

    it("should collect tabs that fall below the minimum group size", async () => {
      setupRules({ "rule-catch": catchAll() })
      tabGroupState.minimumTabsForGroup = 2
      mockBrowser.tabs.get.mockResolvedValue({
        id: 1,
        url: "https://lonely.com",
        pinned: false,
        windowId: 1,
        groupId: -1
      })
      // Only one tab of this domain — not enough for its own group
      mockBrowser.tabs.query.mockResolvedValue([
        { id: 1, url: "https://lonely.com", pinned: false, windowId: 1, groupId: -1 }
      ])

      const result = await tabGroupService.handleTabUpdate(1)

      expect(result).toBe(true)
      expect(mockBrowser.tabGroups.update).toHaveBeenCalledWith(
        100,
        expect.objectContaining({ title: "Other" })
      )
    })

    it("should leave below-threshold tabs ungrouped when there is no catch-all", async () => {
      setupRules({})
      tabGroupState.minimumTabsForGroup = 2
      mockBrowser.tabs.get.mockResolvedValue({
        id: 1,
        url: "https://lonely.com",
        pinned: false,
        windowId: 1,
        groupId: 5
      })
      mockBrowser.tabs.query.mockResolvedValue([
        { id: 1, url: "https://lonely.com", pinned: false, windowId: 1, groupId: 5 }
      ])
      // Group 5 is one we built for lonely.com, so it is ours to take apart
      mockBrowser.tabGroups.get.mockResolvedValue({ id: 5, title: "Lonely" })

      const result = await tabGroupService.handleTabUpdate(1)

      expect(result).toBe(false)
      expect(mockBrowser.tabs.ungroup).toHaveBeenCalledWith([1])
    })

    it("should ungroup rather than recurse when the catch-all itself is below its minimum", async () => {
      setupRules({ "rule-catch": catchAll({ minimumTabs: 5 }) })
      tabGroupState.minimumTabsForGroup = 2
      mockBrowser.tabs.get.mockResolvedValue({
        id: 1,
        url: "https://lonely.com",
        pinned: false,
        windowId: 1,
        groupId: 5
      })
      mockBrowser.tabs.query.mockResolvedValue([
        { id: 1, url: "https://lonely.com", pinned: false, windowId: 1, groupId: 5 }
      ])
      // Group 5 is one we built for lonely.com, so it is ours to take apart
      mockBrowser.tabGroups.get.mockResolvedValue({ id: 5, title: "Lonely" })

      const result = await tabGroupService.handleTabUpdate(1)

      expect(result).toBe(false)
      expect(mockBrowser.tabs.group).not.toHaveBeenCalled()
      expect(mockBrowser.tabs.ungroup).toHaveBeenCalledWith([1])
    })
  })

  describe("a site's group forms while one of its tabs waits in the catch-all", () => {
    const CATCH_ALL_GROUP_ID = 50
    const NEW_GROUP_ID = 100

    interface FakeTab {
      id: number
      url: string
      groupId: number
    }

    /**
     * Opens tab 2 and reports which tabs were then moved into the group created
     * for it. Tab 2 is ungrouped, everything else is where the test puts it.
     */
    async function tabsAdoptedWhenTab2Opens(
      tabs: FakeTab[],
      groups: { id: number; title: string }[]
    ): Promise<number[]> {
      let allTabs = tabs.map(tab => ({ ...tab, pinned: false, windowId: 1 }))
      let allGroups = [...groups]

      mockBrowser.tabs.get.mockImplementation(async (id: number) =>
        allTabs.find(tab => tab.id === id)
      )
      mockBrowser.tabs.query.mockImplementation(async (query: { groupId?: number }) =>
        allTabs.filter(tab => query.groupId === undefined || tab.groupId === query.groupId)
      )
      mockBrowser.tabs.group.mockImplementation(async ({ tabIds }: { tabIds: number[] }) => {
        allTabs = allTabs.map(tab =>
          tabIds.includes(tab.id) ? { ...tab, groupId: NEW_GROUP_ID } : tab
        )
        return NEW_GROUP_ID
      })
      mockBrowser.tabGroups.query.mockImplementation(async () => allGroups)
      mockBrowser.tabGroups.get.mockImplementation(async (id: number) =>
        allGroups.find(group => group.id === id)
      )
      mockBrowser.tabGroups.update.mockImplementation(
        async (id: number, { title }: { title: string }) => {
          allGroups = [...allGroups, { id, title }]
        }
      )

      await tabGroupService.handleTabUpdate(2)

      return mockBrowser.tabs.group.mock.calls
        .map(call => call[0] as { groupId?: number; tabIds: number[] })
        .filter(options => options.groupId === NEW_GROUP_ID)
        .flatMap(options => options.tabIds)
    }

    const other = (title = "Other") => ({ id: CATCH_ALL_GROUP_ID, title })
    const waiting = (id: number, url: string): FakeTab => ({
      id,
      url,
      groupId: CATCH_ALL_GROUP_ID
    })
    const opened = (url: string): FakeTab => ({ id: 2, url, groupId: -1 })

    it("should bring the waiting tab along, and only that one", async () => {
      setupRules({ "rule-catch": catchAll() })
      tabGroupState.minimumTabsForGroup = 2

      const adopted = await tabsAdoptedWhenTab2Opens(
        [
          waiting(1, "https://example.com/a"),
          opened("https://example.com/b"),
          waiting(3, "https://lonely.com")
        ],
        [other()]
      )

      expect(adopted).toEqual([1])
    })

    it("should do the same for a rule with its own minimum", async () => {
      setupRules({
        "rule-catch": catchAll(),
        "rule-news": createRule({
          id: "rule-news",
          name: "News",
          domains: ["cnn.com", "bbc.com"],
          minimumTabs: 2
        })
      })

      const adopted = await tabsAdoptedWhenTab2Opens(
        [waiting(1, "https://cnn.com"), opened("https://bbc.com")],
        [other()]
      )

      expect(adopted).toEqual([1])
    })

    it("should recognise the catch-all group when groups are numbered", async () => {
      setupRules({ "rule-catch": catchAll() })
      tabGroupState.minimumTabsForGroup = 2
      tabGroupState.indexGroupTitles = true

      const adopted = await tabsAdoptedWhenTab2Opens(
        [waiting(1, "https://example.com/a"), opened("https://example.com/b")],
        [other("1. Other")]
      )

      expect(adopted).toEqual([1])
    })

    it("should leave a tab that belongs to a different rule", async () => {
      setupRules({
        "rule-catch": catchAll(),
        "rule-docs": createRule({
          id: "rule-docs",
          name: "Docs",
          domains: ["example.com/docs"],
          minimumTabs: 5
        })
      })
      tabGroupState.minimumTabsForGroup = 2

      const adopted = await tabsAdoptedWhenTab2Opens(
        [
          waiting(1, "https://example.com/docs"),
          opened("https://example.com/b"),
          waiting(3, "https://example.com/c")
        ],
        [other()]
      )

      expect(adopted).toEqual([3])
    })

    it("should not take tabs out of a protected catch-all group", async () => {
      setupRules({ "rule-catch": catchAll() })
      tabGroupState.minimumTabsForGroup = 2
      tabGroupState.protectedGroupTitles = ["Other"]

      const adopted = await tabsAdoptedWhenTab2Opens(
        [waiting(1, "https://example.com/a"), opened("https://example.com/b")],
        [other()]
      )

      expect(adopted).toEqual([])
    })

    it("should not take tabs out of any other group", async () => {
      setupRules({ "rule-catch": catchAll() })
      tabGroupState.minimumTabsForGroup = 2

      const adopted = await tabsAdoptedWhenTab2Opens(
        [waiting(1, "https://example.com/a"), opened("https://example.com/b")],
        [other("My research")]
      )

      expect(adopted).toEqual([])
    })
  })

  describe("a group falls below the minimum", () => {
    const SITE_GROUP_ID = 7
    const CATCH_ALL_GROUP_ID = 50

    /** Runs the threshold check on a site's group; returns the tabs filed under the catch-all */
    async function tabsFiledAfterCheck(
      groupId: number,
      tabs: { id: number; url: string; groupId: number }[],
      groups: { id: number; title: string }[]
    ): Promise<number[]> {
      const allTabs = tabs.map(tab => ({ ...tab, pinned: false, windowId: 1 }))
      mockBrowser.tabs.query.mockImplementation(async (query: { groupId?: number }) =>
        allTabs.filter(tab => query.groupId === undefined || tab.groupId === query.groupId)
      )
      mockBrowser.tabGroups.query.mockResolvedValue(groups)

      await tabGroupService.checkGroupThreshold(groupId)

      return mockBrowser.tabs.group.mock.calls
        .map(call => call[0] as { groupId?: number; tabIds: number[] })
        .filter(options => options.groupId === CATCH_ALL_GROUP_ID)
        .flatMap(options => options.tabIds)
    }

    const example = { id: SITE_GROUP_ID, title: "Example" }
    const other = { id: CATCH_ALL_GROUP_ID, title: "Other" }
    const exampleTab = { id: 1, url: "https://example.com", groupId: SITE_GROUP_ID }
    const lonelyTab = { id: 3, url: "https://lonely.com", groupId: CATCH_ALL_GROUP_ID }

    it("should send its remaining tab to the catch-all group", async () => {
      setupRules({ "rule-catch": catchAll() })
      tabGroupState.minimumTabsForGroup = 2

      const filed = await tabsFiledAfterCheck(
        SITE_GROUP_ID,
        [exampleTab, lonelyTab],
        [example, other]
      )

      expect(mockBrowser.tabs.ungroup).toHaveBeenCalledWith([1])
      expect(filed).toEqual([1])
    })

    it("should leave a tab the user had dragged into that group ungrouped", async () => {
      setupRules({ "rule-catch": catchAll() })
      tabGroupState.minimumTabsForGroup = 3

      const filed = await tabsFiledAfterCheck(
        SITE_GROUP_ID,
        [exampleTab, { id: 2, url: "https://github.com", groupId: SITE_GROUP_ID }, lonelyTab],
        [example, other]
      )

      expect(mockBrowser.tabs.ungroup).toHaveBeenCalledWith([1, 2])
      expect(filed).toEqual([1])
    })

    it("should not file a blacklisted tab", async () => {
      setupRules({
        "rule-catch": catchAll(),
        "rule-bl": createRule({
          id: "rule-bl",
          name: "Blocked",
          domains: ["example.com"],
          isBlacklist: true
        })
      })
      tabGroupState.minimumTabsForGroup = 2

      const filed = await tabsFiledAfterCheck(
        SITE_GROUP_ID,
        [exampleTab, lonelyTab],
        [example, other]
      )

      expect(filed).toEqual([])
    })

    it("should not rebuild a catch-all group that is below its own minimum", async () => {
      setupRules({ "rule-catch": catchAll({ minimumTabs: 2 }) })
      tabGroupState.groupByMode = "rules-only"

      await tabsFiledAfterCheck(CATCH_ALL_GROUP_ID, [lonelyTab], [other])

      expect(mockBrowser.tabs.ungroup).toHaveBeenCalledWith([3])
      expect(mockBrowser.tabs.group).not.toHaveBeenCalled()
    })

    it.each([
      "Other",
      "2. Other"
    ])("should use the rule's minimum, not the global one, for a group titled %s", async title => {
      setupRules({ "rule-catch": catchAll() })
      tabGroupState.minimumTabsForGroup = 2

      await tabsFiledAfterCheck(CATCH_ALL_GROUP_ID, [lonelyTab], [{ ...other, title }])

      expect(mockBrowser.tabs.ungroup).not.toHaveBeenCalled()
    })
  })
})
