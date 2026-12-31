/**
 * E2E Tests: Leaving A Rule's Group
 *
 * In rules-only mode, a tab that goes to a page no rule takes leaves the group
 * its last page belonged in. A tab the user put in a group by hand stays.
 */

import { type BrowserContext, expect, type Page, test } from "@playwright/test"
import {
  addCustomRule,
  closeTestTabs,
  createTab,
  deleteCustomRule,
  disableAutoGroup,
  enableAutoGroup,
  getCustomRules,
  getExtensionId,
  launchExtensionContext,
  openPopup,
  setGroupByMode,
  setMinimumTabs,
  TEST_URLS,
  ungroupAllTabs
} from "./helpers/extension-helpers"

const IN_RULE = `${TEST_URLS.domain1}/`
const NO_RULE = `${TEST_URLS.domain2}/`
const NO_RULE_2 = `${TEST_URLS.domain3}/`

let context: BrowserContext
let extensionId: string
let popupPage: Page

/** The title of the group that the tab showing this page is in */
async function groupOf(url: string): Promise<string | null> {
  return await popupPage.evaluate(async address => {
    const [tab] = await chrome.tabs.query({ url: address })
    if (!tab) return "no such tab"
    if (tab.groupId === -1) return null
    // The tab may leave its group in between, and an empty group is gone
    const group = (await chrome.tabGroups.query({})).find(({ id }) => id === tab.groupId)
    return group ? (group.title ?? "") : "no such group"
  }, url)
}

/** Puts the tab showing this page in the Reading group, as a user would */
async function dragToReading(url: string): Promise<void> {
  await popupPage.evaluate(async address => {
    const [tab] = await chrome.tabs.query({ url: address })
    const [group] = await chrome.tabGroups.query({ title: "Reading" })
    await chrome.tabs.group({ tabIds: [tab.id as number], groupId: group.id })
  }, url)
}

async function openLinkInNewTab(from: Page, url: string): Promise<void> {
  await from.evaluate(address => {
    const link = document.createElement("a")
    link.href = address
    link.target = "_blank"
    document.body.append(link)
    link.click()
  }, url)
}

/** Stops the background worker, as the browser does after half a minute */
async function stopWorker(): Promise<void> {
  const session = await context.newCDPSession(popupPage)
  const stopped = new Promise<void>(resolve => {
    session.on("ServiceWorker.workerVersionUpdated", ({ versions }) => {
      if (versions.some(version => version.runningStatus === "stopped")) resolve()
    })
  })
  await session.send("ServiceWorker.enable")
  await session.send("ServiceWorker.stopAllWorkers")
  await stopped
  await session.detach()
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
  await setGroupByMode(popupPage, "rules-only")
  await addCustomRule(popupPage, { name: "Reading", domains: [new URL(IN_RULE).hostname] })
  await enableAutoGroup(popupPage)
})

test.afterEach(async () => {
  await disableAutoGroup(popupPage)
  for (const ruleId of Object.keys(await getCustomRules(popupPage))) {
    await deleteCustomRule(popupPage, ruleId)
  }
  await setGroupByMode(popupPage, "domain")
  await ungroupAllTabs(popupPage)
  await closeTestTabs(context)
})

test.describe("Leaving a rule's group", () => {
  test("a tab leaves when it goes to a page no rule takes", async () => {
    const page = await createTab(context, IN_RULE)
    await expect.poll(() => groupOf(IN_RULE)).toBe("Reading")

    await page.goto(NO_RULE)
    await expect.poll(() => groupOf(NO_RULE)).toBeNull()

    await page.goto(IN_RULE)
    await expect.poll(() => groupOf(IN_RULE)).toBe("Reading")
  })

  test("a tab leaves after the background worker was stopped", async () => {
    const page = await createTab(context, IN_RULE)
    await expect.poll(() => groupOf(IN_RULE)).toBe("Reading")

    await stopWorker()
    await page.goto(NO_RULE)
    await expect.poll(() => groupOf(NO_RULE)).toBeNull()
  })

  test("a link opened from the group leaves it, and the tab it came from stays", async () => {
    const page = await createTab(context, IN_RULE)
    await expect.poll(() => groupOf(IN_RULE)).toBe("Reading")

    await openLinkInNewTab(page, NO_RULE)
    await expect.poll(() => groupOf(NO_RULE)).toBeNull()
    expect(await groupOf(IN_RULE)).toBe("Reading")
  })

  test("a tab the user put in the group stays there", async () => {
    await createTab(context, IN_RULE)
    const page = await createTab(context, NO_RULE)
    await expect.poll(() => groupOf(IN_RULE)).toBe("Reading")
    await dragToReading(NO_RULE)

    await page.goto(NO_RULE_2)
    // Tabs are handled in order, so once this one is filed, the other was too
    const last = `${IN_RULE}last`
    await createTab(context, last)
    await expect.poll(() => groupOf(last)).toBe("Reading")
    expect(await groupOf(NO_RULE_2)).toBe("Reading")
  })

  test("it also stays there after a page of the group's rule", async () => {
    await createTab(context, `${IN_RULE}first`)
    const page = await createTab(context, NO_RULE)
    await expect.poll(() => groupOf(`${IN_RULE}first`)).toBe("Reading")
    await dragToReading(NO_RULE)

    await page.goto(`${IN_RULE}story`)
    await page.goBack()
    const last = `${IN_RULE}last`
    await createTab(context, last)
    await expect.poll(() => groupOf(last)).toBe("Reading")
    expect(await groupOf(NO_RULE)).toBe("Reading")
  })

  test("a tab stays while a page loads whose title a rule goes by", async () => {
    // Pages are titled "<hostname><pathname>"
    await addCustomRule(popupPage, { name: "Weekly", domains: ["title:*/weekly"] })
    const page = await createTab(context, `${NO_RULE}weekly`)
    await expect.poll(() => groupOf(`${NO_RULE}weekly`)).toBe("Weekly")

    await popupPage.evaluate(() => {
      const moves: number[] = []
      Object.assign(window, { moves })
      chrome.tabs.onUpdated.addListener((_id, { groupId }) => {
        if (groupId !== undefined) moves.push(groupId)
      })
    })
    await page.goto(`${NO_RULE_2}weekly`)
    await page.goto(`${NO_RULE_2}daily`)
    await expect.poll(() => groupOf(`${NO_RULE_2}daily`)).toBeNull()

    const moves = await popupPage.evaluate(() => (window as unknown as { moves: number[] }).moves)
    expect(moves).toEqual([-1])
  })

  test("a tab stays on a page that keeps changing its title", async () => {
    await addCustomRule(popupPage, { name: "Chat", domains: ["title:Chat*"] })
    const page = await createTab(context, NO_RULE)
    const setTitle = (title: string) =>
      page.evaluate(newTitle => {
        document.title = newTitle
      }, title)
    await setTitle("Chat")
    await expect.poll(() => groupOf(NO_RULE)).toBe("Chat")

    await setTitle("Bob sent a message")
    // Tabs are handled in order, so once this one is filed, the other was too
    await createTab(context, IN_RULE)
    await expect.poll(() => groupOf(IN_RULE)).toBe("Reading")
    expect(await groupOf(NO_RULE)).toBe("Chat")

    await page.goto(NO_RULE_2)
    await expect.poll(() => groupOf(NO_RULE_2)).toBeNull()
  })
})
