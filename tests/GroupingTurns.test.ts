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

import { tabGroupService } from "../services/TabGroupService"
import { tabSortService } from "../services/TabSortService"

/**
 * Tabs are filed one at a time, so a tab can wait while others are filed. These
 * tests change something during that wait, in a browser that takes time to answer.
 */
interface FakeTab {
  id: number
  url: string
  pinned: boolean
  windowId: number
  groupId: number
  active?: boolean
  openerTabId?: number
}

let tabs: FakeTab[] = []
let groups: { id: number; title: string; windowId: number }[] = []
/** Holds up everything about the tab that is first in line */
let releaseFirst: () => void = () => {}

const FIRST = 9
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
const change = (id: number, properties: Partial<FakeTab>) => {
  tabs = tabs.map(tab => (tab.id === id ? { ...tab, ...properties } : tab))
}

function open(given: [url: string, group?: string, properties?: Partial<FakeTab>][]) {
  const titles = [...new Set(given.flatMap(([, title]) => title ?? []))]
  groups = titles.map((title, index) => ({ id: 100 + index, title, windowId: 1 }))
  tabs = given.map(([url, title, properties], index) => ({
    id: index + 1,
    url,
    pinned: false,
    windowId: 1,
    groupId: title ? 100 + titles.indexOf(title) : -1,
    ...properties
  }))
}

/** Puts a slow tab first in line, so whatever is asked next has to wait */
function openSlowTab() {
  tabs = [...tabs, { id: FIRST, url: "https://slow.com/", pinned: false, windowId: 1, groupId: -1 }]
  const released = new Promise<void>(resolve => {
    releaseFirst = resolve
  })
  mockBrowser.tabs.get.mockImplementationOnce(async () => {
    await released
    return tabs.find(tab => tab.id === FIRST)
  })
  return tabGroupService.handleTabUpdate(FIRST)
}

/** The group each tab is in, leaving out the slow one */
function groupOfTabs(): Record<number, string | null> {
  return Object.fromEntries(
    tabs
      .filter(tab => tab.id !== FIRST)
      .map(tab => [tab.id, groups.find(group => group.id === tab.groupId)?.title ?? null])
  )
}

function rule(name: string, pattern: string, minimumTabs: number): CustomRule {
  return {
    id: name,
    name,
    domains: [pattern],
    color: "blue",
    enabled: true,
    priority: 1,
    minimumTabs,
    createdAt: "2026-01-01T00:00:00.000Z"
  }
}

function setup(state: Partial<StorageSchema> = {}, rules: CustomRule[] = []) {
  tabGroupState.updateFromStorage({
    ...DEFAULT_STATE,
    autoGroupingEnabled: true,
    minimumTabsForGroup: 1,
    customRules: Object.fromEntries(rules.map(r => [r.id, r])),
    ...state
  } as StorageSchema)
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "error").mockImplementation(() => {})
  const inWindow = (windowId?: number) => (item: { windowId: number }) =>
    windowId === undefined || windowId < 0 || item.windowId === windowId
  const existing = (id: number) => {
    const tab = tabs.find(t => t.id === id)
    if (!tab) throw new Error(`No tab with id: ${id}.`)
    return tab
  }

  mockBrowser.windows.getCurrent.mockResolvedValue({ id: 1 })
  mockBrowser.tabs.get.mockImplementation(async (id: number) => {
    await pause(1)
    return existing(id)
  })
  mockBrowser.tabs.query.mockImplementation(
    async (query: { groupId?: number; windowId?: number; currentWindow?: boolean }) => {
      await pause(1)
      return tabs
        .filter(inWindow(query.currentWindow ? 1 : query.windowId))
        .filter(tab => query.groupId === undefined || tab.groupId === query.groupId)
        .map((tab, index) => ({ ...tab, index }))
    }
  )
  mockBrowser.tabs.group.mockImplementation(
    async (options: {
      tabIds: number[]
      groupId?: number
      createProperties?: { windowId: number }
    }) => {
      await pause(1)
      for (const id of options.tabIds) existing(id)
      const groupId = options.groupId ?? 200 + groups.length
      if (options.groupId === undefined) {
        const windowId = options.createProperties?.windowId ?? 1
        groups = [...groups, { id: groupId, title: "", windowId }]
      }
      for (const id of options.tabIds) change(id, { groupId, pinned: false })
      return groupId
    }
  )
  mockBrowser.tabs.ungroup.mockImplementation(async (ids: number[]) => {
    await pause(1)
    for (const id of ids) change(id, { groupId: -1 })
  })
  mockBrowser.tabGroups.query.mockImplementation(async (query: { windowId?: number }) => {
    await pause(1)
    return groups
      .filter(group => tabs.some(tab => tab.groupId === group.id))
      .filter(inWindow(query.windowId))
  })
  mockBrowser.tabGroups.get.mockImplementation(async (id: number) => groups.find(g => g.id === id))
  mockBrowser.tabGroups.update.mockImplementation(
    async (id: number, { title }: { title?: string }) => {
      await pause(1)
      groups = groups.map(group => (group.id === id && title ? { ...group, title } : group))
    }
  )
})

