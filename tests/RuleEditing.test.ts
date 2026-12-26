import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { tabGroupState } from "../services/TabGroupState"
import type { CustomRule } from "../types"
import { DEFAULT_STATE } from "../types/storage"

vi.mock("../utils/storage", () => ({
  saveAllStorage: vi.fn().mockResolvedValue(undefined),
  getGroupColor: vi.fn().mockResolvedValue(null),
  updateGroupColor: vi.fn().mockResolvedValue(undefined),
  groupColorMapping: {
    getValue: vi.fn().mockResolvedValue({})
  }
}))

import { rulesService } from "../services/RulesService"

/**
 * Tests for editing the per-rule priority and minimum tabs fields exposed by
 * the rule editor.
 */
describe("Rule editing - priority and minimum tabs", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    tabGroupState.updateFromStorage(DEFAULT_STATE)
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  function seedRule(overrides: Partial<CustomRule> = {}): string {
    const rule: CustomRule = {
      id: "rule-1",
      name: "Docs",
      domains: ["docs.google.com"],
      color: "blue",
      enabled: true,
      priority: 1,
      createdAt: "2026-01-01T00:00:00.000Z",
      ...overrides
    }
    tabGroupState.updateFromStorage({ ...DEFAULT_STATE, customRules: { "rule-1": rule } })
    return "rule-1"
  }

  const stored = (ruleId: string) => tabGroupState.getCustomRulesObject()[ruleId]

  describe("addRule", () => {
    it("should persist a priority and a per-rule minimum", async () => {
      const ruleId = await rulesService.addRule({
        name: "Docs",
        domains: ["docs.google.com"],
        priority: 7,
        minimumTabs: 3
      })

      expect(stored(ruleId).priority).toBe(7)
      expect(stored(ruleId).minimumTabs).toBe(3)
    })

    it("should default priority to 1 when not supplied", async () => {
      const ruleId = await rulesService.addRule({ name: "Docs", domains: ["docs.google.com"] })

      expect(stored(ruleId).priority).toBe(1)
    })

    it("should store null minimum tabs as no override", async () => {
      const ruleId = await rulesService.addRule({
        name: "Docs",
        domains: ["docs.google.com"],
        minimumTabs: null
      })

      expect(stored(ruleId).minimumTabs).toBeUndefined()
    })

    it("should reject an out-of-range minimum", async () => {
      await expect(
        rulesService.addRule({ name: "Docs", domains: ["docs.google.com"], minimumTabs: 99 })
      ).rejects.toThrow(/Minimum tabs/)
    })
  })

  describe("updateRule", () => {
    it("should update the priority", async () => {
      const ruleId = seedRule({ priority: 1 })

      await rulesService.updateRule(ruleId, {
        name: "Docs",
        domains: ["docs.google.com"],
        priority: 5
      })

      expect(stored(ruleId).priority).toBe(5)
    })

    it("should set a per-rule minimum", async () => {
      const ruleId = seedRule()

      await rulesService.updateRule(ruleId, {
        name: "Docs",
        domains: ["docs.google.com"],
        minimumTabs: 4
      })

      expect(stored(ruleId).minimumTabs).toBe(4)
    })

    it("should clear the per-rule minimum when given null", async () => {
      const ruleId = seedRule({ minimumTabs: 4 })

      await rulesService.updateRule(ruleId, {
        name: "Docs",
        domains: ["docs.google.com"],
        minimumTabs: null
      })

      expect(stored(ruleId).minimumTabs).toBeUndefined()
    })

    it("should keep the existing minimum when the field is not supplied", async () => {
      const ruleId = seedRule({ minimumTabs: 4 })

      await rulesService.updateRule(ruleId, { name: "Docs", domains: ["docs.google.com"] })

      expect(stored(ruleId).minimumTabs).toBe(4)
    })
  })

  describe("effective minimum tabs", () => {
    it("should fall back to the global setting once the override is cleared", async () => {
      const { tabGroupService } = await import("../services/TabGroupService")
      const ruleId = seedRule({ minimumTabs: 4 })
      tabGroupState.minimumTabsForGroup = 2

      expect(tabGroupService.getEffectiveMinimumTabs(stored(ruleId))).toBe(4)

      await rulesService.updateRule(ruleId, {
        name: "Docs",
        domains: ["docs.google.com"],
        minimumTabs: null
      })

      expect(tabGroupService.getEffectiveMinimumTabs(stored(ruleId))).toBe(2)
    })
  })
})

describe("Empty rule imports", () => {
  beforeEach(() => {
    tabGroupState.updateFromStorage(DEFAULT_STATE)
  })

  it("clears and persists rules when replacing with an empty export", async () => {
    await rulesService.addRule({ name: "Docs", domains: ["docs.google.com"] })
    const result = await rulesService.importRules('{"version":"1.0","rules":{}}', true)
    expect(result).toMatchObject({ success: true, imported: 0, replacedExisting: true })
    expect(await rulesService.getCustomRules()).toEqual({})
    const { saveAllStorage } = await import("../utils/storage")
    expect(saveAllStorage).toHaveBeenLastCalledWith({ customRules: {} })
  })

  it.each([
    '{"rules":{}}',
    '{"rules":[]}',
    '{"rules":null}',
    '{"rules":{"bad":{}}}'
  ])("preserves existing rules for an empty merge or invalid replacement: %s", async json => {
    const id = await rulesService.addRule({ name: "Docs", domains: ["docs.google.com"] })
    const result = await rulesService.importRules(json, json !== '{"rules":{}}')
    expect(result.success).toBe(false)
    expect((await rulesService.getCustomRules())[id]).toBeDefined()
  })
})

