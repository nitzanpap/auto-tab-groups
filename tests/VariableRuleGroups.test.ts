import { beforeEach, describe, expect, it, vi } from "vitest"
import { tabGroupState } from "../services/TabGroupState"
import type { CustomRule } from "../types"
import { DEFAULT_STATE } from "../types/storage"
import { mockBrowser } from "./setup"

vi.mock("../utils/storage", () => ({
  getGroupColor: vi.fn().mockResolvedValue(null),
  updateGroupColor: vi.fn().mockResolvedValue(undefined),
  groupColorMapping: { getValue: vi.fn().mockResolvedValue({}) }
}))

import { rulesService } from "../services/RulesService"
import { tabGroupService } from "../services/TabGroupService"
import { getGroupColor } from "../utils/storage"

/** Sets up one rule per pattern, with a global minimum group size of 2 */
function setupRules(patterns: string[], overrides: Partial<CustomRule> = {}, globalMinimum = 2) {
  const rules = patterns.map((pattern, index) => ({
    id: `rule-${index}`,
    name: `Rule ${index}`,
    domains: [pattern],
    color: "blue" as const,
    enabled: true,
    priority: 1,
    createdAt: "2026-01-01T00:00:00.000Z",
    ...overrides
  }))
  tabGroupState.updateFromStorage({
    ...DEFAULT_STATE,
    autoGroupingEnabled: true,
    minimumTabsForGroup: globalMinimum,
    customRules: Object.fromEntries(rules.map(rule => [rule.id, rule]))
  })
}

const CAPTURING_PATTERNS = [
  ["a {variable}", "site.com/?ticket={ticket}"],
  ["a regex capture", "/site\\.com.*ticket=([a-z]+)/"]
]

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

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it.each(
    CAPTURING_PATTERNS
  )("should only sweep in tabs with the same value, for %s", async (_, pattern) => {
    setupRules([pattern])

    const group = await groupFormedByLast([TICKET_A, TICKET_B, TICKET_A_AGAIN])

    expect(group).toEqual({ titles: ["aaa"], tabIds: [1, 3] })
  })

  it("should sweep in a tab that another rule files under the same name", async () => {
    setupRules(["site.com/?ticket={ticket}", "other.com/{ticket}"])

    const group = await groupFormedByLast([
      { id: 1, url: "https://other.com/aaa" },
      TICKET_B,
      TICKET_A_AGAIN
    ])

    expect(group).toEqual({ titles: ["aaa"], tabIds: [1, 3] })
  })

  it("should still sweep in every tab of a rule without a capture", async () => {
    setupRules(["site.com"])

    const group = await groupFormedByLast([TICKET_A, TICKET_B])

    expect(group).toEqual({ titles: ["Rule 0"], tabIds: [1, 2] })
  })
})

describe("The minimum size of a group named by a rule's capture", () => {
  const GROUP_ID = 5

  /** Whether a group with this title and these tabs is taken apart for being too small */
  async function isDisbanded(title: string, urls: string[]) {
    const group = { id: GROUP_ID, title }
    const tabs = urls.map((url, index) => ({
      id: index + 1,
      url,
      pinned: false,
      windowId: 1,
      groupId: GROUP_ID
    }))
    mockBrowser.tabGroups.query.mockResolvedValue([group])
    mockBrowser.tabGroups.get.mockResolvedValue(group)
    mockBrowser.tabs.query.mockResolvedValue(tabs)

    const disbanded = await tabGroupService.checkGroupThreshold(GROUP_ID)

    expect(mockBrowser.tabs.ungroup).toHaveBeenCalledTimes(disbanded ? 1 : 0)
    return disbanded
  }

  const TICKET = "https://site.com/?ticket=aaa"

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getGroupColor).mockResolvedValue(null)
  })

  it.each(
    CAPTURING_PATTERNS
  )("should follow a rule that allows less, for %s", async (_, pattern) => {
    setupRules([pattern], { minimumTabs: 1 })

    expect(await isDisbanded("aaa", [TICKET])).toBe(false)
  })

  it.each(
    CAPTURING_PATTERNS
  )("should follow a rule that asks for more, for %s", async (_, pattern) => {
    setupRules([pattern], { minimumTabs: 3 }, 1)

    expect(await isDisbanded("aaa", [TICKET, TICKET])).toBe(true)
  })

  it("should follow the rule when the group is numbered", async () => {
    setupRules(["site.com/?ticket={ticket}"], { minimumTabs: 1 })

    expect(await isDisbanded("2. aaa", [TICKET])).toBe(false)
  })

  it("should follow the rule when the group's first tab came from elsewhere", async () => {
    setupRules(["site.com/?ticket={ticket}"], { minimumTabs: 3 }, 1)

    expect(await isDisbanded("aaa", ["https://site.com/?ticket=bbb", TICKET])).toBe(true)
  })

  it("should follow a catch-all rule that names a group by a capture", async () => {
    setupRules(["*"], { domains: ["site.com/?ticket={ticket}", "*"] })
    // The color saved with the group is what shows that we made it
    vi.mocked(getGroupColor).mockResolvedValue("blue")

    expect(await isDisbanded("aaa", [TICKET])).toBe(false)
  })

  it("should use the global minimum when the rule has none", async () => {
    setupRules(["site.com/?ticket={ticket}"])

    expect(await isDisbanded("aaa", [TICKET])).toBe(true)
  })

  // Any of its tabs could form the group again, so taking it apart by a stricter
  // minimum than theirs would repeat forever
  it.each([
    ["first", [TICKET, "https://other.com/aaa"]],
    ["last", ["https://other.com/aaa", TICKET]]
  ])("should follow the lowest minimum of the rules that share it, with that one %s", async (_, urls) => {
    setupRules(["site.com/?ticket={ticket}", "other.com/{ticket}"], { minimumTabs: 3 })
    const [lenient, strict] = Object.values(tabGroupState.getCustomRulesObject())
    tabGroupState.customRules = new Map([
      [lenient.id, { ...lenient, minimumTabs: 1 }],
      [strict.id, strict]
    ])

    expect(await isDisbanded("aaa", urls)).toBe(false)
  })

  it.each([
    ["first", ["https://microsoft.com/", "https://github.com/Microsoft/x"]],
    ["last", ["https://github.com/Microsoft/x", "https://microsoft.com/"]]
  ])("should follow the global minimum when a site shares the group, with its tab %s", async (_, urls) => {
    setupRules(["/github\\.com\\/([^\\/]+)/"], { minimumTabs: 3 }, 1)

    expect(await isDisbanded("Microsoft", urls)).toBe(false)
  })

  it("should not match tabs against the rules when the group is big enough for any of them", async () => {
    setupRules(["site.com/?ticket={ticket}"], { minimumTabs: 3 }, 1)
    const findMatchingRule = vi.spyOn(rulesService, "findMatchingRule")

    expect(await isDisbanded("aaa", [TICKET, TICKET, TICKET])).toBe(false)
    expect(findMatchingRule).not.toHaveBeenCalled()

    findMatchingRule.mockRestore()
  })

  it("should not apply the rule to a site's group that holds one of its tabs", async () => {
    setupRules(["site.com/?ticket={ticket}"], { minimumTabs: 1 })

    expect(await isDisbanded("Example", ["https://example.com/", TICKET])).toBe(false)
    expect(await isDisbanded("Example", ["https://example.com/"])).toBe(true)
  })
})
