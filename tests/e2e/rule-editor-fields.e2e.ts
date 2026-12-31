/**
 * E2E Tests: Rule Editor Priority & Minimum Tabs Fields
 *
 * Drives the real rule editor form (rules-modal.html) rather than the message
 * API, so the DOM wiring is actually exercised:
 * - Creating a rule persists priority and the per-rule minimum
 * - Editing a rule loads both fields back into the form
 * - Clearing the minimum restores the global setting
 * - Blacklist mode hides the minimum-tabs field
 * - Patterns that can't match are pointed out, without blocking the save
 * - A regex is saved as typed, and a backup is restored with every setting
 * - A regex that is slow on some addresses doesn't stop the extension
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
  ungroupAllTabs,
  waitForGroup
} from "./helpers/extension-helpers"

let context: BrowserContext
let extensionId: string
let popupPage: Page

interface StoredRule {
  id: string
  name: string
  domains: string[]
  isBlacklist?: boolean
  priority?: number
  minimumTabs?: number
}

async function deleteAllRules(page: Page): Promise<void> {
  const rules = await getCustomRules(page)
  for (const ruleId of Object.keys(rules)) {
    await deleteCustomRule(page, ruleId)
  }
}

async function openRuleEditor(query = ""): Promise<Page> {
  const page = await context.newPage()
  await page.goto(`chrome-extension://${extensionId}/rules-modal.html${query}`)
  await page.waitForLoadState("domcontentloaded")
  return page
}

/** Reads rules straight from storage, so it works after the editor closes itself */
async function readRules(): Promise<Record<string, StoredRule>> {
  const rules = await getCustomRules(popupPage)
  return rules as unknown as Record<string, StoredRule>
}

async function findRule(name: string): Promise<StoredRule | undefined> {
  return Object.values(await readRules()).find(rule => rule.name === name)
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
  await deleteAllRules(popupPage)
})

test.afterEach(async () => {
  if (popupPage && !popupPage.isClosed()) {
    await deleteAllRules(popupPage)
    await popupPage.close()
  }
  await closeTestTabs(context)
})

test.describe("Rule editor - priority and minimum tabs", () => {
  test("defaults priority to 1 and leaves the minimum empty", async () => {
    const editor = await openRuleEditor()

    await expect(editor.locator("#rulePriority")).toHaveValue("1")
    await expect(editor.locator("#ruleMinimumTabs")).toHaveValue("")

    await editor.close()
  })

  test("saves both fields when creating a rule", async () => {
    const editor = await openRuleEditor()

    await editor.locator("#ruleName").fill("Docs")
    await editor.locator("#rulePatterns").fill("docs.google.com")
    await editor.locator("#rulePriority").fill("7")
    await editor.locator("#ruleMinimumTabs").fill("3")
    await editor.locator("#saveButton").click()
    await popupPage.waitForTimeout(500)

    const rule = await findRule("Docs")
    expect(rule?.priority).toBe(7)
    expect(rule?.minimumTabs).toBe(3)
  })

  test("loads both fields back when editing a rule", async () => {
    const create = await openRuleEditor()
    await create.locator("#ruleName").fill("Docs")
    await create.locator("#rulePatterns").fill("docs.google.com")
    await create.locator("#rulePriority").fill("7")
    await create.locator("#ruleMinimumTabs").fill("3")
    await create.locator("#saveButton").click()
    await popupPage.waitForTimeout(500)

    const rule = await findRule("Docs")
    const editor = await openRuleEditor(`?edit=true&ruleId=${rule?.id}`)

    await expect(editor.locator("#rulePriority")).toHaveValue("7")
    await expect(editor.locator("#ruleMinimumTabs")).toHaveValue("3")

    await editor.close()
  })

  test("clearing the minimum removes the per-rule override", async () => {
    const create = await openRuleEditor()
    await create.locator("#ruleName").fill("Docs")
    await create.locator("#rulePatterns").fill("docs.google.com")
    await create.locator("#ruleMinimumTabs").fill("3")
    await create.locator("#saveButton").click()
    await popupPage.waitForTimeout(500)

    const rule = await findRule("Docs")
    expect(rule?.minimumTabs).toBe(3)

    const editor = await openRuleEditor(`?edit=true&ruleId=${rule?.id}`)
    await editor.locator("#ruleMinimumTabs").fill("")
    await editor.locator("#saveButton").click()
    await popupPage.waitForTimeout(500)

    const updated = await findRule("Docs")
    expect(updated?.minimumTabs).toBeUndefined()
  })

  test("hides the minimum-tabs field for blacklist rules but keeps priority", async () => {
    const editor = await openRuleEditor("?blacklist=true")

    await expect(editor.locator("#minimumTabsField")).toBeHidden()
    await expect(editor.locator("#rulePriority")).toBeVisible()

    await editor.close()
  })
})

