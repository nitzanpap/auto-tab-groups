import { beforeEach, describe, expect, it, vi } from "vitest"
import { tabGroupState } from "../services/TabGroupState"
import type { CustomRule } from "../types"
import { DEFAULT_STATE, type StorageSchema } from "../types/storage"
import { mockBrowser } from "./setup"

vi.mock("../utils/storage", () => ({
  getGroupColor: vi.fn().mockResolvedValue(null),
  updateGroupColor: vi.fn().mockResolvedValue(undefined),
  groupColorMapping: { getValue: vi.fn().mockResolvedValue({}) }
}))

import { rulesService } from "../services/RulesService"
import { tabGroupService } from "../services/TabGroupService"

function rule(name: string, pattern: string, overrides: Partial<CustomRule> = {}): CustomRule {
  return {
    id: name,
    name,
    domains: [pattern],
    color: "blue",
    enabled: true,
    priority: 1,
    createdAt: "2026-01-01T00:00:00.000Z",
    ...overrides
  }
}

function setup(minimumTabsForGroup: number, rules: CustomRule[] = [], state = {}) {
  tabGroupState.updateFromStorage({
    ...DEFAULT_STATE,
    autoGroupingEnabled: true,
    minimumTabsForGroup,
    customRules: Object.fromEntries(rules.map(r => [r.id, r])),
    ...state
  } as StorageSchema)
}

type GivenTab = [url: string, group?: string, properties?: Partial<Browser.tabs.Tab>]

/**
 * Runs grouping, for the last of these tabs unless told otherwise. Returns the
 * ids of the tabs in each group afterwards; they are numbered from 1.
 */
async function groupsAfter(
  given: GivenTab[],
  run: () => Promise<unknown> = () => tabGroupService.handleTabUpdate(given.length)
): Promise<Record<string, number[]>> {
  const titles = [...new Set(given.flatMap(([, title]) => title ?? []))]
  let groups = titles.map((title, index) => ({ id: 100 + index, title, windowId: 1 }))
  let tabs = given.map(([url, title, properties], index) => ({
    id: index + 1,
    url,
    pinned: false,
    windowId: 1,
    groupId: title ? 100 + titles.indexOf(title) : -1,
    ...properties
  }))

  mockBrowser.tabs.get.mockImplementation(async (id: number) => tabs.find(t => t.id === id))
  mockBrowser.tabs.query.mockImplementation(async (query: { groupId?: number }) =>
    tabs.filter(tab => query.groupId === undefined || tab.groupId === query.groupId)
  )
  mockBrowser.tabs.group.mockImplementation(
    async ({ tabIds, groupId }: { tabIds: number[]; groupId?: number }) => {
      const target = groupId ?? 100 + groups.length
      if (groupId === undefined) groups = [...groups, { id: target, title: "", windowId: 1 }]
      tabs = tabs.map(tab => (tabIds.includes(tab.id) ? { ...tab, groupId: target } : tab))
      return target
    }
  )
  mockBrowser.tabs.ungroup.mockImplementation(async (tabIds: number[]) => {
    tabs = tabs.map(tab => (tabIds.includes(tab.id) ? { ...tab, groupId: -1 } : tab))
  })
  mockBrowser.tabGroups.query.mockImplementation(async () => groups)
  mockBrowser.tabGroups.get.mockImplementation(async (id: number) => groups.find(g => g.id === id))
  mockBrowser.tabGroups.update.mockImplementation(
    async (id: number, { title }: { title?: string }) => {
      groups = groups.map(group => (group.id === id && title ? { ...group, title } : group))
    }
  )

  await run()

  return Object.fromEntries(
    groups.map(group => [
      group.title,
      tabs.filter(tab => tab.groupId === group.id).map(tab => tab.id)
    ])
  )
}

/**
 * A group smaller than its minimum is taken apart as soon as any tab closes,
 * and would be made again when its tab changes. So the tabs that count toward
 * the minimum have to be the ones the group really gets.
 */