describe("Tabs of a group that got too small, while they wait", () => {
  const RULES = [rule("Site", "site.com", 4), rule("Rest", "*", 1)]
  const SMALL_GROUP: [string, string][] = [
    ["https://site.com/1", "Site"],
    ["https://site.com/2", "Site"]
  ]

  async function changeWhileWaiting(during: () => unknown) {
    setup({ protectedGroupTitles: ["Mine"] }, RULES)
    open([...SMALL_GROUP, ["https://mine.com/", "Mine"]])
    const slow = openSlowTab()
    const check = tabGroupService.checkGroupThreshold(100)
    await pause(30)
    const more = during()
    releaseFirst()
    await Promise.all([slow, check, more])
    return groupOfTabs()
  }

  it("should go to the catch-all group", async () => {
    expect(await changeWhileWaiting(() => {})).toEqual({ 1: "Rest", 2: "Rest", 3: "Mine" })
  })

  it("should follow a new address", async () => {
    const result = await changeWhileWaiting(() => {
      change(2, { url: "https://github.com/" })
      return tabGroupService.handleTabUpdate(2)
    })

    expect(result).toEqual({ 1: "Rest", 2: "Github", 3: "Mine" })
  })

  it("should stay in a protected group the user put them in", async () => {
    expect(await changeWhileWaiting(() => change(2, { groupId: 101 }))).toMatchObject({ 2: "Mine" })
  })

  it("should still be filed when one of them is closed", async () => {
    const result = await changeWhileWaiting(() => {
      tabs = tabs.filter(tab => tab.id !== 1)
    })

    expect(result).toMatchObject({ 2: "Rest" })
  })
})

describe("A blank tab, while it waits", () => {
  async function changeWhileWaiting(
    during: () => unknown,
    run = () => tabGroupService.groupAllTabs()
  ) {
    setup()
    open([[""], ["https://site.com/"]])
    const slow = openSlowTab()
    const all = run()
    await pause(30)
    during()
    releaseFirst()
    await Promise.all([slow, all])
    return groupOfTabs()
  }

  it("should be left alone once it is pinned", async () => {
    expect(await changeWhileWaiting(() => change(1, { pinned: true }))).toEqual({
      1: null,
      2: "Site"
    })
  })

  it("should be left alone once the System group is turned off", async () => {
    const result = await changeWhileWaiting(() => {
      tabGroupState.systemGroupEnabled = false
    })

    expect(result).toEqual({ 1: null, 2: "Site" })
  })

  it("should not stop the others from being grouped when it is closed", async () => {
    const result = await changeWhileWaiting(() => {
      tabs = tabs.filter(tab => tab.id !== 1)
    })

    expect(result).toEqual({ 2: "Site" })
  })

  it("should be grouped by its address once it has one", async () => {
    const load = () => change(1, { url: "https://github.com/" })

    expect(await changeWhileWaiting(load)).toEqual({ 1: "Github", 2: "Site" })
    expect(
      await changeWhileWaiting(
        () => {
          tabGroupState.autoGroupingEnabled = false
          load()
        },
        () => tabGroupService.groupAllTabsManually()
      )
    ).toEqual({ 1: "Github", 2: "Site" })
  })
})

describe("A blank tab that opens a browser page while it waits", () => {
  it.each([
    [true, "System"],
    [false, null]
  ])("should be grouped as new tabs are (%s)", async (groupNewTabs, group) => {
    setup({ groupNewTabs })
    open([[""]])

    const waiting = [openSlowTab(), tabGroupService.groupAllTabsManually()]
    await pause(30)
    change(1, { url: "chrome://settings/" })
    releaseFirst()
    await Promise.all(waiting)

    expect(groupOfTabs()).toEqual({ 1: group })
  })
})

