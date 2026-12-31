import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { tabGroupState } from "../services/TabGroupState"
import { DEFAULT_STATE } from "../types/storage"
import { mockBrowser } from "./setup"

// Mock storage utilities before importing TabGroupService
vi.mock("../utils/storage", () => ({
  getGroupColor: vi.fn().mockResolvedValue(null),
  updateGroupColor: vi.fn().mockResolvedValue(undefined),
  groupColorMapping: {
    getValue: vi.fn().mockResolvedValue({})
  }
}))

// Import TabGroupService after mocking
import { tabGroupService } from "../services/TabGroupService"

/** tabs.query for a window where every group holds one tab and no tab is ungrouped */
async function oneTabPerGroup(query: { groupId?: number } = {}) {
  return query.groupId === undefined ? [] : [{ id: 999, groupId: query.groupId, windowId: 1 }]
}

describe("TabGroupService", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    tabGroupState.updateFromStorage(DEFAULT_STATE)
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  describe("isNewTabUrl", () => {
    it("should return true for chrome://newtab/", () => {
      expect(tabGroupService.isNewTabUrl("chrome://newtab/")).toBe(true)
    })

    it("should return true for about:blank", () => {
      expect(tabGroupService.isNewTabUrl("about:blank")).toBe(true)
    })

    it("should return true for about:newtab", () => {
      expect(tabGroupService.isNewTabUrl("about:newtab")).toBe(true)
    })

    it("should return true for about:home", () => {
      expect(tabGroupService.isNewTabUrl("about:home")).toBe(true)
    })

    it("should return true for chrome-extension:// URLs", () => {
      expect(tabGroupService.isNewTabUrl("chrome-extension://abcd1234/newtab.html")).toBe(true)
    })

    it("should return true for moz-extension:// URLs", () => {
      expect(tabGroupService.isNewTabUrl("moz-extension://abcd1234/newtab.html")).toBe(true)
    })

    it("should return true for edge://newtab/", () => {
      expect(tabGroupService.isNewTabUrl("edge://newtab/")).toBe(true)
    })

    it("should return false for regular URLs", () => {
      expect(tabGroupService.isNewTabUrl("https://example.com")).toBe(false)
    })

    it("should return false for empty string", () => {
      expect(tabGroupService.isNewTabUrl("")).toBe(false)
    })

    it("should return false for undefined", () => {
      expect(tabGroupService.isNewTabUrl(undefined as unknown as string)).toBe(false)
    })

    it("should return false for null", () => {
      expect(tabGroupService.isNewTabUrl(null as unknown as string)).toBe(false)
    })
  })

  describe("handleTabUpdate with system URLs", () => {
    beforeEach(() => {
      tabGroupState.autoGroupingEnabled = true
    })

    it("should skip chrome://settings/ when groupNewTabs is disabled", async () => {
      tabGroupState.groupNewTabs = false
      mockBrowser.tabs.get.mockResolvedValue({
        id: 1,
        url: "chrome://settings/",
        pinned: false,
        windowId: 1
      })

      const result = await tabGroupService.handleTabUpdate(1)

      expect(result).toBe(false)
      expect(mockBrowser.tabs.group).not.toHaveBeenCalled()
    })

    it("should skip chrome://extensions/ when groupNewTabs is disabled", async () => {
      tabGroupState.groupNewTabs = false
      mockBrowser.tabs.get.mockResolvedValue({
        id: 1,
        url: "chrome://extensions/",
        pinned: false,
        windowId: 1
      })

      const result = await tabGroupService.handleTabUpdate(1)

      expect(result).toBe(false)
      expect(mockBrowser.tabs.group).not.toHaveBeenCalled()
    })

    it("should skip about:preferences when groupNewTabs is disabled", async () => {
      tabGroupState.groupNewTabs = false
      mockBrowser.tabs.get.mockResolvedValue({
        id: 1,
        url: "about:preferences",
        pinned: false,
        windowId: 1
      })

      const result = await tabGroupService.handleTabUpdate(1)

      expect(result).toBe(false)
      expect(mockBrowser.tabs.group).not.toHaveBeenCalled()
    })

    it("should skip about:config when groupNewTabs is disabled", async () => {
      tabGroupState.groupNewTabs = false
      mockBrowser.tabs.get.mockResolvedValue({
        id: 1,
        url: "about:config",
        pinned: false,
        windowId: 1
      })

      const result = await tabGroupService.handleTabUpdate(1)

      expect(result).toBe(false)
      expect(mockBrowser.tabs.group).not.toHaveBeenCalled()
    })

    it("should group chrome://settings/ when groupNewTabs is enabled", async () => {
      tabGroupState.groupNewTabs = true
      mockBrowser.tabs.get.mockResolvedValue({
        id: 1,
        url: "chrome://settings/",
        pinned: false,
        windowId: 1,
        groupId: -1
      })
      mockBrowser.tabGroups.query.mockResolvedValue([])
      mockBrowser.tabs.query.mockResolvedValue([
        { id: 1, url: "chrome://settings/", pinned: false }
      ])
      mockBrowser.tabs.group.mockResolvedValue(100)
      mockBrowser.tabGroups.update.mockResolvedValue({})

      const result = await tabGroupService.handleTabUpdate(1)

      expect(result).toBe(true)
      expect(mockBrowser.tabs.group).toHaveBeenCalled()
    })

    it("should still group regular URLs when groupNewTabs is disabled", async () => {
      tabGroupState.groupNewTabs = false
      mockBrowser.tabs.get.mockResolvedValue({
        id: 1,
        url: "https://example.com",
        pinned: false,
        windowId: 1,
        groupId: -1
      })
      mockBrowser.tabGroups.query.mockResolvedValue([])
      mockBrowser.tabs.query.mockResolvedValue([
        { id: 1, url: "https://example.com", pinned: false }
      ])
      mockBrowser.tabs.group.mockResolvedValue(100)
      mockBrowser.tabGroups.update.mockResolvedValue({})

      const result = await tabGroupService.handleTabUpdate(1)

      expect(result).toBe(true)
      expect(mockBrowser.tabs.group).toHaveBeenCalled()
    })
  })

  describe("getEffectiveMinimumTabs", () => {
    it("should return global minimum when no custom rule", () => {
      tabGroupState.minimumTabsForGroup = 3
      expect(tabGroupService.getEffectiveMinimumTabs(null)).toBe(3)
    })

    it("should return rule minimum when custom rule has minimumTabs", () => {
      tabGroupState.minimumTabsForGroup = 3
      const customRule = {
        id: "rule-1",
        name: "Test Rule",
        domains: ["example.com"],
        color: "blue" as const,
        enabled: true,
        priority: 1,
        minimumTabs: 5,
        createdAt: new Date().toISOString()
      }
      expect(tabGroupService.getEffectiveMinimumTabs(customRule)).toBe(5)
    })

    it("should return global minimum when custom rule has undefined minimumTabs", () => {
      tabGroupState.minimumTabsForGroup = 3
      const customRule = {
        id: "rule-1",
        name: "Test Rule",
        domains: ["example.com"],
        color: "blue" as const,
        enabled: true,
        priority: 1,
        createdAt: new Date().toISOString()
      }
      expect(tabGroupService.getEffectiveMinimumTabs(customRule)).toBe(3)
    })

    it("should return 1 when global minimum is not set", () => {
      tabGroupState.minimumTabsForGroup = 0
      expect(tabGroupService.getEffectiveMinimumTabs(null)).toBe(1)
    })
  })

  describe("checkGroupThreshold", () => {
    it("should return false when tabGroups API is not available", async () => {
      const originalTabGroups = mockBrowser.tabGroups
      // @ts-expect-error - intentionally setting to undefined for testing
      mockBrowser.tabGroups = undefined
      const result = await tabGroupService.checkGroupThreshold(1)
      expect(result).toBe(false)
      mockBrowser.tabGroups = originalTabGroups
    })

    it("should return false when group is not found", async () => {
      mockBrowser.tabGroups.query.mockResolvedValue([])
      const result = await tabGroupService.checkGroupThreshold(999)
      expect(result).toBe(false)
    })

    it("should return false when minimum is 1 or less", async () => {
      tabGroupState.minimumTabsForGroup = 1
      mockBrowser.tabGroups.query.mockResolvedValue([{ id: 1, title: "Test" }])
      const result = await tabGroupService.checkGroupThreshold(1)
      expect(result).toBe(false)
      expect(mockBrowser.tabs.ungroup).not.toHaveBeenCalled()
    })

    it("should ungroup tabs when group is below threshold", async () => {
      tabGroupState.minimumTabsForGroup = 3
      mockBrowser.tabGroups.query.mockResolvedValue([{ id: 1, title: "Test" }])
      mockBrowser.tabs.query.mockResolvedValue([
        { id: 101, groupId: 1, pinned: false, url: "https://test.com" },
        { id: 102, groupId: 1, pinned: false, url: "https://test.com" }
      ])

      const result = await tabGroupService.checkGroupThreshold(1)
      expect(result).toBe(true)
      expect(mockBrowser.tabs.ungroup).toHaveBeenCalledWith([101, 102])
    })

    it("should not ungroup tabs when group meets threshold", async () => {
      tabGroupState.minimumTabsForGroup = 2
      mockBrowser.tabGroups.query.mockResolvedValue([{ id: 1, title: "Test" }])
      mockBrowser.tabs.query.mockResolvedValue([
        { id: 101, groupId: 1, pinned: false },
        { id: 102, groupId: 1, pinned: false },
        { id: 103, groupId: 1, pinned: false }
      ])

      const result = await tabGroupService.checkGroupThreshold(1)
      expect(result).toBe(false)
      expect(mockBrowser.tabs.ungroup).not.toHaveBeenCalled()
    })

    it("should exclude pinned tabs from count", async () => {
      tabGroupState.minimumTabsForGroup = 3
      mockBrowser.tabGroups.query.mockResolvedValue([{ id: 1, title: "Test" }])
      mockBrowser.tabs.query.mockResolvedValue([
        { id: 101, groupId: 1, pinned: false, url: "https://test.com" },
        { id: 102, groupId: 1, pinned: false, url: "https://test.com" },
        { id: 103, groupId: 1, pinned: true, url: "https://test.com" }
      ])

      const result = await tabGroupService.checkGroupThreshold(1)
      expect(result).toBe(true)
      expect(mockBrowser.tabs.ungroup).toHaveBeenCalledWith([101, 102, 103])
    })
  })

  describe("checkAllGroupsThreshold", () => {
    it("should check threshold for all groups", async () => {
      tabGroupState.minimumTabsForGroup = 3
      mockBrowser.tabGroups.query.mockResolvedValue([
        { id: 1, title: "Group1" },
        { id: 2, title: "Group2" }
      ])
      mockBrowser.tabs.query.mockResolvedValue([{ id: 101, groupId: 1, pinned: false }])

      await tabGroupService.checkAllGroupsThreshold()

      expect(mockBrowser.tabGroups.query).toHaveBeenCalledWith({
        windowId: mockBrowser.windows.WINDOW_ID_CURRENT
      })
    })
  })

  describe("ungroupSystemTabs", () => {
    it("should return true when no System group exists", async () => {
      mockBrowser.tabGroups.query.mockResolvedValue([{ id: 1, title: "Other" }])

      const result = await tabGroupService.ungroupSystemTabs()
      expect(result).toBe(true)
      expect(mockBrowser.tabs.ungroup).not.toHaveBeenCalled()
    })

    it("should ungroup all tabs from System group", async () => {
      mockBrowser.tabGroups.query.mockResolvedValue([
        { id: 1, title: "System" },
        { id: 2, title: "Other" }
      ])
      mockBrowser.tabs.query.mockResolvedValue([{ id: 101 }, { id: 102 }, { id: 103 }])

      const result = await tabGroupService.ungroupSystemTabs()
      expect(result).toBe(true)
      expect(mockBrowser.tabs.ungroup).toHaveBeenCalledWith([101, 102, 103])
    })

    it("should handle empty System group", async () => {
      mockBrowser.tabGroups.query.mockResolvedValue([{ id: 1, title: "System" }])
      mockBrowser.tabs.query.mockResolvedValue([])

      const result = await tabGroupService.ungroupSystemTabs()
      expect(result).toBe(true)
      expect(mockBrowser.tabs.ungroup).not.toHaveBeenCalled()
    })
  })

  describe("groupAllTabs", () => {
    beforeEach(() => {
      tabGroupState.autoGroupingEnabled = true
      tabGroupState.groupNewTabs = true
    })

    it("should return false when auto-grouping is disabled", async () => {
      tabGroupState.autoGroupingEnabled = false
      const result = await tabGroupService.groupAllTabs()
      expect(result).toBe(false)
    })

    it("should skip chrome-extension:// URLs", async () => {
      mockBrowser.tabs.query.mockResolvedValue([
        { id: 1, url: "chrome-extension://abcd/popup.html" }
      ])

      await tabGroupService.groupAllTabs()
      expect(mockBrowser.tabs.get).not.toHaveBeenCalled()
    })

    it("should group empty URL tabs into System when groupNewTabs is enabled", async () => {
      tabGroupState.groupNewTabs = true
      const tabData = { id: 1, url: "", groupId: -1, pinned: false, windowId: 1 }
      mockBrowser.tabs.get.mockResolvedValue(tabData)
      mockBrowser.tabs.query.mockResolvedValue([tabData])
      mockBrowser.tabGroups.query.mockResolvedValue([])
      mockBrowser.tabs.group.mockResolvedValue(100)
      mockBrowser.tabGroups.update.mockResolvedValue({})

      await tabGroupService.groupAllTabs()

      expect(mockBrowser.tabs.group).toHaveBeenCalledWith({
        tabIds: [1],
        createProperties: { windowId: 1 }
      })
    })

    it("should skip empty URL tabs when groupNewTabs is disabled", async () => {
      tabGroupState.groupNewTabs = false
      mockBrowser.tabs.query.mockResolvedValue([
        { id: 1, url: "", groupId: -1, pinned: false, windowId: 1 }
      ])

      await tabGroupService.groupAllTabs()

      expect(mockBrowser.tabs.group).not.toHaveBeenCalled()
    })

    it("should handle undefined URL tabs as potential new tabs", async () => {
      tabGroupState.groupNewTabs = true
      const tabData = { id: 1, url: undefined, groupId: -1, pinned: false, windowId: 1 }
      mockBrowser.tabs.get.mockResolvedValue(tabData)
      mockBrowser.tabs.query.mockResolvedValue([tabData])
      mockBrowser.tabGroups.query.mockResolvedValue([])
      mockBrowser.tabs.group.mockResolvedValue(100)
      mockBrowser.tabGroups.update.mockResolvedValue({})

      await tabGroupService.groupAllTabs()

      expect(mockBrowser.tabs.group).toHaveBeenCalledWith({
        tabIds: [1],
        createProperties: { windowId: 1 }
      })
    })
  })

  // The browser makes a group in the window used last when it isn't given one
  describe("the window of a new group", () => {
    const tab = {
      id: 1,
      url: "https://site.com/",
      groupId: -1,
      pinned: false,
      windowId: 7
    } as Browser.tabs.Tab
    const newGroupIn = (windowId: number) => ({ tabIds: [1], createProperties: { windowId } })

    beforeEach(() => {
      mockBrowser.tabs.get.mockResolvedValue(tab)
      mockBrowser.tabs.query.mockResolvedValue([])
      mockBrowser.tabGroups.query.mockResolvedValue([])
      mockBrowser.tabs.group.mockResolvedValue(100)
    })

    it("should be the one its tab is in", async () => {
      await tabGroupService.moveTabToTargetGroup(1, tab, "Site")

      expect(mockBrowser.tabs.group.mock.calls).toEqual([[newGroupIn(7)]])
    })

    it("should be the one its tab was dragged to while tabs couldn't be edited", async () => {
      mockBrowser.tabs.group.mockImplementationOnce(async () => {
        mockBrowser.tabs.get.mockResolvedValue({ ...tab, windowId: 8 })
        throw new Error("Tabs cannot be edited right now (user may be dragging a tab).")
      })

      await tabGroupService.moveTabToTargetGroup(1, tab, "Site")

      expect(mockBrowser.tabs.group.mock.calls).toEqual([[newGroupIn(7)], [newGroupIn(8)]])
    })
  })

  describe("groupAllTabsManually", () => {
    beforeEach(() => {
      tabGroupState.groupNewTabs = true
    })

    it("should skip chrome-extension:// URLs", async () => {
      mockBrowser.tabs.query.mockResolvedValue([
        { id: 1, url: "chrome-extension://abcd/popup.html" }
      ])

      await tabGroupService.groupAllTabsManually()
      expect(mockBrowser.tabs.get).not.toHaveBeenCalled()
    })

    it("should group empty URL tabs into System when groupNewTabs is enabled", async () => {
      tabGroupState.groupNewTabs = true
      const tabData = { id: 1, url: "", groupId: -1, pinned: false, windowId: 1 }
      mockBrowser.tabs.get.mockResolvedValue(tabData)
      mockBrowser.tabs.query.mockResolvedValue([tabData])
      mockBrowser.tabGroups.query.mockResolvedValue([])
      mockBrowser.tabs.group.mockResolvedValue(100)
      mockBrowser.tabGroups.update.mockResolvedValue({})

      await tabGroupService.groupAllTabsManually()

      expect(mockBrowser.tabs.group).toHaveBeenCalledWith({
        tabIds: [1],
        createProperties: { windowId: 1 }
      })
    })

    it("should skip empty URL tabs when groupNewTabs is disabled", async () => {
      tabGroupState.groupNewTabs = false
      mockBrowser.tabs.query.mockResolvedValue([
        { id: 1, url: "", groupId: -1, pinned: false, windowId: 1 }
      ])

      await tabGroupService.groupAllTabsManually()

      expect(mockBrowser.tabs.group).not.toHaveBeenCalled()
    })

    it("should skip new tab URLs when groupNewTabs is disabled", async () => {
      tabGroupState.groupNewTabs = false
      mockBrowser.tabs.query.mockResolvedValue([
        { id: 1, url: "chrome://newtab/", groupId: -1, pinned: false }
      ])

      await tabGroupService.groupAllTabsManually()

      expect(mockBrowser.tabs.get).not.toHaveBeenCalled()
      expect(mockBrowser.tabs.group).not.toHaveBeenCalled()
    })

    it("should group new tab URLs when groupNewTabs is enabled", async () => {
      tabGroupState.groupNewTabs = true
      tabGroupState.autoGroupingEnabled = true
      mockBrowser.tabs.query.mockResolvedValue([
        { id: 1, url: "chrome://newtab/", groupId: -1, pinned: false }
      ])
      mockBrowser.tabs.get.mockResolvedValue({
        id: 1,
        url: "chrome://newtab/",
        groupId: -1,
        pinned: false,
        windowId: 1
      })
      mockBrowser.tabGroups.query.mockResolvedValue([])
      mockBrowser.tabs.group.mockResolvedValue(100)
      mockBrowser.tabGroups.update.mockResolvedValue({})

      await tabGroupService.groupAllTabsManually()

      expect(mockBrowser.tabs.get).toHaveBeenCalledWith(1)
    })

    it("should respect groupNewTabs setting for about:blank", async () => {
      tabGroupState.groupNewTabs = false
      mockBrowser.tabs.query.mockResolvedValue([
        { id: 1, url: "about:blank", groupId: -1, pinned: false }
      ])

      await tabGroupService.groupAllTabsManually()

      expect(mockBrowser.tabs.get).not.toHaveBeenCalled()
    })

    it("should skip chrome://settings/ when groupNewTabs is disabled (manual grouping)", async () => {
      tabGroupState.groupNewTabs = false
      mockBrowser.tabs.query.mockResolvedValue([
        { id: 1, url: "chrome://settings/", groupId: -1, pinned: false }
      ])

      await tabGroupService.groupAllTabsManually()

      expect(mockBrowser.tabs.get).not.toHaveBeenCalled()
      expect(mockBrowser.tabs.group).not.toHaveBeenCalled()
    })

    it("should skip chrome://extensions/ when groupNewTabs is disabled (manual grouping)", async () => {
      tabGroupState.groupNewTabs = false
      mockBrowser.tabs.query.mockResolvedValue([
        { id: 1, url: "chrome://extensions/", groupId: -1, pinned: false }
      ])

      await tabGroupService.groupAllTabsManually()

      expect(mockBrowser.tabs.get).not.toHaveBeenCalled()
      expect(mockBrowser.tabs.group).not.toHaveBeenCalled()
    })

    it("should skip about:config when groupNewTabs is disabled (manual grouping)", async () => {
      tabGroupState.groupNewTabs = false
      mockBrowser.tabs.query.mockResolvedValue([
        { id: 1, url: "about:config", groupId: -1, pinned: false }
      ])

      await tabGroupService.groupAllTabsManually()

      expect(mockBrowser.tabs.get).not.toHaveBeenCalled()
      expect(mockBrowser.tabs.group).not.toHaveBeenCalled()
    })

    it("should skip about:preferences when groupNewTabs is disabled (manual grouping)", async () => {
      tabGroupState.groupNewTabs = false
      mockBrowser.tabs.query.mockResolvedValue([
        { id: 1, url: "about:preferences", groupId: -1, pinned: false }
      ])

      await tabGroupService.groupAllTabsManually()

      expect(mockBrowser.tabs.get).not.toHaveBeenCalled()
      expect(mockBrowser.tabs.group).not.toHaveBeenCalled()
    })
  })

  describe("systemGroupEnabled", () => {
    beforeEach(() => {
      tabGroupState.autoGroupingEnabled = true
      tabGroupState.systemGroupEnabled = false
      // groupNewTabs stays on: the System group toggle must win regardless
      tabGroupState.groupNewTabs = true
    })

    it("should skip system URLs when the System group is disabled", async () => {
      mockBrowser.tabs.get.mockResolvedValue({
        id: 1,
        url: "chrome://settings/",
        pinned: false,
        windowId: 1
      })

      const result = await tabGroupService.handleTabUpdate(1)

      expect(result).toBe(false)
      expect(mockBrowser.tabs.group).not.toHaveBeenCalled()
    })

    it("should skip system URLs even when grouping is forced", async () => {
      mockBrowser.tabs.get.mockResolvedValue({
        id: 1,
        url: "about:config",
        pinned: false,
        windowId: 1
      })

      const result = await tabGroupService.handleTabUpdate(1, true)

      expect(result).toBe(false)
      expect(mockBrowser.tabs.group).not.toHaveBeenCalled()
    })

    it("should skip system URLs in rules-only mode when the System group is disabled", async () => {
      tabGroupState.groupByMode = "rules-only"
      mockBrowser.tabs.get.mockResolvedValue({
        id: 1,
        url: "chrome://extensions/",
        pinned: false,
        windowId: 1
      })

      const result = await tabGroupService.handleTabUpdate(1)

      expect(result).toBe(false)
      expect(mockBrowser.tabs.group).not.toHaveBeenCalled()
    })

    it("should skip empty-URL tabs during bulk grouping when the System group is disabled", async () => {
      mockBrowser.tabs.query.mockResolvedValue([{ id: 1, url: "", groupId: -1, pinned: false }])

      await tabGroupService.groupAllTabs()

      expect(mockBrowser.tabs.group).not.toHaveBeenCalled()
    })

    it("should still group regular URLs when the System group is disabled", async () => {
      mockBrowser.tabs.get.mockResolvedValue({
        id: 1,
        url: "https://example.com",
        pinned: false,
        windowId: 1,
        groupId: -1
      })
      mockBrowser.tabs.query.mockResolvedValue([
        { id: 1, url: "https://example.com", pinned: false, groupId: -1, windowId: 1 }
      ])

      const result = await tabGroupService.handleTabUpdate(1)

      expect(result).toBe(true)
      expect(mockBrowser.tabs.group).toHaveBeenCalled()
    })

    describe("websites whose name has no dot", () => {
      const tab = { id: 1, url: "http://intranet/", pinned: false, windowId: 1, groupId: -1 }

      beforeEach(() => {
        mockBrowser.tabs.get.mockResolvedValue(tab)
        mockBrowser.tabs.query.mockResolvedValue([tab])
        mockBrowser.tabs.group.mockResolvedValue(100)
      })

      function addWorkRule(groupByMode: "domain" | "rules-only"): void {
        tabGroupState.updateFromStorage({
          ...DEFAULT_STATE,
          systemGroupEnabled: false,
          groupByMode,
          customRules: {
            work: {
              id: "work",
              name: "Work",
              domains: ["intranet"],
              color: "blue",
              enabled: true,
              priority: 1,
              createdAt: ""
            }
          }
        })
      }

      it.each(["domain", "rules-only"] as const)("should follow a rule in %s mode", async mode => {
        addWorkRule(mode)
        await tabGroupService.handleTabUpdate(1)

        expect(mockBrowser.tabGroups.update).toHaveBeenCalledWith(
          100,
          expect.objectContaining({ title: "Work" })
        )
      })

      it("should follow a rule when all tabs are grouped by hand", async () => {
        addWorkRule("domain")
        await tabGroupService.groupAllTabsManually()

        expect(mockBrowser.tabGroups.update).toHaveBeenCalledWith(
          100,
          expect.objectContaining({ title: "Work" })
        )
      })

      it.each([true, false])("should get their own group, with System on: %s", async isOn => {
        tabGroupState.systemGroupEnabled = isOn
        await tabGroupService.handleTabUpdate(1)

        expect(mockBrowser.tabGroups.update).toHaveBeenCalledWith(
          100,
          expect.objectContaining({ title: "Intranet" })
        )
      })
    })

    it("should still group system URLs when the System group is enabled", async () => {
      tabGroupState.systemGroupEnabled = true
      mockBrowser.tabs.get.mockResolvedValue({
        id: 1,
        url: "chrome://settings/",
        pinned: false,
        windowId: 1,
        groupId: -1
      })
      mockBrowser.tabs.query.mockResolvedValue([
        { id: 1, url: "chrome://settings/", pinned: false, groupId: -1, windowId: 1 }
      ])

      const result = await tabGroupService.handleTabUpdate(1)

      expect(result).toBe(true)
      expect(mockBrowser.tabs.group).toHaveBeenCalled()
    })
  })

  describe("ungroupSystemTabs", () => {
    it("should ungroup System groups across all windows", async () => {
      mockBrowser.tabGroups.query.mockResolvedValue([
        { id: 10, title: "System", windowId: 1 },
        { id: 11, title: "Example", windowId: 1 },
        { id: 12, title: "System", windowId: 2 }
      ])
      mockBrowser.tabs.query.mockImplementation(({ groupId }: { groupId: number }) =>
        Promise.resolve(groupId === 10 ? [{ id: 1 }] : groupId === 12 ? [{ id: 2 }] : [])
      )

      const result = await tabGroupService.ungroupSystemTabs()

      expect(result).toBe(true)
      expect(mockBrowser.tabs.ungroup).toHaveBeenCalledTimes(2)
      expect(mockBrowser.tabs.ungroup).toHaveBeenCalledWith([1])
      expect(mockBrowser.tabs.ungroup).toHaveBeenCalledWith([2])
    })

    it("should ungroup System groups that carry a sort index prefix", async () => {
      mockBrowser.tabGroups.query.mockResolvedValue([{ id: 10, title: "3. System", windowId: 1 }])
      mockBrowser.tabs.query.mockResolvedValue([{ id: 1 }])

      await tabGroupService.ungroupSystemTabs()

      expect(mockBrowser.tabs.ungroup).toHaveBeenCalledWith([1])
    })
  })

  describe("findGroupByTitle", () => {
    it("should return group when found by title", async () => {
      const group = { id: 1, title: "Test", windowId: 1 }
      mockBrowser.tabGroups.query.mockResolvedValue([group])
      mockBrowser.tabs.query.mockResolvedValue([{ id: 10, groupId: 1, windowId: 1 }])

      const result = await tabGroupService.findGroupByTitle("Test", 1)
      expect(result).toEqual(group)
    })

    // Zen keeps every workspace in one window. tabGroups.query returns every
    // workspace's groups, but tabs.query only sees the workspace in view, so a
    // group with no tab it can see belongs to another workspace. Filing a tab
    // into it moves the tab out of the workspace the user is in.
    it("should skip a group whose tabs tabs.query can't see", async () => {
      mockBrowser.tabGroups.query.mockResolvedValue([
        { id: 1, title: "System", windowId: 1 },
        { id: 2, title: "System", windowId: 1 }
      ])
      mockBrowser.tabs.query.mockImplementation(async (query: { groupId?: number }) =>
        query.groupId === 2 ? [{ id: 20, groupId: 2, windowId: 1 }] : []
      )

      const result = await tabGroupService.findGroupByTitle("System", 1)
      expect(result?.id).toBe(2)
    })

    it("should start a new group rather than file a tab into one it can't see", async () => {
      tabGroupState.updateFromStorage({ ...DEFAULT_STATE, autoGroupingEnabled: true })
      const tab = { id: 1, url: "https://example.com", pinned: false, windowId: 1, groupId: -1 }
      mockBrowser.tabs.get.mockResolvedValue(tab)
      mockBrowser.tabGroups.query.mockResolvedValue([{ id: 5, title: "Example", windowId: 1 }])
      mockBrowser.tabs.query.mockImplementation(async (query: { groupId?: number }) =>
        query.groupId === undefined ? [tab] : []
      )
      mockBrowser.tabs.group.mockResolvedValue(6)

      await tabGroupService.handleTabUpdate(1)

      expect(mockBrowser.tabs.group).toHaveBeenCalledWith({
        tabIds: [1],
        createProperties: { windowId: 1 }
      })
      expect(mockBrowser.tabs.group).not.toHaveBeenCalledWith(
        expect.objectContaining({ groupId: 5 })
      )
    })

    // In Zen, a tab updating in a workspace out of view can't see its own
    // group. It must stay there, not be pulled into this workspace's group.
    it("should leave a tab in its own group without checking that group", async () => {
      tabGroupState.updateFromStorage({ ...DEFAULT_STATE, autoGroupingEnabled: true })
      const tab = { id: 1, url: "https://example.com/next", pinned: false, windowId: 1, groupId: 5 }
      mockBrowser.tabs.get.mockResolvedValue(tab)
      mockBrowser.tabGroups.query.mockResolvedValue([
        { id: 5, title: "Example", windowId: 1 },
        { id: 7, title: "Example", windowId: 1 }
      ])
      mockBrowser.tabs.query.mockImplementation(async (query: { groupId?: number }) =>
        query.groupId === 7 ? [{ id: 2, groupId: 7, windowId: 1 }] : []
      )

      await tabGroupService.handleTabUpdate(1)

      expect(mockBrowser.tabs.group).not.toHaveBeenCalled()
      expect(mockBrowser.tabs.query).not.toHaveBeenCalledWith(
        expect.objectContaining({ groupId: 5 })
      )
    })

    it("should return null when the only match has no tab tabs.query can see", async () => {
      mockBrowser.tabGroups.query.mockResolvedValue([{ id: 1, title: "System", windowId: 1 }])
      mockBrowser.tabs.query.mockResolvedValue([])

      const result = await tabGroupService.findGroupByTitle("System", 1)
      expect(result).toBe(null)
    })

    it("should return null when group not found", async () => {
      mockBrowser.tabGroups.query.mockResolvedValue([{ id: 1, title: "Other", windowId: 1 }])

      const result = await tabGroupService.findGroupByTitle("Test", 1)
      expect(result).toBe(null)
    })
  })

  describe("ungroupAllTabs", () => {
    it("should ungroup all grouped tabs", async () => {
      mockBrowser.tabGroups.get.mockResolvedValue({ id: 100, title: "Example" })
      mockBrowser.tabs.query.mockResolvedValue([
        { id: 1, groupId: 100, url: "https://example.com" },
        { id: 2, groupId: 100, url: "https://example.com/page" },
        { id: 3, groupId: -1 }
      ])

      const result = await tabGroupService.ungroupAllTabs()
      expect(result).toBe(true)
      expect(mockBrowser.tabs.ungroup).toHaveBeenCalledWith([1, 2])
    })

    it("should handle no grouped tabs", async () => {
      mockBrowser.tabs.query.mockResolvedValue([
        { id: 1, groupId: -1 },
        { id: 2, groupId: -1 }
      ])

      const result = await tabGroupService.ungroupAllTabs()
      expect(result).toBe(true)
      expect(mockBrowser.tabs.ungroup).not.toHaveBeenCalled()
    })
  })

  describe("Firefox View", () => {
    // Firefox opens it as a hidden blank tab first
    const firefoxView = {
      id: 1,
      url: "about:firefoxview",
      hidden: true,
      pinned: false,
      windowId: 1,
      groupId: -1
    }

    beforeEach(() => {
      vi.clearAllMocks()
      mockBrowser.tabGroups.query.mockResolvedValue([])
      mockBrowser.tabs.query.mockResolvedValue([firefoxView])
      mockBrowser.tabs.group.mockResolvedValue(100)
    })

    describe.each(["domain", "rules-only"] as const)("in %s mode", groupByMode => {
      beforeEach(() => {
        tabGroupState.updateFromStorage({ ...DEFAULT_STATE, groupByMode })
      })

      it.each([
        "about:blank",
        "about:firefoxview",
        "about:firefoxview#history"
      ])("should not be grouped: %s", async url => {
        mockBrowser.tabs.get.mockResolvedValue({ ...firefoxView, url })

        expect(await tabGroupService.handleTabUpdate(1, true)).toBe(false)
        expect(mockBrowser.tabs.group).not.toHaveBeenCalled()
      })

      it("should be taken out of the System group", async () => {
        mockBrowser.tabGroups.get.mockResolvedValue({ id: 5, title: "System", windowId: 1 })
        mockBrowser.tabs.get.mockResolvedValue({ ...firefoxView, groupId: 5 })

        await tabGroupService.handleTabUpdate(1)

        expect(mockBrowser.tabs.ungroup).toHaveBeenCalledWith([1])
        expect(mockBrowser.tabs.group).not.toHaveBeenCalled()
      })

      it("should not count towards a System group", async () => {
        const settings = { ...firefoxView, id: 2, url: "about:config", hidden: false }
        mockBrowser.tabs.query.mockResolvedValue([firefoxView, settings])

        expect(await tabGroupService.countTabsForGroup("System", 1, null, 2)).toBe(1)
      })
    })

    it.each([
      "file:///Users/me/report.pdf",
      "about:addons",
      "moz-extension://abc/page.html"
    ])("should not take other tabs that are hidden out of a group: %s", async url => {
      tabGroupState.updateFromStorage({ ...DEFAULT_STATE, groupByMode: "rules-only" })
      mockBrowser.tabGroups.get.mockResolvedValue({ id: 5, title: "System", windowId: 1 })
      mockBrowser.tabs.get.mockResolvedValue({ ...firefoxView, url, groupId: 5 })

      await tabGroupService.handleTabUpdate(1)

      expect(mockBrowser.tabs.ungroup).not.toHaveBeenCalled()
    })

    it("should not keep websites that are hidden out of their group", async () => {
      tabGroupState.updateFromStorage({ ...DEFAULT_STATE })
      const hidden = { ...firefoxView, url: "https://example.com/" }
      mockBrowser.tabs.get.mockResolvedValue(hidden)
      mockBrowser.tabs.query.mockResolvedValue([hidden])

      await tabGroupService.handleTabUpdate(1)

      expect(mockBrowser.tabs.group).toHaveBeenCalled()
    })
  })

  describe("pinned tabs handling - comprehensive", () => {
    beforeEach(() => {
      vi.clearAllMocks()
      tabGroupState.updateFromStorage({ ...DEFAULT_STATE, autoGroupingEnabled: true })
    })

    describe("handleTabUpdate with pinned tabs", () => {
      it("should skip pinned tabs in handleTabUpdate", async () => {
        mockBrowser.tabs.get.mockResolvedValue({
          id: 1,
          url: "https://example.com",
          pinned: true,
          windowId: 1
        })

        const result = await tabGroupService.handleTabUpdate(1)

        expect(result).toBe(false)
        expect(mockBrowser.tabs.group).not.toHaveBeenCalled()
      })

      it("should group non-pinned tabs normally", async () => {
        mockBrowser.tabs.get.mockResolvedValue({
          id: 1,
          url: "https://example.com",
          pinned: false,
          windowId: 1,
          groupId: -1
        })
        mockBrowser.tabGroups.query.mockResolvedValue([])
        mockBrowser.tabs.query.mockResolvedValue([
          { id: 1, url: "https://example.com", pinned: false }
        ])
        mockBrowser.tabs.group.mockResolvedValue(100)
        mockBrowser.tabGroups.update.mockResolvedValue({})

        const result = await tabGroupService.handleTabUpdate(1)

        expect(mockBrowser.tabs.group).toHaveBeenCalled()
        expect(result).toBe(true)
      })

      it("should return false for pinned tabs even when forceGrouping is true", async () => {
        mockBrowser.tabs.get.mockResolvedValue({
          id: 1,
          url: "https://example.com",
          pinned: true,
          windowId: 1
        })

        const result = await tabGroupService.handleTabUpdate(1, true)

        expect(result).toBe(false)
        expect(mockBrowser.tabs.group).not.toHaveBeenCalled()
      })
    })

    describe("countTabsForGroup with pinned tabs", () => {
      it("should exclude pinned tabs from group tab count", async () => {
        mockBrowser.tabs.query.mockResolvedValue([
          { id: 1, url: "https://example.com", pinned: true },
          { id: 2, url: "https://example.com", pinned: false },
          { id: 3, url: "https://example.com", pinned: false }
        ])

        const count = await tabGroupService.countTabsForGroup("Example", 1, null)

        // Should be 2 (excludes pinned tab)
        expect(count).toBe(2)
      })

      it("should count zero when all tabs are pinned", async () => {
        mockBrowser.tabs.query.mockResolvedValue([
          { id: 1, url: "https://example.com", pinned: true },
          { id: 2, url: "https://example.com", pinned: true }
        ])

        const count = await tabGroupService.countTabsForGroup("Example", 1, null)

        expect(count).toBe(0)
      })
    })

    describe("countTabsForGroup with system URLs", () => {
      it("should count chrome://settings/ tabs for System group", async () => {
        mockBrowser.tabs.query.mockResolvedValue([
          { id: 1, url: "chrome://settings/", pinned: false },
          { id: 2, url: "chrome://newtab/", pinned: false },
          { id: 3, url: "about:blank", pinned: false }
        ])

        const count = await tabGroupService.countTabsForGroup("System", 1, null)

        expect(count).toBe(3)
      })

      it("should count chrome://extensions/ for System group", async () => {
        mockBrowser.tabs.query.mockResolvedValue([
          { id: 1, url: "chrome://extensions/", pinned: false },
          { id: 2, url: "about:config", pinned: false }
        ])

        const count = await tabGroupService.countTabsForGroup("System", 1, null)

        expect(count).toBe(2)
      })

      it("should count about:preferences for System group", async () => {
        mockBrowser.tabs.query.mockResolvedValue([
          { id: 1, url: "about:preferences", pinned: false },
          { id: 2, url: "https://example.com", pinned: false }
        ])

        const count = await tabGroupService.countTabsForGroup("System", 1, null)

        // Only about:preferences is a system URL, example.com is not
        expect(count).toBe(1)
      })

      // They are about to load the address that decides their group
      it("should not count tabs with empty URLs for System group", async () => {
        mockBrowser.tabs.query.mockResolvedValue([
          { id: 1, url: "", pinned: false },
          { id: 2, url: undefined, pinned: false },
          { id: 3, url: "chrome://settings/", pinned: false }
        ])

        const count = await tabGroupService.countTabsForGroup("System", 1, null)

        expect(count).toBe(1)
      })
    })

    describe("checkGroupThreshold with pinned tabs", () => {
      it("should exclude pinned tabs when checking group threshold", async () => {
        tabGroupState.minimumTabsForGroup = 2
        mockBrowser.tabGroups.query.mockResolvedValue([{ id: 1, title: "Test" }])
        mockBrowser.tabs.query.mockResolvedValue([
          { id: 101, groupId: 1, pinned: true, url: "https://test.com" }, // Pinned - excluded
          { id: 102, groupId: 1, pinned: false, url: "https://test.com" } // Only 1 unpinned
        ])

        const result = await tabGroupService.checkGroupThreshold(1)

        // Should ungroup because only 1 unpinned tab (below threshold of 2)
        expect(result).toBe(true)
        expect(mockBrowser.tabs.ungroup).toHaveBeenCalledWith([101, 102])
      })

      it("should not ungroup when unpinned tabs meet threshold", async () => {
        tabGroupState.minimumTabsForGroup = 2
        mockBrowser.tabGroups.query.mockResolvedValue([{ id: 1, title: "Test" }])
        mockBrowser.tabs.query.mockResolvedValue([
          { id: 101, groupId: 1, pinned: true },
          { id: 102, groupId: 1, pinned: false },
          { id: 103, groupId: 1, pinned: false }
        ])

        const result = await tabGroupService.checkGroupThreshold(1)

        // Should NOT ungroup because 2 unpinned tabs meet threshold
        expect(result).toBe(false)
        expect(mockBrowser.tabs.ungroup).not.toHaveBeenCalled()
      })
    })

    describe("groupAllTabs with pinned tabs", () => {
      it("should skip pinned tabs during bulk grouping", async () => {
        tabGroupState.autoGroupingEnabled = true
        mockBrowser.tabs.query.mockResolvedValue([
          { id: 1, url: "https://example.com", pinned: true, groupId: -1 },
          { id: 2, url: "https://example.com", pinned: false, groupId: -1 }
        ])
        mockBrowser.tabs.get.mockImplementation(async (tabId: number) => {
          if (tabId === 1) {
            return { id: 1, url: "https://example.com", pinned: true, windowId: 1, groupId: -1 }
          }
          return { id: 2, url: "https://example.com", pinned: false, windowId: 1, groupId: -1 }
        })
        mockBrowser.tabGroups.query.mockResolvedValue([])
        mockBrowser.tabs.group.mockResolvedValue(100)
        mockBrowser.tabGroups.update.mockResolvedValue({})

        await tabGroupService.groupAllTabs()

        // Should have been called for tab 2 but not attempt to group pinned tab 1
        // Tab 1 is pinned so handleTabUpdate returns false early
        expect(mockBrowser.tabs.get).toHaveBeenCalledWith(2)
      })
    })
  })

  describe("collapseOtherGroups", () => {
    beforeEach(() => {
      vi.clearAllMocks()
    })

    it("should collapse all groups except the active tab's group", async () => {
      const activeTab = { id: 1, groupId: 100, windowId: 1, active: true }
      mockBrowser.tabs.get.mockResolvedValue(activeTab)
      // Mock tabs.query to return the active tab when queried for active tab
      mockBrowser.tabs.query.mockResolvedValue([activeTab])
      mockBrowser.tabGroups.query.mockResolvedValue([
        { id: 100, collapsed: false },
        { id: 101, collapsed: false },
        { id: 102, collapsed: false }
      ])

      await tabGroupService.collapseOtherGroups(1)

      expect(mockBrowser.tabGroups.update).toHaveBeenCalledWith(101, { collapsed: true })
      expect(mockBrowser.tabGroups.update).toHaveBeenCalledWith(102, { collapsed: true })
      expect(mockBrowser.tabGroups.update).not.toHaveBeenCalledWith(100, { collapsed: true })
    })

    it("should expand active group if it was collapsed", async () => {
      const activeTab = { id: 1, groupId: 100, windowId: 1, active: true }
      mockBrowser.tabs.get.mockResolvedValue(activeTab)
      mockBrowser.tabs.query.mockResolvedValue([activeTab])
      mockBrowser.tabGroups.query.mockResolvedValue([
        { id: 100, collapsed: true },
        { id: 101, collapsed: false }
      ])

      await tabGroupService.collapseOtherGroups(1)

      expect(mockBrowser.tabGroups.update).toHaveBeenCalledWith(100, { collapsed: false })
      expect(mockBrowser.tabGroups.update).toHaveBeenCalledWith(101, { collapsed: true })
    })

    it("should collapse all groups when active tab is ungrouped", async () => {
      const activeTab = { id: 1, groupId: -1, windowId: 1, active: true }
      mockBrowser.tabs.get.mockResolvedValue(activeTab)
      mockBrowser.tabs.query.mockResolvedValue([activeTab])
      mockBrowser.tabGroups.query.mockResolvedValue([
        { id: 100, collapsed: false },
        { id: 101, collapsed: false }
      ])

      await tabGroupService.collapseOtherGroups(1)

      expect(mockBrowser.tabGroups.update).toHaveBeenCalledWith(100, { collapsed: true })
      expect(mockBrowser.tabGroups.update).toHaveBeenCalledWith(101, { collapsed: true })
    })

    it("should skip already collapsed groups", async () => {
      const activeTab = { id: 1, groupId: 100, windowId: 1, active: true }
      mockBrowser.tabs.get.mockResolvedValue(activeTab)
      mockBrowser.tabs.query.mockResolvedValue([activeTab])
      mockBrowser.tabGroups.query.mockResolvedValue([
        { id: 100, collapsed: false },
        { id: 101, collapsed: true } // Already collapsed
      ])

      await tabGroupService.collapseOtherGroups(1)

      // Should NOT call update on already collapsed group with collapsed: true
      expect(mockBrowser.tabGroups.update).not.toHaveBeenCalledWith(101, { collapsed: true })
    })

    it("should handle tab with no groupId", async () => {
      const activeTab = { id: 1, windowId: 1, active: true }
      mockBrowser.tabs.get.mockResolvedValue(activeTab)
      mockBrowser.tabs.query.mockResolvedValue([activeTab])
      mockBrowser.tabGroups.query.mockResolvedValue([{ id: 100, collapsed: false }])

      await tabGroupService.collapseOtherGroups(1)

      // Should collapse all groups since tab has no group
      expect(mockBrowser.tabGroups.update).toHaveBeenCalledWith(100, { collapsed: true })
    })
  })

  describe("collapsing with several windows", () => {
    const COLLAPSED = { collapsed: true }

    /** Window 1 shows group 100, window 2 group 200. 101 and 201 are out of view. */
    function twoWindows(collapsedIds: number[] = [], groupInFront = 100): void {
      const active = [
        { id: 1, windowId: 1, groupId: groupInFront, active: true },
        { id: 2, windowId: 2, groupId: 200, active: true }
      ]
      mockBrowser.tabs.get.mockResolvedValue(active[0])
      mockBrowser.tabs.query.mockImplementation(
        async (query: { windowId?: number; currentWindow?: boolean }) =>
          query.currentWindow || query.windowId === 1 ? [active[0]] : active
      )
      mockBrowser.tabGroups.query.mockImplementation(async (query: { windowId?: number }) =>
        [100, 101, 200, 201]
          .map(id => ({ id, windowId: id < 200 ? 1 : 2, collapsed: collapsedIds.includes(id) }))
          .filter(group => query.windowId === undefined || group.windowId === query.windowId)
      )
    }

    const updated = () => mockBrowser.tabGroups.update.mock.calls

    it("Collapse All leaves the group in view in every window", async () => {
      twoWindows()
      await tabGroupService.collapseAllGroups()
      expect(updated()).toEqual([
        [101, COLLAPSED],
        [201, COLLAPSED]
      ])
    })

    it("auto-collapse leaves the group in view in the other window", async () => {
      twoWindows([], -1)
      await tabGroupService.collapseOtherGroups(1)
      expect(updated()).toContainEqual([100, COLLAPSED])
      expect(updated()).toContainEqual([101, COLLAPSED])
      expect(updated()).not.toContainEqual([200, COLLAPSED])
    })

    it("the shortcut collapses only groups out of view", async () => {
      twoWindows()
      expect(await tabGroupService.toggleAllGroupsCollapse()).toEqual({ isCollapsed: true })
      expect(updated()).toEqual([
        [101, COLLAPSED],
        [201, COLLAPSED]
      ])
    })

    it("the shortcut expands once every group out of view is collapsed", async () => {
      twoWindows([101, 201])
      expect(await tabGroupService.getGroupsCollapseState()).toEqual({ isCollapsed: true })
      expect(await tabGroupService.toggleAllGroupsCollapse()).toEqual({ isCollapsed: false })
      expect(updated()).toContainEqual([101, { collapsed: false }])
      expect(updated()).toContainEqual([201, { collapsed: false }])
    })
  })

  describe("tab positioning next to opener", () => {
    beforeEach(() => {
      vi.clearAllMocks()
      tabGroupState.updateFromStorage({
        ...DEFAULT_STATE,
        autoGroupingEnabled: true,
        openTabNextToCurrent: true
      })
      mockBrowser.tabs.query.mockImplementation(oneTabPerGroup)
    })

    it("should position tab next to opener when opener is in the same group", async () => {
      mockBrowser.tabs.get.mockImplementation(async (tabId: number) => {
        if (tabId === 2) {
          return {
            id: 2,
            url: "https://youtube.com/watch?v=new",
            pinned: false,
            windowId: 1,
            groupId: -1,
            openerTabId: 1
          }
        }
        if (tabId === 1) {
          return {
            id: 1,
            url: "https://youtube.com/watch?v=old",
            pinned: false,
            windowId: 1,
            groupId: 100,
            index: 3
          }
        }
        return {}
      })

      mockBrowser.tabGroups.query.mockResolvedValue([{ id: 100, title: "Youtube", windowId: 1 }])
      mockBrowser.tabs.group.mockResolvedValue(100)
      mockBrowser.tabs.query.mockImplementation(oneTabPerGroup)

      await tabGroupService.handleTabUpdate(2)

      expect(mockBrowser.tabs.group).toHaveBeenCalledWith({
        tabIds: [2],
        groupId: 100
      })
      expect(mockBrowser.tabs.move).toHaveBeenCalledWith(2, { index: 4 })
    })

    it("should NOT reposition when tab has no openerTabId", async () => {
      mockBrowser.tabs.get.mockResolvedValue({
        id: 2,
        url: "https://youtube.com/watch?v=new",
        pinned: false,
        windowId: 1,
        groupId: -1
      })
      mockBrowser.tabGroups.query.mockResolvedValue([{ id: 100, title: "Youtube", windowId: 1 }])
      mockBrowser.tabs.group.mockResolvedValue(100)
      mockBrowser.tabs.query.mockImplementation(oneTabPerGroup)

      await tabGroupService.handleTabUpdate(2)

      expect(mockBrowser.tabs.group).toHaveBeenCalled()
      expect(mockBrowser.tabs.move).not.toHaveBeenCalled()
    })

    it("should NOT reposition when opener tab is in a different group", async () => {
      mockBrowser.tabs.get.mockImplementation(async (tabId: number) => {
        if (tabId === 2) {
          return {
            id: 2,
            url: "https://youtube.com/watch?v=new",
            pinned: false,
            windowId: 1,
            groupId: -1,
            openerTabId: 1
          }
        }
        if (tabId === 1) {
          return {
            id: 1,
            url: "https://google.com",
            pinned: false,
            windowId: 1,
            groupId: 200,
            index: 3
          }
        }
        return {}
      })
      mockBrowser.tabGroups.query.mockResolvedValue([{ id: 100, title: "Youtube", windowId: 1 }])
      mockBrowser.tabs.group.mockResolvedValue(100)
      mockBrowser.tabs.query.mockImplementation(oneTabPerGroup)

      await tabGroupService.handleTabUpdate(2)

      expect(mockBrowser.tabs.group).toHaveBeenCalled()
      expect(mockBrowser.tabs.move).not.toHaveBeenCalled()
    })

    it("should handle gracefully when opener tab has been closed", async () => {
      mockBrowser.tabs.get.mockImplementation(async (tabId: number) => {
        if (tabId === 2) {
          return {
            id: 2,
            url: "https://youtube.com/watch?v=new",
            pinned: false,
            windowId: 1,
            groupId: -1,
            openerTabId: 1
          }
        }
        throw new Error("No tab with id: 1")
      })
      mockBrowser.tabGroups.query.mockResolvedValue([{ id: 100, title: "Youtube", windowId: 1 }])
      mockBrowser.tabs.group.mockResolvedValue(100)
      mockBrowser.tabs.query.mockImplementation(oneTabPerGroup)

      const result = await tabGroupService.handleTabUpdate(2)

      expect(result).toBe(true)
      expect(mockBrowser.tabs.group).toHaveBeenCalled()
      expect(mockBrowser.tabs.move).not.toHaveBeenCalled()
    })

    it("should succeed even when tabs.move fails persistently", async () => {
      mockBrowser.tabs.get.mockImplementation(async (tabId: number) => {
        if (tabId === 2) {
          return {
            id: 2,
            url: "https://youtube.com/watch?v=new",
            pinned: false,
            windowId: 1,
            groupId: -1,
            openerTabId: 1
          }
        }
        if (tabId === 1) {
          return {
            id: 1,
            url: "https://youtube.com/watch?v=old",
            pinned: false,
            windowId: 1,
            groupId: 100,
            index: 3
          }
        }
        return {}
      })
      mockBrowser.tabGroups.query.mockResolvedValue([{ id: 100, title: "Youtube", windowId: 1 }])
      mockBrowser.tabs.group.mockResolvedValue(100)
      mockBrowser.tabs.query.mockImplementation(oneTabPerGroup)
      mockBrowser.tabs.move.mockRejectedValue(new Error("Tabs cannot be edited right now"))

      const result = await tabGroupService.handleTabUpdate(2)

      expect(result).toBe(true)
      expect(mockBrowser.tabs.group).toHaveBeenCalled()
    })

    it("should NOT reposition when opener tab has no index", async () => {
      mockBrowser.tabs.get.mockImplementation(async (tabId: number) => {
        if (tabId === 2) {
          return {
            id: 2,
            url: "https://youtube.com/watch?v=new",
            pinned: false,
            windowId: 1,
            groupId: -1,
            openerTabId: 1
          }
        }
        if (tabId === 1) {
          return {
            id: 1,
            url: "https://youtube.com/watch?v=old",
            pinned: false,
            windowId: 1,
            groupId: 100
            // index intentionally omitted
          }
        }
        return {}
      })
      mockBrowser.tabGroups.query.mockResolvedValue([{ id: 100, title: "Youtube", windowId: 1 }])
      mockBrowser.tabs.group.mockResolvedValue(100)
      mockBrowser.tabs.query.mockImplementation(oneTabPerGroup)

      await tabGroupService.handleTabUpdate(2)

      expect(mockBrowser.tabs.group).toHaveBeenCalled()
      expect(mockBrowser.tabs.move).not.toHaveBeenCalled()
    })

    it("should reposition when tab is already in correct group (Chrome auto-grouped)", async () => {
      tabGroupService.markAsNewTab(2)
      mockBrowser.tabs.get.mockImplementation(async (tabId: number) => {
        if (tabId === 2) {
          return {
            id: 2,
            url: "https://youtube.com/watch?v=new",
            pinned: false,
            windowId: 1,
            groupId: 100,
            openerTabId: 1
          }
        }
        if (tabId === 1) {
          return {
            id: 1,
            url: "https://youtube.com/watch?v=old",
            pinned: false,
            windowId: 1,
            groupId: 100,
            index: 3
          }
        }
        return {}
      })
      mockBrowser.tabGroups.query.mockResolvedValue([{ id: 100, title: "Youtube", windowId: 1 }])
      mockBrowser.tabGroups.get.mockResolvedValue({ id: 100, title: "Youtube", windowId: 1 })
      mockBrowser.tabs.query.mockResolvedValue([
        { id: 2, url: "https://youtube.com/watch?v=new", groupId: 100, windowId: 1 }
      ])

      await tabGroupService.handleTabUpdate(2)

      expect(mockBrowser.tabs.group).not.toHaveBeenCalled()
      expect(mockBrowser.tabs.move).toHaveBeenCalledWith(2, { index: 4 })
    })

    it("should NOT reposition when openTabNextToCurrent is disabled", async () => {
      tabGroupState.openTabNextToCurrent = false
      tabGroupService.markAsNewTab(2)
      mockBrowser.tabs.get.mockImplementation(async (tabId: number) => {
        if (tabId === 2) {
          return {
            id: 2,
            url: "https://youtube.com/watch?v=new",
            pinned: false,
            windowId: 1,
            groupId: -1,
            openerTabId: 1
          }
        }
        if (tabId === 1) {
          return {
            id: 1,
            url: "https://youtube.com/watch?v=old",
            pinned: false,
            windowId: 1,
            groupId: 100,
            index: 3
          }
        }
        return {}
      })
      mockBrowser.tabGroups.query.mockResolvedValue([{ id: 100, title: "Youtube", windowId: 1 }])
      mockBrowser.tabs.group.mockResolvedValue(100)
      mockBrowser.tabs.query.mockImplementation(oneTabPerGroup)

      await tabGroupService.handleTabUpdate(2)

      expect(mockBrowser.tabs.group).toHaveBeenCalled()
      expect(mockBrowser.tabs.move).not.toHaveBeenCalled()
    })

    it("should NOT reposition on manual move (tab not marked as new)", async () => {
      mockBrowser.tabs.get.mockImplementation(async (tabId: number) => {
        if (tabId === 2) {
          return {
            id: 2,
            url: "https://youtube.com/watch?v=new",
            pinned: false,
            windowId: 1,
            groupId: 100,
            openerTabId: 1
          }
        }
        if (tabId === 1) {
          return {
            id: 1,
            url: "https://youtube.com/watch?v=old",
            pinned: false,
            windowId: 1,
            groupId: 100,
            index: 3
          }
        }
        return {}
      })
      mockBrowser.tabGroups.query.mockResolvedValue([{ id: 100, title: "Youtube", windowId: 1 }])

      await tabGroupService.handleTabUpdate(2)

      expect(mockBrowser.tabs.group).not.toHaveBeenCalled()
      expect(mockBrowser.tabs.move).not.toHaveBeenCalled()
    })
  })

  describe("concurrent processing guard", () => {
    beforeEach(() => {
      vi.clearAllMocks()
      tabGroupState.updateFromStorage({ ...DEFAULT_STATE, autoGroupingEnabled: true })
    })

    it("should ignore a move of the tab while it is still being processed", async () => {
      // Simulate a slow tabs.group call that gives onMoved time to re-trigger
      let resolveGroup: (value: number) => void
      const slowGroup = new Promise<number>(resolve => {
        resolveGroup = resolve
      })

      mockBrowser.tabs.get.mockResolvedValue({
        id: 1,
        url: "https://example.com",
        pinned: false,
        windowId: 1,
        groupId: -1
      })
      mockBrowser.tabGroups.query.mockResolvedValue([])
      mockBrowser.tabs.query.mockResolvedValue([
        { id: 1, url: "https://example.com", pinned: false }
      ])
      mockBrowser.tabs.group.mockReturnValue(slowGroup)
      mockBrowser.tabGroups.update.mockResolvedValue({})

      // Start first call (will block on tabs.group)
      const firstCall = tabGroupService.handleTabUpdate(1)

      // Give microtasks a tick so the guard is set
      await Promise.resolve()

      // What onMoved calls — our own tabs.group() can trigger it
      const secondResult = await tabGroupService.moveTabToGroup(1)
      expect(secondResult).toBe(false)

      // Unblock first call
      resolveGroup!(100)
      const firstResult = await firstCall
      expect(firstResult).toBe(true)

      // tabs.group should only have been called once (from the first call)
      expect(mockBrowser.tabs.group).toHaveBeenCalledTimes(1)
    })

    describe("when the tab's address changes while it is being processed", () => {
      /**
       * Files a blank tab under System, and has the tab reach example.com, with
       * the update event that brings, before that is done. Returns the titles
       * of the groups the tab was put in.
       */
      async function titlesWhenAddressArrivesLate(onArrival = () => {}): Promise<string[]> {
        let tab = { id: 1, url: "about:blank", pinned: false, windowId: 1, groupId: -1 }
        let groups: { id: number; title: string }[] = []
        let lateUpdate: Promise<boolean> | undefined

        mockBrowser.tabs.get.mockImplementation(async () => tab)
        mockBrowser.tabs.query.mockImplementation(async (query: { groupId?: number }) =>
          query.groupId === undefined || query.groupId === tab.groupId ? [tab] : []
        )
        mockBrowser.tabs.group.mockImplementation(async () => {
          tab = { ...tab, groupId: tab.groupId === -1 ? 100 : tab.groupId + 1 }
          return tab.groupId
        })
        mockBrowser.tabGroups.query.mockImplementation(async () => groups)
        mockBrowser.tabGroups.get.mockImplementation(async (id: number) =>
          groups.find(group => group.id === id)
        )
        mockBrowser.tabGroups.update.mockImplementation(
          async (id: number, { title }: { title: string }) => {
            groups = [...groups, { id, title }]
            if (lateUpdate) return
            tab = { ...tab, url: "https://example.com" }
            lateUpdate = tabGroupService.handleTabUpdate(1)
            onArrival()
          }
        )

        await tabGroupService.handleTabUpdate(1)
        await lateUpdate

        return groups.map(group => group.title)
      }

      it("should file the tab under its new address afterwards", async () => {
        expect(await titlesWhenAddressArrivesLate()).toEqual(["System", "Example"])
      })

      it("should leave the tab alone if auto-grouping was turned off by then", async () => {
        const titles = await titlesWhenAddressArrivesLate(() => {
          tabGroupState.autoGroupingEnabled = false
        })

        expect(titles).toEqual(["System"])
      })
    })

    it("should allow processing after first call completes", async () => {
      mockBrowser.tabs.get.mockResolvedValue({
        id: 1,
        url: "https://example.com",
        pinned: false,
        windowId: 1,
        groupId: -1
      })
      mockBrowser.tabGroups.query.mockResolvedValue([])
      mockBrowser.tabs.query.mockResolvedValue([
        { id: 1, url: "https://example.com", pinned: false }
      ])
      mockBrowser.tabs.group.mockResolvedValue(100)
      mockBrowser.tabGroups.update.mockResolvedValue({})

      // First call completes
      await tabGroupService.handleTabUpdate(1)

      // Reset mocks to count second call
      mockBrowser.tabs.group.mockClear()
      mockBrowser.tabGroups.query.mockResolvedValue([{ id: 100, title: "Example", windowId: 1 }])

      // Second call should proceed (guard was released)
      const result = await tabGroupService.handleTabUpdate(1)
      expect(result).toBe(true)
    })

    it("should release guard even when processing throws", async () => {
      mockBrowser.tabs.get.mockRejectedValueOnce(new Error("Tab not found"))

      // First call fails
      const result1 = await tabGroupService.handleTabUpdate(1)
      expect(result1).toBe(false)

      // Second call should still proceed (guard was released in finally)
      mockBrowser.tabs.get.mockResolvedValue({
        id: 1,
        url: "https://example.com",
        pinned: false,
        windowId: 1,
        groupId: -1
      })
      mockBrowser.tabGroups.query.mockResolvedValue([])
      mockBrowser.tabs.query.mockResolvedValue([
        { id: 1, url: "https://example.com", pinned: false }
      ])
      mockBrowser.tabs.group.mockResolvedValue(100)
      mockBrowser.tabGroups.update.mockResolvedValue({})

      const result2 = await tabGroupService.handleTabUpdate(1)
      expect(result2).toBe(true)
    })
  })
})
