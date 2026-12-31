/**
 * E2E Tests: System Group Toggle
 *
 * Tests the opt-in setting that removes the "System" group entirely:
 * - System tabs stay ungrouped while the setting is off
 * - Existing System groups are dissolved when the setting is turned off
 * - The dependent "group new empty tabs" toggle follows it in the UI
 */

import { type BrowserContext, expect, type Page, test } from "@playwright/test"
import {
  addCustomRule,
  closeTestTabs,
  createTab,
  deleteCustomRule,
  disableAutoGroup,
  enableAutoGroup,
  getExtensionId,
  getTabGroups,
  groupAllTabs,
  launchExtensionContext,
  openPopup,
  sendMessage,
  setGroupByMode,
  setMinimumTabs,
  TEST_URLS,
  ungroupAllTabs,
  waitForGroup
} from "./helpers/extension-helpers"

let context: BrowserContext
let extensionId: string
let popupPage: Page

/** A blank tab resolves to the "system" domain, same as chrome:// pages */
const SYSTEM_TAB_URL = "about:blank"

async function setSystemGroupEnabled(page: Page, enabled: boolean): Promise<void> {
  await sendMessage(page, "toggleSystemGroup", { enabled })
}

async function hasSystemGroup(page: Page): Promise<boolean> {
  const groups = await getTabGroups(page)
  return groups.some(group => group.title === "System")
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
  await setSystemGroupEnabled(popupPage, true)
})

test.afterEach(async () => {
  if (popupPage && !popupPage.isClosed()) {
    await disableAutoGroup(popupPage)
    await setSystemGroupEnabled(popupPage, true)
    await ungroupAllTabs(popupPage)
    await popupPage.close()
  }
  await closeTestTabs(context)
})

test.describe("System Group Toggle", () => {
  test("is enabled by default", async () => {
    const result = (await sendMessage(popupPage, "getSystemGroupEnabled")) as { enabled: boolean }
    expect(result.enabled).toBe(true)
    await expect(popupPage.locator("#systemGroupToggle")).toBeChecked()
  })

  test("does not create a System group while disabled", async () => {
    await setSystemGroupEnabled(popupPage, false)
    await enableAutoGroup(popupPage)

    await createTab(context, SYSTEM_TAB_URL)
    await popupPage.waitForTimeout(1000)

    expect(await hasSystemGroup(popupPage)).toBe(false)
  })

  test("does not create a System group from an explicit Group Tabs click", async () => {
    await setSystemGroupEnabled(popupPage, false)

    await createTab(context, SYSTEM_TAB_URL)
    await groupAllTabs(popupPage)
    await popupPage.waitForTimeout(1000)

    expect(await hasSystemGroup(popupPage)).toBe(false)
  })

  test("dissolves an existing System group when turned off", async () => {
    await enableAutoGroup(popupPage)
    await createTab(context, SYSTEM_TAB_URL)
    await popupPage.waitForTimeout(1000)
    expect(await hasSystemGroup(popupPage)).toBe(true)

    await setSystemGroupEnabled(popupPage, false)
    await popupPage.waitForTimeout(1000)

    expect(await hasSystemGroup(popupPage)).toBe(false)
  })

  test("still groups regular tabs while disabled", async () => {
    await setSystemGroupEnabled(popupPage, false)
    await enableAutoGroup(popupPage)

    await createTab(context, TEST_URLS.domain1)
    await popupPage.waitForTimeout(1500)

    const groups = await getTabGroups(popupPage)
    expect(groups.some(group => group.title === "Example")).toBe(true)
  })

  test("a rule for a name without a dot works while disabled", async () => {
    await setSystemGroupEnabled(popupPage, false)
    const ruleId = await addCustomRule(popupPage, { name: "Work", domains: ["intranet"] })
    await enableAutoGroup(popupPage)

    await createTab(context, "https://intranet/")
    await waitForGroup(popupPage, "Work")

    if (ruleId) await deleteCustomRule(popupPage, ruleId)
  })

  test("a website without a dot in its name gets its own group", async () => {
    await enableAutoGroup(popupPage)

    await createTab(context, "https://intranet/")
    await waitForGroup(popupPage, "Intranet")
  })

  test("disables the dependent new-empty-tabs toggle in the popup", async () => {
    const systemToggle = popupPage.locator("#systemGroupToggle")
    const newTabsToggle = popupPage.locator("#groupNewTabsToggle")

    await expect(newTabsToggle).toBeEnabled()

    // Click the visible label — the checkbox itself is styled away
    await systemToggle.locator("xpath=ancestor::label").click()
    await popupPage.waitForTimeout(500)

    await expect(systemToggle).not.toBeChecked()
    await expect(newTabsToggle).toBeDisabled()
  })
})

test.describe("Leaving the System group while groups are being sorted", () => {
  /** Groups of the open web pages by hostname, with sort numbers left out */
  const groupsBySite = () =>
    popupPage.evaluate(async () => {
      const groups = await chrome.tabGroups.query({})
      const tabs = await chrome.tabs.query({ url: ["http://*/*", "https://*/*"] })
      return Object.fromEntries(
        tabs.map(tab => [
          new URL(tab.url || "").hostname,
          groups.find(group => group.id === tab.groupId)?.title?.replace(/^\d+\. /, "")
        ])
      )
    })

  test.beforeEach(async () => {
    await sendMessage(popupPage, "toggleSortGroupsAlphabetically", { enabled: true })
    await sendMessage(popupPage, "toggleIndexGroupTitles", { enabled: true })
  })

  test.afterEach(async () => {
    // Turns numbering off as well
    await sendMessage(popupPage, "toggleSortGroupsAlphabetically", { enabled: false })
  })

  // A new tab starts at about:blank, so it is filed under System before its
  // real address arrives — often while the sort that follows is still running

  test("every tab reaches its own group when several open in a row", async () => {
    await enableAutoGroup(popupPage)

    // In reverse, so each new group has to be sorted to the front
    for (const site of ["zebra", "yankee", "xray", "whiskey", "victor", "uniform"]) {
      await createTab(context, `https://${site}.com`)
    }

    await expect.poll(groupsBySite).toEqual({
      "zebra.com": "Zebra",
      "yankee.com": "Yankee",
      "xray.com": "Xray",
      "whiskey.com": "Whiskey",
      "victor.com": "Victor",
      "uniform.com": "Uniform"
    })
  })

  test("a second site's tab reaches the catch-all group", async () => {
    await setMinimumTabs(popupPage, 2)
    const ruleId = await addCustomRule(popupPage, { name: "Other", domains: ["*"], color: "grey" })
    await enableAutoGroup(popupPage)

    await createTab(context, TEST_URLS.domain1)
    await createTab(context, TEST_URLS.domain2)

    try {
      await expect.poll(groupsBySite).toEqual({ "example.com": "Other", "httpbin.org": "Other" })
    } finally {
      await deleteCustomRule(popupPage, ruleId ?? "")
    }
  })
})
