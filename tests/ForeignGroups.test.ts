import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { tabGroupState } from "../services/TabGroupState"
import type { CustomRule } from "../types"
import { DEFAULT_STATE } from "../types/storage"
import { mockBrowser } from "./setup"

const mocks = vi.hoisted(() => ({
  getGroupColor: vi.fn()
}))

vi.mock("../utils/storage", () => ({
  saveAllStorage: vi.fn().mockResolvedValue(undefined),
  getGroupColor: mocks.getGroupColor,
  updateGroupColor: vi.fn().mockResolvedValue(undefined),
  groupColorMapping: {
    getValue: vi.fn().mockResolvedValue({})
  }
}))

import { tabGroupService } from "../services/TabGroupService"

/**
 * Tests for groups this extension did not create (#96).
 *
 * Other extensions build and manage their own tab groups, usually with titles
 * that change per session, so the protected-titles list cannot cover them.
 * Anything the minimum-tabs threshold would take apart, and any group a tab is
 * moved out of, therefore has to be a group we would have built ourselves.
 */
describe("Groups created by others", () => {
  const FOREIGN_GROUP_ID = 7
  const OWN_GROUP_ID = 8

  beforeEach(() => {
    vi.clearAllMocks()
    tabGroupState.updateFromStorage(DEFAULT_STATE)
    tabGroupState.autoGroupingEnabled = true
    tabGroupState.minimumTabsForGroup = 5
    mocks.getGroupColor.mockResolvedValue(null)
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  describe("checkGroupThreshold", () => {
    function groupWithTabs(group: { id: number; title?: string }, urls: string[]): void {
      mockBrowser.tabGroups.query.mockResolvedValue([group])
      mockBrowser.tabs.query.mockResolvedValue(
        urls.map((url, index) => ({ id: 100 + index, groupId: group.id, pinned: false, url }))
      )
    }

    it("should leave a session-titled group from another extension alone", async () => {
      groupWithTabs({ id: FOREIGN_GROUP_ID, title: "Tab grouping threshold extension" }, [
        "https://claude.ai/chat/1"
      ])

      const result = await tabGroupService.checkGroupThreshold(FOREIGN_GROUP_ID)

      expect(result).toBe(false)
      expect(mockBrowser.tabs.ungroup).not.toHaveBeenCalled()
    })

    it("should leave an untitled group alone", async () => {
      groupWithTabs({ id: FOREIGN_GROUP_ID, title: "" }, ["https://example.com"])

      const result = await tabGroupService.checkGroupThreshold(FOREIGN_GROUP_ID)

      expect(result).toBe(false)
      expect(mockBrowser.tabs.ungroup).not.toHaveBeenCalled()
    })

    it("should still disband our own domain group", async () => {
      groupWithTabs({ id: OWN_GROUP_ID, title: "Example" }, ["https://example.com"])

      const result = await tabGroupService.checkGroupThreshold(OWN_GROUP_ID)

      expect(result).toBe(true)
      expect(mockBrowser.tabs.ungroup).toHaveBeenCalledWith([100])
    })

    it("should recognise a title we created even after its tabs navigated away", async () => {
      mocks.getGroupColor.mockResolvedValue("blue")
      groupWithTabs({ id: OWN_GROUP_ID, title: "Github" }, ["https://example.com"])

      const result = await tabGroupService.checkGroupThreshold(OWN_GROUP_ID)

      expect(result).toBe(true)
      expect(mockBrowser.tabs.ungroup).toHaveBeenCalledWith([100])
    })

    it("should recognise the System group", async () => {
      groupWithTabs({ id: OWN_GROUP_ID, title: "System" }, ["chrome://settings"])

      const result = await tabGroupService.checkGroupThreshold(OWN_GROUP_ID)

      expect(result).toBe(true)
    })

    it("should recognise an enabled rule's group name", async () => {
      const rule: CustomRule = {
        id: "rule-1",
        name: "Work",
        domains: ["intranet.local"],
        color: "blue",
        enabled: true,
        priority: 1,
        createdAt: new Date(0).toISOString()
      }
      tabGroupState.updateFromStorage({ ...DEFAULT_STATE, customRules: { "rule-1": rule } })
      tabGroupState.minimumTabsForGroup = 5
      groupWithTabs({ id: OWN_GROUP_ID, title: "Work" }, ["https://example.com"])

      const result = await tabGroupService.checkGroupThreshold(OWN_GROUP_ID)

      expect(result).toBe(true)
    })

    it("should ignore a sort-index prefix on our own group", async () => {
      groupWithTabs({ id: OWN_GROUP_ID, title: "2. Example" }, ["https://example.com"])

      const result = await tabGroupService.checkGroupThreshold(OWN_GROUP_ID)

      expect(result).toBe(true)
    })

    it("should leave a protected group alone even when we could have built it", async () => {
      tabGroupState.updateFromStorage({
        ...DEFAULT_STATE,
        protectedGroupTitles: ["Example"]
      })
      tabGroupState.minimumTabsForGroup = 5
      groupWithTabs({ id: OWN_GROUP_ID, title: "Example" }, ["https://example.com"])

      const result = await tabGroupService.checkGroupThreshold(OWN_GROUP_ID)

      expect(result).toBe(false)
      expect(mockBrowser.tabs.ungroup).not.toHaveBeenCalled()
    })
  })

  describe("handleTabUpdate below the threshold", () => {
    function navigatingTabIn(groupId: number, groupTitle: string): void {
      const tab = {
        id: 1,
        url: "https://lonely.com",
        pinned: false,
        windowId: 1,
        groupId
      }
      mockBrowser.tabGroups.query.mockResolvedValue([])
      mockBrowser.tabGroups.get.mockResolvedValue({ id: groupId, title: groupTitle })
      mockBrowser.tabs.get.mockResolvedValue(tab)
      mockBrowser.tabs.query.mockResolvedValue([tab])
    }

    it("should not pull the tab out of another extension's group", async () => {
      navigatingTabIn(FOREIGN_GROUP_ID, "Tab grouping threshold extension")

      const result = await tabGroupService.handleTabUpdate(1)

      expect(result).toBe(false)
      expect(mockBrowser.tabs.ungroup).not.toHaveBeenCalled()
    })

    it("should still pull the tab out of one of our groups", async () => {
      navigatingTabIn(OWN_GROUP_ID, "Lonely")

      const result = await tabGroupService.handleTabUpdate(1)

      expect(result).toBe(false)
      expect(mockBrowser.tabs.ungroup).toHaveBeenCalledWith([1])
    })
  })

  describe("grouping a tab that already sits in a group", () => {
    const GITHUB_GROUP_ID = 9

    beforeEach(() => {
      tabGroupState.leaveOtherGroupsAlone = true
    })

    /**
     * A tab sitting in `current` navigates to `url`. The window also holds our
     * "Github" group, so a github.com tab has an existing group to move into.
     */
    function tabNavigatingTo(url: string, current: { id: number; title: string } | null): void {
      const tab = {
        id: 1,
        url,
        pinned: false,
        active: true,
        windowId: 1,
        groupId: current?.id ?? -1
      }
      const githubGroup = { id: GITHUB_GROUP_ID, title: "Github", windowId: 1, color: "blue" }
      const groups = current ? [githubGroup, { ...current, windowId: 1 }] : [githubGroup]

      mockBrowser.tabs.get.mockResolvedValue(tab)
      mockBrowser.tabGroups.query.mockResolvedValue(groups)
      mockBrowser.tabGroups.get.mockImplementation(async (id: number) => {
        const group = groups.find(g => g.id === id)
        if (!group) throw new Error(`No group with id: ${id}`)
        return group
      })
      mockBrowser.tabs.query.mockImplementation(async (query: { groupId?: number }) =>
        query.groupId === undefined || query.groupId === tab.groupId ? [tab] : []
      )
      mockBrowser.tabs.group.mockResolvedValue(GITHUB_GROUP_ID)
    }

    it("should not move a tab out of another extension's session group", async () => {
      tabNavigatingTo("https://github.com/org/repo", {
        id: FOREIGN_GROUP_ID,
        title: "Research session"
      })

      const result = await tabGroupService.handleTabUpdate(1)

      expect(result).toBe(false)
      expect(mockBrowser.tabs.group).not.toHaveBeenCalled()
      expect(mockBrowser.tabs.ungroup).not.toHaveBeenCalled()
    })

    it("should not move it out even when grouping is forced", async () => {
      tabNavigatingTo("https://github.com/org/repo", {
        id: FOREIGN_GROUP_ID,
        title: "Research session"
      })

      const result = await tabGroupService.handleTabUpdate(1, true)

      expect(result).toBe(false)
      expect(mockBrowser.tabs.group).not.toHaveBeenCalled()
    })

    it("should not build a new group out of a tab in a group the user made", async () => {
      tabGroupState.minimumTabsForGroup = 1
      tabNavigatingTo("https://shop.example/item", { id: FOREIGN_GROUP_ID, title: "Shopping" })

      const result = await tabGroupService.handleTabUpdate(1)

      expect(result).toBe(false)
      expect(mockBrowser.tabs.group).not.toHaveBeenCalled()
      expect(mockBrowser.tabs.ungroup).not.toHaveBeenCalled()
    })

    it("should still move a tab from one of our groups into its domain group", async () => {
      mocks.getGroupColor.mockImplementation(async (title: string) =>
        title === "Example" ? "red" : null
      )
      tabNavigatingTo("https://github.com/org/repo", { id: OWN_GROUP_ID, title: "Example" })

      const result = await tabGroupService.handleTabUpdate(1)

      expect(result).toBe(true)
      expect(mockBrowser.tabs.group).toHaveBeenCalledWith({
        tabIds: [1],
        groupId: GITHUB_GROUP_ID
      })
    })

    it("should leave a blank tab in another extension's group out of Group Tabs", async () => {
      tabGroupState.groupNewTabs = true
      tabGroupState.systemGroupEnabled = true
      tabGroupState.minimumTabsForGroup = 1
      tabNavigatingTo("", { id: FOREIGN_GROUP_ID, title: "Research session" })

      await tabGroupService.groupAllTabs()

      expect(mockBrowser.tabs.group).not.toHaveBeenCalled()
    })

    it("should keep regrouping hand-made groups while the setting is off", async () => {
      tabGroupState.leaveOtherGroupsAlone = false
      tabNavigatingTo("https://github.com/org/repo", { id: FOREIGN_GROUP_ID, title: "Shopping" })

      const result = await tabGroupService.handleTabUpdate(1)

      expect(result).toBe(true)
      expect(mockBrowser.tabs.group).toHaveBeenCalledWith({
        tabIds: [1],
        groupId: GITHUB_GROUP_ID
      })
      expect(mockBrowser.tabGroups.get).not.toHaveBeenCalled()
    })

    it("should still file an ungrouped tab into its domain group", async () => {
      tabNavigatingTo("https://github.com/org/repo", null)

      const result = await tabGroupService.handleTabUpdate(1)

      expect(result).toBe(true)
      expect(mockBrowser.tabs.group).toHaveBeenCalledWith({
        tabIds: [1],
        groupId: GITHUB_GROUP_ID
      })
    })
  })
})