describe("Asking to group every tab while some of them wait", () => {
  it("should group a tab that would otherwise wait to be viewed", async () => {
    setup({ deferGroupingUntilSeen: true, minimumTabsForGroup: 2 })
    const unviewed = { active: false, openerTabId: FIRST }
    open([
      ["https://site.com/1", undefined, unviewed],
      ["https://site.com/2", undefined, unviewed]
    ])
    tabGroupService.markAsNewTab(1)
    tabGroupService.markAsNewTab(2)

    const waiting = [openSlowTab(), tabGroupService.handleTabUpdate(1)]
    waiting.push(tabGroupService.handleTabUpdate(2), tabGroupService.groupAllTabsManually())
    await pause(30)
    releaseFirst()
    await Promise.all(waiting)

    expect(groupOfTabs()).toEqual({ 1: "Site", 2: "Site" })
  })

  it("should group them even if automatic grouping is turned off meanwhile", async () => {
    setup()
    open([["https://site.com/"]])

    const waiting = [openSlowTab(), tabGroupService.handleTabUpdate(1)]
    waiting.push(tabGroupService.groupAllTabsManually())
    await pause(30)
    tabGroupState.autoGroupingEnabled = false
    releaseFirst()
    await Promise.all(waiting)

    expect(groupOfTabs()).toEqual({ 1: "Site" })
  })

  it("should only be done once they are grouped", async () => {
    setup()
    open([["https://one.com/"], ["https://two.com/"]])
    let isDone = false

    const waiting = [openSlowTab(), ...[1, 2].map(id => tabGroupService.handleTabUpdate(id))]
    const all = tabGroupService.groupAllTabs().then(() => {
      isDone = true
    })
    await pause(60)
    expect(isDone).toBe(false)
    releaseFirst()
    await all

    expect(groupOfTabs()).toEqual({ 1: "One", 2: "Two" })
    await Promise.all(waiting)
  })
})

describe("A group that is being filled", () => {
  const FIVE = [1, 2, 3, 4, 5]
  const openFive = () => open(FIVE.map(n => [`https://site.com/${n}`]))

  it("should not be taken for one that is too small", async () => {
    for (let delay = 0; delay < 40; delay += 2) {
      setup({ minimumTabsForGroup: 5 })
      openFive()

      const filling = tabGroupService.handleTabUpdate(1)
      await pause(delay)
      await Promise.all([filling, tabGroupService.checkAllGroupsThreshold()])

      expect(new Set(Object.values(groupOfTabs()))).toEqual(new Set(["Site"]))
    }
  })

  it("should get the other tabs when one of them is closed", async () => {
    setup({ minimumTabsForGroup: 5 })
    openFive()
    const addToGroup = mockBrowser.tabs.group.getMockImplementation()
    mockBrowser.tabs.group.mockImplementation(async (options: { tabIds: number[] }) => {
      if (options.tabIds.includes(2)) tabs = tabs.filter(tab => tab.id !== 2)
      return await addToGroup?.(options)
    })

    await tabGroupService.handleTabUpdate(1)

    expect(groupOfTabs()).toEqual({ 1: "Site", 3: "Site", 4: "Site", 5: "Site" })
  })

  // Adding several just-opened tabs in one call crashes Chrome 143
  it("should get its tabs one by one", async () => {
    setup({ minimumTabsForGroup: 5 })
    openFive()

    await tabGroupService.handleTabUpdate(1)

    expect(mockBrowser.tabs.group.mock.calls.map(([{ tabIds }]) => tabIds)).toEqual(
      FIVE.map(id => [id])
    )
  })
})

describe("A new group in a window that isn't in use", () => {
  beforeEach(() => {
    setup({ sortGroupsAlphabetically: true, indexGroupTitles: true })
    open([
      ["https://zebra.com/", undefined, { windowId: 2 }],
      ["https://apple.com/", undefined, { windowId: 2 }],
      ["https://mango.com/"]
    ])
  })

  it("should be sorted and numbered there", async () => {
    await tabGroupService.handleTabUpdate(1)
    await tabGroupService.handleTabUpdate(2)

    expect(groupOfTabs()).toEqual({ 1: "2. Zebra", 2: "1. Apple", 3: null })
  })

  it("should be sorted there after all tabs of the window in use are grouped", async () => {
    await Promise.all([
      tabGroupService.groupAllTabs(),
      tabGroupService.handleTabUpdate(1),
      tabGroupService.handleTabUpdate(2)
    ])

    expect(groupOfTabs()).toEqual({ 1: "2. Zebra", 2: "1. Apple", 3: "1. Mango" })
  })

  it("should lose its number when numbering is turned off", async () => {
    await tabGroupService.handleTabUpdate(1)
    tabGroupState.indexGroupTitles = false
    await tabSortService.stripAllIndexPrefixes()

    expect(groupOfTabs()).toMatchObject({ 1: "Zebra" })
  })
})

describe("Closing many tabs at once", () => {
  it("should check the groups' sizes once for all that are still waiting", async () => {
    setup({ minimumTabsForGroup: 2 })
    open([["https://site.com/", "Site"], ["https://other.com/"]])
    const slow = openSlowTab()

    const checks = Array.from({ length: 20 }, () => tabGroupService.checkAllGroupsThreshold())
    await pause(5)
    mockBrowser.tabGroups.query.mockClear()
    releaseFirst()
    await Promise.all([slow, ...checks])

    expect(groupOfTabs()).toEqual({ 1: null, 2: null })
    expect(mockBrowser.tabGroups.query.mock.calls.length).toBeLessThan(10)

    // And again for tabs that are closed later
    open([["https://site.com/", "Site"]])
    await tabGroupService.checkAllGroupsThreshold()
    expect(groupOfTabs()).toEqual({ 1: null })
  })
})