describe("Tabs that count toward a new group's minimum size", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("should form a group from ungrouped tabs", async () => {
    setup(3)

    expect(
      await groupsAfter([["https://site.com/1"], ["https://site.com/2"], ["https://site.com/"]])
    ).toEqual({ Site: [1, 2, 3] })
  })

  it("should not count tabs in a group the user made", async () => {
    setup(3)

    expect(
      await groupsAfter([
        ["https://site.com/1", "My trip"],
        ["https://site.com/2", "My trip"],
        ["https://site.com/"]
      ])
    ).toEqual({ "My trip": [1, 2] })
  })

  it("should count tabs waiting in the catch-all group", async () => {
    setup(2, [rule("Other", "*")])

    expect(await groupsAfter([["https://site.com/1", "Other"], ["https://site.com/"]])).toEqual({
      Other: [],
      Site: [1, 2]
    })
  })

  it("should not count tabs in a catch-all group that is protected", async () => {
    setup(2, [rule("Other", "*")], { protectedGroupTitles: ["Other"] })

    expect(await groupsAfter([["https://site.com/1", "Other"], ["https://site.com/"]])).toEqual({
      Other: [1, 2]
    })
  })

  it("should not count or take blacklisted tabs", async () => {
    setup(2, [rule("Never", "site.com/private/**", { isBlacklist: true })])

    expect(await groupsAfter([["https://site.com/private/a"], ["https://site.com/"]])).toEqual({})
    expect(
      await groupsAfter([
        ["https://site.com/private/a"],
        ["https://site.com/1"],
        ["https://site.com/"]
      ])
    ).toEqual({ Site: [2, 3] })
  })

  it("should not count a site's tabs that a rule puts in another group", async () => {
    setup(2, [rule("Docs", "site.com/docs/**")])

    expect(await groupsAfter([["https://site.com/docs/a", "Docs"], ["https://site.com/"]])).toEqual(
      { Docs: [1] }
    )
  })

  it("should not take a site's tab that waits for a rule's group", async () => {
    setup(2, [rule("Docs", "site.com/docs/**", { minimumTabs: 5 })])

    expect(
      await groupsAfter([
        ["https://site.com/docs/a"],
        ["https://site.com/1"],
        ["https://site.com/"]
      ])
    ).toEqual({ Site: [2, 3] })
  })

  it("should count the tab itself when it comes from another of our groups", async () => {
    setup(2, [rule("Work", "work.com")])

    expect(await groupsAfter([["https://site.com/1"], ["https://site.com/", "Work"]])).toEqual({
      Work: [],
      Site: [1, 2]
    })
  })

  it.each([
    "domain",
    "subdomain",
    "rules-only"
  ])("should group browser pages under System, in %s mode", async groupByMode => {
    setup(2, [], { groupByMode })

    expect(await groupsAfter([["chrome://settings/"], ["about:config"]])).toEqual({
      System: [1, 2]
    })
  })

  it("should only match tabs of the same site against the rules", async () => {
    setup(2, [rule("Docs", "site.com/docs/**")])
    const others = Array.from({ length: 100 }, (_, i): GivenTab => [`https://other${i}.com/`])
    const lookups = vi.spyOn(rulesService, "findMatchingRule")

    await groupsAfter([...others, ["https://site.com/1"], ["https://site.com/"]])

    expect(lookups.mock.calls.length).toBeLessThan(10)
  })
})

describe("Filling a catch-all group that has its own minimum size", () => {
  const OTHER = rule("Other", "*", { minimumTabs: 2 })

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it.each([
    ["rules-only", 1],
    ["domain", 5]
  ])("should take the tabs that were counted, in %s mode", async (groupByMode, minimum) => {
    setup(minimum, [OTHER], { groupByMode })

    expect(await groupsAfter([["https://one.com/"], ["https://two.com/"]])).toEqual({
      Other: [1, 2]
    })
  })

  it("should leave ungrouped tabs alone when it needs only one", async () => {
    setup(5, [rule("Other", "*")])

    expect(await groupsAfter([["https://one.com/"], ["https://two.com/"]])).toEqual({ Other: [2] })
  })

  it("should not take a tab that waits for a rule's group", async () => {
    setup(5, [OTHER, rule("Docs", "docs.com", { minimumTabs: 5 })])

    expect(
      await groupsAfter([["https://docs.com/"], ["https://one.com/"], ["https://two.com/"]])
    ).toEqual({ Other: [2, 3] })
  })

  it("should not take a tab whose site has a group", async () => {
    setup(2, [OTHER])

    expect(
      await groupsAfter([
        ["https://site.com/1", "2. Site"],
        ["https://site.com/2"],
        ["https://one.com/"],
        ["https://two.com/"]
      ])
    ).toEqual({ "2. Site": [1], Other: [3, 4] })
  })

  it("should take a tab whose site has a group in rules-only mode, which ignores sites", async () => {
    setup(1, [OTHER], { groupByMode: "rules-only" })

    expect(
      await groupsAfter([["https://a.com/", "One"], ["https://one.com/"], ["https://two.com/"]])
    ).toEqual({ One: [1], Other: [2, 3] })
  })

  describe("with tabs that wait until they are first viewed", () => {
    const UNVIEWED = { active: false, openerTabId: 9 }

    beforeEach(() => {
      setup(5, [OTHER], { deferGroupingUntilSeen: true })
      tabGroupService.markAsNewTab(1)
      tabGroupService.markAsNewTab(2)
    })

    it("should neither count nor take them", async () => {
      expect(
        await groupsAfter([["https://one.com/", undefined, UNVIEWED], ["https://three.com/"]])
      ).toEqual({})
    })

    it("should file them all when asked to group every tab", async () => {
      expect(
        await groupsAfter(
          [
            ["https://one.com/", undefined, UNVIEWED],
            ["https://two.com/", undefined, UNVIEWED]
          ],
          () => tabGroupService.groupAllTabsManually()
        )
      ).toEqual({ Other: [1, 2] })
    })
  })
})

