import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Browser } from "wxt/browser"
import { tabGroupState } from "../services/TabGroupState"
import type { CustomRule } from "../types"
import { DEFAULT_STATE } from "../types/storage"
import { mockBrowser } from "./setup"

vi.mock("../utils/storage", () => ({
  saveAllStorage: vi.fn().mockResolvedValue(undefined),
  // Every title is one the extension has made a group for before
  getGroupColor: vi.fn().mockResolvedValue("blue"),
  updateGroupColor: vi.fn().mockResolvedValue(undefined),
  groupColorMapping: { getValue: vi.fn().mockResolvedValue({}) }
}))

import { tabGroupService } from "../services/TabGroupService"

/**
 * In rules-only mode a tab leaves its group when it goes to a page no rule
 * takes, but only if a page of its own brought it there. Tabs the user put in a
 * group by hand stay.
 */

interface FakeTab {
  id: number
  url: string
  title: string
  status: string
  windowId: number
  groupId: number
  pinned: boolean
  active: boolean
  openerTabId?: number
}

const NEWS = 10
const SYSTEM = 11

let tabs: Map<number, FakeTab>
let groups: Map<number, string>
let session: Record<string, unknown>

function rule(name: string, ...domains: string[]): CustomRule {
  return {
    id: name,
    name,
    domains,
    color: "blue",
    enabled: true,
    priority: 1,
    createdAt: new Date(0).toISOString()
  }
}

function useRules(...rules: CustomRule[]): void {
  tabGroupState.updateFromStorage({
    ...DEFAULT_STATE,
    autoGroupingEnabled: true,
    groupByMode: "rules-only",
    customRules: Object.fromEntries(rules.map(r => [r.id, r]))
  })
}

function addTab(id: number, url: string, extra: Partial<FakeTab> = {}): void {
  tabs.set(id, {
    id,
    url,
    title: url,
    status: "complete",
    windowId: 1,
    groupId: -1,
    pinned: false,
    active: true,
    ...extra
  })
}

function change(id: number, extra: Partial<FakeTab>): void {
  addTab(id, "", { ...tabs.get(id), ...extra })
}

/** Loads a page in the tab, as the browser would report it */
async function goTo(id: number, url: string, extra: Partial<FakeTab> = {}): Promise<void> {
  addTab(id, url, { ...tabs.get(id), url, title: url, status: "complete", ...extra })
  tabGroupService.markNewPage(id, url)
  await tabGroupService.handleTabUpdate(id)
}

/** Reports a new title, or without one that the page has loaded */
async function report(id: number, title?: string, extra: Partial<FakeTab> = {}): Promise<void> {
  change(id, { ...(title && { title }), ...extra })
  if (title) tabGroupService.markNewTitle(id)
  await tabGroupService.handleTabUpdate(id)
}

/** Forgets what the background worker only keeps in memory */
function restartWorker(): void {
  const memory = tabGroupService as unknown as Record<string, Set<number>>
  memory.newPages.clear()
  memory.titledPages.clear()
  memory.recentlyCreatedTabIds.clear()
}

/** Opens a link in a new tab. The browser puts it in the group of the tab it is in. */
async function openLink(id: number, openerTabId: number, extra: object = {}): Promise<void> {
  addTab(id, "", { openerTabId, groupId: tabs.get(openerTabId)?.groupId, ...extra })
  tabGroupService.markAsNewTab(id)
  await tabGroupService.noteOpenedFromGroup(tabs.get(id) as unknown as Browser.tabs.Tab)
}

const groupOf = (id: number) => groups.get(tabs.get(id)?.groupId ?? -1) ?? null

