/**
 * E2E Tests: New Groups Stay In Their Tabs' Window
 *
 * Unless told otherwise, the browser makes a new group in the window used last
 * and moves the tabs there. A page loading in another window would jump to the
 * one the user is working in. Uses two real browser windows.
 */

import { type BrowserContext, expect, type Page, test } from "@playwright/test"
import {
  closeTestTabs,
  disableAutoGroup,
  enableAutoGroup,
  getExtensionId,
  getTabGroups,
  launchExtensionContext,
  openPopup,
  sendMessage,
  setGroupByMode,
  setMinimumTabs,
  TEST_URLS,
  ungroupAllTabs
} from "./helpers/extension-helpers"

const EXAMPLE = `${TEST_URLS.domain1}/`
const EXAMPLE_2 = TEST_URLS.domain1Page2
const HTTPBIN = `${TEST_URLS.domain2}/`

let context: BrowserContext
let extensionId: string
let popupPage: Page

/** Opens these pages in a new window, behind the one the user is working in */
async function openInBackgroundWindow(...urls: string[]): Promise<number> {
  return await popupPage.evaluate(async tabUrls => {
    const { id } = await chrome.windows.create({ url: tabUrls, focused: false })
    return id as number
  }, urls)
}

/** Where every web page is: [address, window, group title], in all windows */
async function pages(): Promise<[string, number, string | null][]> {
  return await popupPage.evaluate(async () => {
    const groups = await chrome.tabGroups.query({})
    const tabs = await chrome.tabs.query({ url: "https://*/*" })
    return tabs
      .map((tab): [string, number, string | null] => [
        tab.url as string,
        tab.windowId,
        groups.find(group => group.id === tab.groupId)?.title ?? null
      ])
      .sort()
  })
}

async function closeExtraWindows(): Promise<void> {
  await popupPage.evaluate(async () => {
    const current = await chrome.windows.getCurrent()
    for (const win of await chrome.windows.getAll()) {
      if (win.id && win.id !== current.id) await chrome.windows.remove(win.id)
    }
  })
}

test.beforeAll(async () => {
  context = await launchExtensionContext()
  extensionId = await getExtensionId(context)
})

test.afterAll(async () => {
  await context.close()
})

test.beforeEach(async () => {
  await closeTestTabs(context)
  popupPage = await openPopup(context, extensionId)
  await disableAutoGroup(popupPage)
  await ungroupAllTabs(popupPage)
  await setMinimumTabs(popupPage, 1)
  await setGroupByMode(popupPage, "domain")
})

test.afterEach(async () => {
  if (popupPage && !popupPage.isClosed()) {
    await closeExtraWindows()
    await sendMessage(popupPage, "toggleIndexGroupTitles", { enabled: false })
    await sendMessage(popupPage, "toggleSortGroupsAlphabetically", { enabled: false })
    await disableAutoGroup(popupPage)
    await ungroupAllTabs(popupPage)
    await popupPage.close()
  }
  await closeTestTabs(context)
})

test.describe("New groups in a window that isn't in use", () => {
  test("pages that load there are grouped there", async () => {
    await enableAutoGroup(popupPage)

    const windowId = await openInBackgroundWindow(EXAMPLE, HTTPBIN)

    await expect.poll(pages).toEqual([
      [EXAMPLE, windowId, "Example"],
      [HTTPBIN, windowId, "Httpbin"]
    ])
  })

  test("pages of one site form one group there once there are enough", async () => {
    await setMinimumTabs(popupPage, 2)
    await enableAutoGroup(popupPage)

    const windowId = await openInBackgroundWindow(EXAMPLE, EXAMPLE_2)

    await expect.poll(pages).toEqual([
      [EXAMPLE, windowId, "Example"],
      [EXAMPLE_2, windowId, "Example"]
    ])
    const groups = await getTabGroups(popupPage)
    expect(groups.filter(group => group.title === "Example")).toHaveLength(1)
  })

  test("new groups are sorted and numbered there", async () => {
    await sendMessage(popupPage, "toggleSortGroupsAlphabetically", { enabled: true })
    await sendMessage(popupPage, "toggleIndexGroupTitles", { enabled: true })
    await enableAutoGroup(popupPage)

    const windowId = await openInBackgroundWindow(HTTPBIN, EXAMPLE)

    await expect.poll(pages).toEqual([
      [EXAMPLE, windowId, "1. Example"],
      [HTTPBIN, windowId, "2. Httpbin"]
    ])
  })

  test("applying a suggestion from another window leaves its tabs there", async () => {
    const windowId = await openInBackgroundWindow(EXAMPLE, HTTPBIN)
    await expect.poll(pages).toEqual([
      [EXAMPLE, windowId, null],
      [HTTPBIN, windowId, null]
    ])

    const tabs = await popupPage.evaluate(
      async id =>
        (await chrome.tabs.query({ windowId: id })).map(tab => ({ tabId: tab.id, url: tab.url })),
      windowId
    )
    await sendMessage(popupPage, "applySuggestion", {
      suggestion: { groupName: "Reading", color: "green", tabs }
    })

    await expect.poll(pages).toEqual([
      [EXAMPLE, windowId, "Reading"],
      [HTTPBIN, windowId, "Reading"]
    ])
  })
})
