import { beforeEach, describe, expect, it, vi } from "vitest"
import { tabGroupState } from "../services/TabGroupState"
import { DEFAULT_STATE } from "../types/storage"
import { mockBrowser } from "./setup"

vi.mock("../utils/storage", () => ({
  getGroupColor: vi.fn().mockResolvedValue(null),
  updateGroupColor: vi.fn().mockResolvedValue(undefined),
  groupColorMapping: { getValue: vi.fn().mockResolvedValue({}) }
}))

import { tabGroupService } from "../services/TabGroupService"

/**
 * One rule can make several groups, each named after what its pattern captured.
 * With a minimum group size, a group's earlier tabs wait ungrouped and are
 * swept in when it forms.
 */
describe("Groups named by a rule's capture, with a minimum group size", () => {
  const NEW_GROUP_ID = 100

  const TICKET_A = { id: 1, url: "https://site.com/?ticket=aaa" }
  const TICKET_B = { id: 2, url: "https://site.com/?ticket=bbb" }
  const TICKET_A_AGAIN = { id: 3, url: "https://site.com/?ticket=aaa&x=2" }

  /** Runs grouping for the last of these ungrouped tabs; returns the new group's title and tabs */
  async function groupFormedByLast(tabs: { id: number; url: string }[]) {
    let allTabs = tabs.map(tab => ({ ...tab, pinned: false, windowId: 1, groupId: -1 }))
    let groups: { id: number; title: string }[] = []

    mockBrowser.tabs.get.mockImplementation(async (id: number) => allTabs.find(t => t.id === id))
    mockBrowser.tabs.query.mockImplementation(async (query: { groupId?: number }) =>
      allTabs.filter(tab => query.groupId === undefined || tab.groupId === query.groupId)
    )
    mockBrowser.tabs.group.mockImplementation(async ({ tabIds }: { tabIds: number[] }) => {
      allTabs = allTabs.map(t => (tabIds.includes(t.id) ? { ...t, groupId: NEW_GROUP_ID } : t))
      return NEW_GROUP_ID
    })
    mockBrowser.tabGroups.query.mockImplementation(async () => groups)
    mockBrowser.tabGroups.get.mockImplementation(async (id: number) =>
      groups.find(group => group.id === id)
    )
    mockBrowser.tabGroups.update.mockImplementation(
      async (id: number, { title }: { title: string }) => {
        groups = [...groups, { id, title }]
      }
    )

    await tabGroupService.handleTabUpdate(tabs[tabs.length - 1].id)

    return {
      titles: groups.map(group => group.title),
      tabIds: allTabs.filter(tab => tab.groupId === NEW_GROUP_ID).map(tab => tab.id)
    }
  }

  function setupRules(...patterns: string[]) {
    const rules = patterns.map((pattern, index) => ({
      id: `rule-${index}`,
      name: `Rule ${index}`,
      domains: [pattern],
      color: "blue" as const,
      enabled: true,
      priority: 1,
      createdAt: "2026-01-01T00:00:00.000Z"
    }))
    tabGroupState.updateFromStorage({
      ...DEFAULT_STATE,
      autoGroupingEnabled: true,
      minimumTabsForGroup: 2,
      customRules: Object.fromEntries(rules.map(rule => [rule.id, rule]))
    })
  }

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it.each([
    ["a {variable}", "site.com/?ticket={ticket}"],
    ["a regex capture", "/site\\.com.*ticket=([a-z]+)/"]
  ])("should only sweep in tabs with the same value, for %s", async (_, pattern) => {
    setupRules(pattern)

    const group = await groupFormedByLast([TICKET_A, TICKET_B, TICKET_A_AGAIN])

    expect(group).toEqual({ titles: ["aaa"], tabIds: [1, 3] })
  })

  it("should sweep in a tab that another rule files under the same name", async () => {
    setupRules("site.com/?ticket={ticket}", "other.com/{ticket}")

    const group = await groupFormedByLast([
      { id: 1, url: "https://other.com/aaa" },
      TICKET_B,
      TICKET_A_AGAIN
    ])

    expect(group).toEqual({ titles: ["aaa"], tabIds: [1, 3] })
  })

  it("should still sweep in every tab of a rule without a capture", async () => {
    setupRules("site.com")

    const group = await groupFormedByLast([TICKET_A, TICKET_B])

    expect(group).toEqual({ titles: ["Rule 0"], tabIds: [1, 2] })
  })
})