describe("Leaving a rule's group", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    tabs = new Map()
    groups = new Map([
      [NEWS, "News"],
      [SYSTEM, "System"]
    ])
    session = {}

    const listGroups = () =>
      [...groups].map(([id, title]) => ({ id, title, color: "blue", windowId: 1 }))
    mockBrowser.tabs.get.mockImplementation(async (id: number) => ({ ...tabs.get(id) }))
    mockBrowser.tabs.query.mockImplementation(async (query: { groupId?: number } = {}) =>
      // A group is in sight as long as something is in it, so both always have a tab
      query.groupId !== undefined
        ? [
            {
              id: 900 + query.groupId,
              groupId: query.groupId,
              url: "https://news.com/",
              windowId: 1
            }
          ]
        : [...tabs.values()].map(tab => ({ ...tab }))
    )
    mockBrowser.tabs.group.mockImplementation(
      async ({ tabIds, groupId = 50 }: { tabIds: number[]; groupId?: number }) => {
        if (!groups.has(groupId)) groups.set(groupId, "")
        for (const id of tabIds) change(id, { groupId })
        return groupId
      }
    )
    mockBrowser.tabs.ungroup.mockImplementation(async (ids: number[]) => {
      for (const id of ids) change(id, { groupId: -1 })
    })
    mockBrowser.tabGroups.query.mockImplementation(async () => listGroups())
    mockBrowser.tabGroups.get.mockImplementation(async (id: number) =>
      listGroups().find(group => group.id === id)
    )
    mockBrowser.tabGroups.update.mockImplementation(
      async (id: number, { title }: { title?: string }) => {
        if (title) groups.set(id, title)
      }
    )
    mockBrowser.storage.session.get.mockImplementation(async (key: string | null) =>
      key === null ? { ...session } : key in session ? { [key]: session[key] } : {}
    )
    mockBrowser.storage.session.clear.mockImplementation(async () => {
      session = {}
    })
    mockBrowser.storage.session.set.mockImplementation(async (items: Record<string, unknown>) => {
      session = { ...session, ...items }
    })

    useRules(rule("News", "news.com"))
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  it("takes a tab out when it goes to a page no rule takes", async () => {
    await goTo(1, "https://news.com/")
    expect(groupOf(1)).toBe("News")

    await goTo(1, "https://shop.com/")
    expect(groupOf(1)).toBeNull()
  })

  it("does so when the group has a sort number", async () => {
    tabGroupState.indexGroupTitles = true
    groups.set(NEWS, "2. News")
    await goTo(1, "https://news.com/")
    await goTo(1, "https://shop.com/")
    expect(groupOf(1)).toBeNull()
  })

  it("does so when a rule named the group after part of the address", async () => {
    useRules(rule("Tickets", "jira.com/{ticket}"))
    await goTo(1, "https://jira.com/abc")
    expect(groupOf(1)).toBe("abc")

    await goTo(1, "https://shop.com/")
    expect(groupOf(1)).toBeNull()
  })

  it("takes a new tab out of System when a page is opened in it", async () => {
    await goTo(1, "chrome://newtab/")
    expect(groupOf(1)).toBe("System")

    await goTo(1, "https://shop.com/")
    expect(groupOf(1)).toBeNull()
  })

  it("leaves a tab that the user put in the group", async () => {
    await goTo(1, "https://shop.com/")
    change(1, { groupId: NEWS })

    await goTo(1, "https://shop.com/cart")
    expect(groupOf(1)).toBe("News")
  })

  it("leaves a tab in a group that it was in before the extension saw it", async () => {
    await goTo(1, "https://shop.com/", { groupId: NEWS })
    expect(groupOf(1)).toBe("News")
  })

  it("leaves a tab that the user put back after it was taken out", async () => {
    await goTo(1, "https://news.com/")
    await goTo(1, "https://shop.com/")
    change(1, { groupId: NEWS })

    await goTo(1, "https://shop.com/cart")
    expect(groupOf(1)).toBe("News")
  })

  it("leaves a tab that the user moved to another group", async () => {
    groups.set(12, "Later")
    await goTo(1, "https://news.com/")
    change(1, { groupId: 12 })

    await goTo(1, "https://shop.com/")
    expect(groupOf(1)).toBe("Later")
  })

  describe("links opened from the group", () => {
    beforeEach(async () => {
      await goTo(1, "https://news.com/")
    })

    it("leave it, and the tab they came from stays", async () => {
      await openLink(2, 1)
      await goTo(2, "https://shop.com/")
      expect(groupOf(2)).toBeNull()
      expect(groupOf(1)).toBe("News")
    })

    it("stay if the user put the tab they came from in the group", async () => {
      await goTo(3, "https://shop.com/")
      change(3, { groupId: NEWS })
      await openLink(2, 3)
      await goTo(2, "https://shop.com/cart")
      expect(groupOf(2)).toBe("News")
    })

    it("stay if the user put them back", async () => {
      await openLink(2, 1)
      await goTo(2, "https://shop.com/")
      change(2, { groupId: NEWS })
      await goTo(2, "https://shop.com/cart")
      expect(groupOf(2)).toBe("News")
    })

    it("stay if they were there before the extension was updated", async () => {
      addTab(2, "https://shop.com/", { groupId: NEWS, openerTabId: 1 })
      session = {}
      await tabGroupService.groupAllTabs()
      expect(groupOf(2)).toBe("News")
    })

    it("leave when viewed later, though the tab they came from is gone", async () => {
      tabGroupState.deferGroupingUntilSeen = true
      await openLink(2, 1, { active: false })
      await goTo(2, "https://shop.com/")
      expect(groupOf(2)).toBe("News")

      await goTo(1, "https://other.com/")
      change(2, { active: true, openerTabId: undefined })
      await tabGroupService.handleTabUpdate(2)
      expect(groupOf(2)).toBeNull()
    })

    it.each(["", "about:blank"])("wait for their address (now %j)", async url => {
      tabGroupState.systemGroupEnabled = false
      await openLink(2, 1, { url })
      await tabGroupService.handleTabUpdate(2)
      expect(groupOf(2)).toBe("News")

      await goTo(2, "https://shop.com/")
      expect(groupOf(2)).toBeNull()
    })

    it.each([
      { url: "", pendingUrl: "chrome://newtab/" },
      { url: "about:newtab" }
    ])("stay if they are an empty tab that the user opened there: %j", async emptyTab => {
      tabGroupState.groupNewTabs = false
      await openLink(2, 1, emptyTab)
      await goTo(2, "https://shop.com/")
      expect(groupOf(2)).toBe("News")
    })
  })

  describe("a tab that the user put in the group stays, after it had been", () => {
    it("on a page of the group's rule", async () => {
      await goTo(1, "https://search.com/")
      change(1, { groupId: NEWS })
      await goTo(1, "https://news.com/story")
      await goTo(1, "https://search.com/")
      expect(groupOf(1)).toBe("News")
    })

    it.each([
      ["System", "chrome://newtab/"],
      ["another rule's group", "https://sports.com/"]
    ])("in %s, and then on a page of this group's rule", async (_name, url) => {
      groups.set(12, "Sports")
      useRules(rule("News", "news.com"), rule("Sports", "sports.com"))
      await goTo(1, url)
      change(1, { groupId: NEWS })
      await goTo(1, "https://news.com/")
      await goTo(1, "https://shop.com/")
      expect(groupOf(1)).toBe("News")
    })

    it("taken out by an edited rule, when another rule goes by titles", async () => {
      useRules(rule("News", "news.com", "daily.com"), rule("Chat", "title:Chat*"))
      await goTo(1, "https://daily.com/", { status: "loading" })
      await report(1, "Daily", { status: "complete" })
      expect(groupOf(1)).toBe("News")

      useRules(rule("News", "news.com"), rule("Chat", "title:Chat*"))
      change(1, { groupId: -1 })
      await tabGroupService.handleTabUpdate(1)
      change(1, { groupId: NEWS })
      await goTo(1, "https://shop.com/")
      expect(groupOf(1)).toBe("News")
    })

    it("pinned", async () => {
      await goTo(1, "https://news.com/")
      change(1, { pinned: true, groupId: -1 })
      await goTo(1, "https://shop.com/")
      // Adding a pinned tab to a group unpins it
      change(1, { pinned: false, groupId: NEWS })
      await tabGroupService.handleTabUpdate(1)
      expect(groupOf(1)).toBe("News")
    })

    it("on a page opened in another mode", async () => {
      await goTo(1, "https://news.com/")
      tabGroupState.groupByMode = "domain"
      await tabGroupService.forgetPages()
      change(1, { groupId: -1, url: "https://shop.com/" })
      change(1, { groupId: NEWS })
      tabGroupState.groupByMode = "rules-only"
      await tabGroupService.forgetPages()
      await goTo(1, "https://shop.com/cart")
      expect(groupOf(1)).toBe("News")
    })

    it("in a group made by hand", async () => {
      groups.set(12, "")
      await goTo(1, "https://news.com/")
      change(1, { groupId: 12 })
      await goTo(1, "https://shop.com/")
      change(1, { groupId: NEWS })
      await goTo(1, "https://shop.com/cart")
      expect(groupOf(1)).toBe("News")
    })

    it("in a protected group", async () => {
      groups.set(12, "Mine")
      tabGroupState.protectedGroupTitles = ["Mine"]
      await goTo(1, "https://news.com/")
      change(1, { groupId: 12 })
      await goTo(1, "https://shop.com/")
      change(1, { groupId: NEWS })
      await goTo(1, "https://shop.com/cart")
      expect(groupOf(1)).toBe("News")
    })

    it("on a blacklisted page", async () => {
      useRules(rule("News", "news.com"), { ...rule("Never", "bad.com"), isBlacklist: true })
      await goTo(1, "https://news.com/")
      await goTo(1, "https://bad.com/")
      expect(groupOf(1)).toBeNull()

      change(1, { groupId: NEWS })
      await goTo(1, "https://shop.com/")
      expect(groupOf(1)).toBe("News")
    })

    it("on a page opened while auto-grouping was off", async () => {
      await goTo(1, "https://news.com/")
      tabGroupState.autoGroupingEnabled = false
      change(1, { groupId: -1 })
      await goTo(1, "https://shop.com/")
      change(1, { groupId: NEWS })
      await tabGroupService.groupAllTabsManually()
      expect(groupOf(1)).toBe("News")
    })
  })

  describe("browser pages without a System group", () => {
    beforeEach(() => {
      tabGroupState.systemGroupEnabled = false
    })

    it("make a tab leave", async () => {
      await goTo(1, "https://news.com/")
      await goTo(1, "chrome://settings/")
      expect(groupOf(1)).toBeNull()
    })

    it("don't when a rule takes them", async () => {
      useRules(rule("News", "news.com", "settings"))
      tabGroupState.systemGroupEnabled = false
      await goTo(1, "https://news.com/")
      await goTo(1, "chrome://settings/")
      expect(groupOf(1)).toBe("News")
    })

    it("don't take a tab out of a protected group", async () => {
      await goTo(1, "https://news.com/")
      tabGroupState.protectedGroupTitles = ["News"]
      await goTo(1, "chrome://settings/")
      expect(groupOf(1)).toBe("News")
    })
  })

  it("keeps a tab in its group in Firefox's reader view", async () => {
    await goTo(1, "https://news.com/story")
    await goTo(1, `about:reader?url=${encodeURIComponent("https://news.com/story")}`)
    expect(groupOf(1)).toBe("News")

    await goTo(1, `about:reader?url=${encodeURIComponent("https://shop.com/")}`)
    expect(groupOf(1)).toBeNull()
  })

  describe("when a rule goes by titles", () => {
    beforeEach(async () => {
      useRules(rule("Chat", "title:Chat*"))
      groups.set(NEWS, "Chat")
      await goTo(1, "https://chat.com/", { title: "old", status: "loading" })
      await report(1, "Chat")
      await report(1, undefined, { status: "complete" })
      expect(groupOf(1)).toBe("Chat")
      mockBrowser.tabs.ungroup.mockClear()
    })

    it("waits until the next page has loaded", async () => {
      await goTo(1, "https://two.com/", { status: "loading" })
      await report(1, "Two")
      expect(groupOf(1)).toBe("Chat")

      await report(1, undefined, { status: "complete" })
      expect(groupOf(1)).toBeNull()
    })

    it("leaves if the page has loaded by the time its title is handled", async () => {
      await goTo(1, "https://two.com/", { status: "loading" })
      await report(1, "Two", { status: "complete" })
      expect(groupOf(1)).toBeNull()
    })

    it("leaves if the worker was restarted while the page loaded", async () => {
      await goTo(1, "https://two.com/", { status: "loading" })
      await report(1, "Two")
      restartWorker()
      await report(1, undefined, { status: "complete" })
      expect(groupOf(1)).toBeNull()
    })

    it("leaves when a link is viewed after its page has loaded", async () => {
      tabGroupState.deferGroupingUntilSeen = true
      await openLink(2, 1, { active: false })
      await goTo(2, "https://two.com/", { status: "loading" })
      await report(2, "Two")
      await report(2, undefined, { status: "complete" })
      expect(groupOf(2)).toBe("Chat")

      restartWorker()
      change(2, { active: true })
      await tabGroupService.handleTabUpdate(2)
      expect(groupOf(2)).toBeNull()
    })

    it("stays when the next page matches too", async () => {
      await goTo(1, "https://two.com/", { status: "loading" })
      await report(1, "Chat two")
      await report(1, undefined, { status: "complete" })
      expect(mockBrowser.tabs.ungroup).not.toHaveBeenCalled()
    })

    it("leaves when a page without a reload gets its title last", async () => {
      await goTo(1, "https://chat.com/shop", { title: "Chat", status: "loading" })
      await report(1, undefined, { status: "complete" })
      await report(1, "Shop")
      expect(groupOf(1)).toBeNull()
    })

    it("stays put on a page that keeps changing its title", async () => {
      for (let i = 0; i < 5; i++) {
        if (i === 2) restartWorker()
        await report(1, "Bob sent a message")
        await report(1, "Chat")
      }
      expect(mockBrowser.tabs.ungroup).not.toHaveBeenCalled()

      await report(1, "Bob sent a message")
      await goTo(1, "https://shop.com/")
      expect(groupOf(1)).toBeNull()
    })
  })

  describe("tabs that were open before the notes were lost", () => {
    /** As when the extension is updated, with these tabs in a window behind */
    async function update(...ids: number[]): Promise<void> {
      session = {}
      restartWorker()
      for (const id of ids) change(id, { windowId: 2 })
      const all = mockBrowser.tabs.query.getMockImplementation()
      mockBrowser.tabs.query.mockImplementation(async (query: { currentWindow?: boolean } = {}) =>
        query.currentWindow ? [] : all?.(query)
      )
      await tabGroupService.groupAllTabs()
    }

    it("leave the group their page belongs in, in every window", async () => {
      addTab(1, "https://news.com/", { groupId: NEWS })
      await update(1)
      await goTo(1, "https://shop.com/")
      expect(groupOf(1)).toBeNull()
    })

    it("leave it too if they were still loading", async () => {
      addTab(1, "https://news.com/", { groupId: NEWS, status: "loading" })
      await update(1)
      await goTo(1, "https://shop.com/")
      expect(groupOf(1)).toBeNull()
    })

    it("leave a group that they only match by title, once that has come", async () => {
      groups.set(12, "Chat")
      useRules(rule("Chat", "title:Chat*"))
      addTab(1, "https://one.com/", { groupId: 12, status: "loading" })
      await update(1)
      await report(1, "Chat", { status: "complete" })
      await goTo(1, "https://two.com/")
      expect(groupOf(1)).toBeNull()
    })

    it.each([
      ["afterwards", -1, "complete"],
      ["just before, and were still loading", NEWS, "loading"]
    ])("stay in a group that the user put them in %s", async (_name, groupId, status) => {
      addTab(1, "https://shop.com/", { groupId, status })
      await update(1)
      change(1, { groupId: NEWS })
      await goTo(1, "https://news.com/")
      await goTo(1, "https://shop.com/")
      expect(groupOf(1)).toBe("News")
    })

    it("stay in a group their page doesn't belong in", async () => {
      addTab(1, "https://shop.com/", { groupId: NEWS })
      await update(1)
      await goTo(1, "https://news.com/")
      await goTo(1, "https://shop.com/")
      expect(groupOf(1)).toBe("News")
    })
  })

  it("lets a tab leave whose note was lost, after another page of the rule", async () => {
    await goTo(1, "https://news.com/")
    session = {}
    await goTo(1, "https://news.com/story")
    await goTo(1, "https://shop.com/")
    expect(groupOf(1)).toBeNull()
  })

  it("keeps a tab that the user put back after its next group was too small", async () => {
    groups.set(12, "Sports")
    useRules(rule("Sports", "sports.com"), { ...rule("Weather", "weather.com"), minimumTabs: 2 })
    await goTo(1, "https://sports.com/")
    await goTo(1, "https://weather.com/")
    expect(groupOf(1)).toBeNull()

    change(1, { groupId: 12 })
    await goTo(1, "https://shop.com/")
    expect(groupOf(1)).toBe("Sports")
  })

  it("lets a tab leave that went to another page while it was being moved", async () => {
    useRules(rule("News", "news.com"), rule("Chat", "title:Chat*"))
    const move = mockBrowser.tabs.group.getMockImplementation()
    mockBrowser.tabs.group.mockImplementationOnce(async (options: unknown) => {
      change(1, { url: "https://shop.com/", title: "Shop", status: "complete" })
      tabGroupService.markNewPage(1, "https://shop.com/")
      tabGroupService.markNewTitle(1)
      return await move?.(options)
    })
    await goTo(1, "https://news.com/")
    await tabGroupService.handleTabUpdate(1)
    expect(groupOf(1)).toBeNull()
  })

  it("lets a link leave that was opened from a tab the user had moved", async () => {
    groups.set(12, "Sports")
    useRules(rule("News", "news.com"), rule("Sports", "sports.com"))
    await goTo(1, "https://sports.com/")
    change(1, { groupId: NEWS })
    await openLink(2, 1)
    await goTo(2, "https://news.com/")
    await goTo(2, "https://shop.com/")
    expect(groupOf(2)).toBeNull()
  })

  it("doesn't fail for a link whose group is already gone", async () => {
    await goTo(1, "https://news.com/")
    mockBrowser.tabGroups.get.mockRejectedValueOnce(new Error("No group with id: 10"))
    await expect(openLink(2, 1)).resolves.toBeUndefined()
  })

  it("lets a tab leave the catch-all group that it was waiting in", async () => {
    groups.delete(NEWS)
    groups.set(13, "Other")
    useRules({ ...rule("News", "news.com"), minimumTabs: 2 }, rule("Other", "*"))
    tabGroupState.systemGroupEnabled = false
    await goTo(1, "https://news.com/")
    await tabGroupService.handleTabUpdate(1)
    expect(groupOf(1)).toBe("Other")

    await goTo(1, "chrome://settings/")
    expect(groupOf(1)).toBeNull()
  })

  it("lets a tab leave that was waiting for its group to fill up", async () => {
    groups.delete(NEWS)
    useRules({ ...rule("News", "news.com"), minimumTabs: 2 })
    await goTo(1, "https://news.com/")
    expect(groupOf(1)).toBeNull()
    await goTo(2, "https://news.com/")
    expect([groupOf(1), groupOf(2)]).toEqual(["News", "News"])

    await goTo(1, "https://shop.com/")
    expect(groupOf(1)).toBeNull()
  })

  it("disbands the group if too few tabs are left in it", async () => {
    useRules({ ...rule("News", "news.com"), minimumTabs: 2 })
    await goTo(1, "https://news.com/")
    await goTo(1, "https://shop.com/")
    // The one tab that was always there
    expect(mockBrowser.tabs.ungroup).toHaveBeenCalledWith([900 + NEWS])
  })

  it("tries again if the tab couldn't be taken out", async () => {
    await goTo(1, "https://news.com/")
    mockBrowser.tabs.ungroup.mockRejectedValueOnce(new Error("No tab with id: 1"))
    await goTo(1, "https://shop.com/")
    expect(groupOf(1)).toBe("News")

    await goTo(1, "https://shop.com/cart")
    expect(groupOf(1)).toBeNull()
  })

  it("still files tabs when the browser can't remember anything", async () => {
    mockBrowser.storage.session.get.mockRejectedValue(new Error("no storage"))
    mockBrowser.storage.session.set.mockRejectedValue(new Error("no storage"))

    await goTo(1, "https://news.com/")
    expect(groupOf(1)).toBe("News")

    await goTo(1, "https://shop.com/")
    expect(groupOf(1)).toBe("News")
  })

  it("remembers nothing when every site gets a group", async () => {
    tabGroupState.groupByMode = "domain"
    await goTo(1, "https://news.com/")
    expect(mockBrowser.storage.session.set).not.toHaveBeenCalled()
  })
})