describe("What a rule keeps when it is saved", () => {
  beforeEach(() => {
    tabGroupState.updateFromStorage(DEFAULT_STATE)
  })

  const savedRules = () => Object.values(tabGroupState.getCustomRulesObject())
  const importOne = (rule: object) =>
    rulesService.importRules(JSON.stringify({ rules: { "rule-1": rule } }))

  /** Every way a rule's patterns get saved */
  const ways: [string, (domains: string[]) => Promise<unknown>][] = [
    ["added", domains => rulesService.addRule({ name: "Docs", domains })],
    [
      "edited",
      async domains => {
        const id = await rulesService.addRule({ name: "Docs", domains: ["example.com"] })
        await rulesService.updateRule(id, { name: "Docs", domains })
      }
    ],
    ["imported", domains => importOne({ name: "Docs", domains })]
  ]

  // Case carries meaning in a regex: \S is the opposite of \s
  it.each(ways)("should keep a regex exactly as typed when %s", async (_, save) => {
    const patterns = ["/site\\.com\\/(\\S+)/", "!/site\\.com\\/\\D{2,4}$/"]

    await save(patterns)

    expect(savedRules()[0].domains).toEqual(patterns)
  })

  it.each(ways)("should still lowercase other patterns when %s", async (_, save) => {
    await save([" Docs.Google.COM ", "GitHub.com/{Owner}/*", "Title:Inbox", "!Mail.Google.com"])

    expect(savedRules()[0].domains).toEqual([
      "docs.google.com",
      "github.com/{owner}/*",
      "title:inbox",
      "!mail.google.com"
    ])
  })

  it("should name the group after what a saved regex captures", async () => {
    await rulesService.addRule({ name: "Tickets", domains: ["/site\\.com\\/(\\S+)/"] })

    const rule = await rulesService.findMatchingRule("https://site.com/VZ-01")

    expect(rule?.effectiveGroupName).toBe("VZ-01")
  })

  const RULE_WITH_EVERYTHING = {
    name: "Tickets",
    domains: ["/site\\.com\\/(\\S+)/", "example.com"],
    color: "red" as const,
    enabled: false,
    priority: 7,
    minimumTabs: 3
  }

  it.each([
    ["a rule", RULE_WITH_EVERYTHING],
    ["a blacklist rule, which has no name", { name: "", domains: ["a.com"], isBlacklist: true }]
  ])("should restore every setting of %s from an export", async (_, ruleData) => {
    await rulesService.addRule(ruleData)
    const before = tabGroupState.getCustomRulesObject()
    const json = await rulesService.exportRules()
    tabGroupState.updateFromStorage(DEFAULT_STATE)

    const result = await rulesService.importRules(json, true)

    expect(result.imported).toBe(1)
    expect(tabGroupState.getCustomRulesObject()).toEqual(before)
  })

  it("should import a minimum that an edited file has as text", async () => {
    await importOne({ name: "Docs", domains: ["docs.google.com"], minimumTabs: "3" })

    expect(savedRules()[0].minimumTabs).toBe(3)
  })

  // A file edited by hand, or made by someone else, can hold anything
  it.each([
    ["that is null", null],
    ["that is text", "docs.google.com"],
    ["with a name that is a number", { name: 5, domains: ["a.com"] }],
    ["with a blacklist name that is a number", { name: 5, domains: ["a.com"], isBlacklist: true }],
    ["with a priority that is a word", { name: "Bad", domains: ["a.com"], priority: "high" }],
    ["with isBlacklist as text", { name: "Bad", domains: ["a.com"], isBlacklist: "true" }],
    ["with enabled as text", { name: "Bad", domains: ["a.com"], enabled: "false" }]
  ])("should skip a rule %s and import the rest", async (_, bad) => {
    const good = { name: "Docs", domains: ["docs.google.com"] }

    const result = await rulesService.importRules(JSON.stringify({ rules: { bad, good } }))

    expect(result).toMatchObject({ success: true, imported: 1, skipped: 1 })
    expect(savedRules().map(rule => rule.name)).toEqual(["Docs"])
  })

  it.each([
    ["7", 7],
    [-1, -1],
    [null, 1]
  ])("should import a priority of %j as %i", async (priority, expected) => {
    await importOne({ name: "Docs", domains: ["docs.google.com"], priority })

    expect(savedRules()[0].priority).toBe(expected)
  })

  it.each([0, 11, "many"])("should not import a rule with a minimum of %s", async minimumTabs => {
    const result = await importOne({ name: "Docs", domains: ["docs.google.com"], minimumTabs })

    expect(result.success).toBe(false)
    expect(savedRules()).toEqual([])
  })
})