test.describe("What a saved rule keeps", () => {
  const REGEX = "/example\\.com\\/(\\S+-\\d{1,3})/"

  test("a regex works as typed in the editor, and is shown that way again", async () => {
    const editor = await openRuleEditor()
    await editor.locator("#ruleName").fill("Pages")
    await editor.locator("#rulePatterns").fill(REGEX)
    await editor.locator("#saveButton").click()
    await expect.poll(async () => (await findRule("Pages"))?.domains).toEqual([REGEX])

    await enableAutoGroup(popupPage)
    await createTab(context, "https://example.com/Ticket-7")
    await waitForGroup(popupPage, "Ticket-7")

    const rule = await findRule("Pages")
    const reopened = await openRuleEditor(`?edit=true&ruleId=${rule?.id}`)
    await expect(reopened.locator("#rulePatterns")).toHaveValue(REGEX)
    await reopened.close()
  })

  // The browser's own regex engine would work on this address for hours, and the
  // extension couldn't do anything else meanwhile
  test("a regex that is slow on some addresses doesn't stop the extension", async () => {
    const slowRegex = "/example\\.com\\/(\\w+)+$/"
    const editor = await openRuleEditor()
    await editor.locator("#ruleName").fill("Slow")
    await editor.locator("#rulePatterns").fill(slowRegex)
    await editor.locator("#saveButton").click()
    await expect.poll(async () => (await findRule("Slow"))?.domains).toEqual([slowRegex])

    await enableAutoGroup(popupPage)
    await createTab(context, `https://example.com/${"a".repeat(60)}!`)
    await waitForGroup(popupPage, "Example")
    await createTab(context, "https://example.com/word")
    await waitForGroup(popupPage, "word")
  })

  test("a backup is restored with every setting, without its damaged rule", async () => {
    const backup = {
      version: "1.0",
      rules: {
        "rule-a": { name: "Pages", domains: [REGEX], priority: 7, minimumTabs: 3 },
        "rule-b": { name: "", domains: ["example.org"], isBlacklist: true },
        "rule-c": null
      }
    }
    const page = await context.newPage()
    await page.goto(`chrome-extension://${extensionId}/import-rules.html`)
    await page.locator('input[type="file"]').setInputFiles({
      name: "backup.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(backup))
    })

    // Two valid, the blacklist rule without a name included, and one invalid
    await expect(page.locator("#previewStats .stat-value")).toHaveText(["2", "1"])
    await page.locator("#importButton").click()

    await expect.poll(async () => Object.keys(await readRules()).length).toBe(2)
    const rules = await readRules()
    expect(rules["rule-a"]).toMatchObject(backup.rules["rule-a"])
    expect(rules["rule-b"]).toMatchObject(backup.rules["rule-b"])
  })
})

test.describe("Rule editor - patterns that can't match", () => {
  test("points one out while typing, and still saves it", async () => {
    const editor = await openRuleEditor()
    const feedback = editor.locator("#patternFeedback")

    await editor.locator("#ruleName").fill("Videos")
    await editor.locator("#rulePatterns").fill("github.com\n*youtube*")
    await expect(feedback).toHaveClass(/warning/)
    await expect(feedback).toContainText("/youtube/")

    await editor.locator("#rulePatterns").fill("github.com\n/youtube/")
    await expect(feedback).toHaveClass(/success/)

    await editor.locator("#rulePatterns").fill("*youtube*")
    await expect(feedback).toHaveClass(/warning/)
    await editor.locator("#saveButton").click()
    await expect.poll(async () => (await findRule("Videos"))?.domains).toEqual(["*youtube*"])
  })

  test("points out one that was saved before", async () => {
    await addCustomRule(popupPage, { name: "Old", domains: [".*teststring.*"], color: "blue" })
    const rule = await findRule("Old")

    const editor = await openRuleEditor(`?edit=true&ruleId=${rule?.id}`)

    await expect(editor.locator("#patternFeedback")).toHaveClass(/warning/)
    await expect(editor.locator("#patternFeedback")).toContainText("/teststring/")
    await editor.close()
  })
})