/** Tabs without an address yet: they are about to load the one that decides their group */
describe("Blank tabs", () => {
  const groupAll = () => tabGroupService.groupAllTabsManually()

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("should neither count toward the System group nor be taken by it", async () => {
    setup(2)

    expect(await groupsAfter([[""], ["chrome://settings/"]])).toEqual({})
    expect(await groupsAfter([[""], ["chrome://extensions/"], ["chrome://settings/"]])).toEqual({
      System: [2, 3]
    })
  })

  it("should be filed under System when grouping all tabs", async () => {
    setup(1)

    expect(await groupsAfter([[""]], groupAll)).toEqual({ System: [1] })
  })

  it.each([
    ["is pinned", undefined, { pinned: true }],
    ["is in a group the user made", "My trip", {}],
    ["is in a protected group", "Work", {}]
  ])("should stay where it is when it %s", async (_, group, properties) => {
    setup(1, [rule("Work", "work.com")], { protectedGroupTitles: ["Work"] })

    for (const run of [groupAll, () => tabGroupService.groupAllTabs()]) {
      const groups = await groupsAfter([["", group, properties], ["https://site.com/"]], run)

      expect(groups).toEqual({ ...(group && { [group]: [1] }), Site: [2] })
    }
  })
})

describe("Tabs that are handled at the same time", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  const handleAll = (count: number) => () =>
    Promise.all(Array.from({ length: count }, (_, i) => tabGroupService.handleTabUpdate(i + 1)))

  it("should share one group when they belong together", async () => {
    setup(1)

    expect(
      await groupsAfter(
        [["https://site.com/1"], ["https://other.com/"], ["https://site.com/2"]],
        handleAll(3)
      )
    ).toEqual({ Site: [1, 3], Other: [2] })
  })

  it("should share one System group when some are still blank", async () => {
    setup(1)

    expect(
      await groupsAfter([[""], ["chrome://settings/"]], () =>
        Promise.all([tabGroupService.groupAllTabs(), tabGroupService.handleTabUpdate(2)])
      )
    ).toEqual({ System: [1, 2] })
  })

  it("should share one catch-all group with tabs of a group that got too small", async () => {
    setup(2, [rule("Rest", "*", { minimumTabs: 1 })])

    expect(
      await groupsAfter([["https://site.com/", "Site"], ["https://other.com/"]], () =>
        Promise.all([tabGroupService.checkGroupThreshold(100), tabGroupService.handleTabUpdate(2)])
      )
    ).toEqual({ Site: [], Rest: [1, 2] })
  })

  it("should still be grouped after another one fails", async () => {
    setup(1)

    expect(
      await groupsAfter([[""], ["https://other.com/"]], async () => {
        mockBrowser.tabs.group.mockRejectedValueOnce(new Error("No tab with id: 1."))
        await tabGroupService.groupAllTabs()
        await tabGroupService.handleTabUpdate(2)
      })
    ).toEqual({ Other: [2] })
  })

  it("should be left alone when grouping is turned off before their turn", async () => {
    setup(1)

    expect(
      await groupsAfter([["https://site.com/"], ["https://other.com/"]], async () => {
        const handled = handleAll(2)()
        tabGroupState.autoGroupingEnabled = false
        await handled
      })
    ).toEqual({})
  })
})
