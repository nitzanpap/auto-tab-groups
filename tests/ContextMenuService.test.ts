import type { MockInstance } from "vitest"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Browser } from "wxt/browser"
import type { CustomRule } from "../types"

/**
 * NOTE: vi.mock module interception does not work under Bun's runtime.
 * These tests use vi.spyOn on the actual singleton instances instead.
 */

import { contextMenuService } from "../services/ContextMenuService"
import { rulesService } from "../services/RulesService"

// Helper to create mock tabs with just the url property
function createMockTabs(urls: (string | undefined)[]): Browser.tabs.Tab[] {
  return urls.map(url => ({ url }) as unknown as Browser.tabs.Tab)
}

function createMockRule(overrides: Partial<CustomRule> = {}): CustomRule {
  return {
    id: "rule-1",
    name: "Shopping",
    domains: ["amazon.com", "ebay.com"],
    color: "blue",
    enabled: true,
    priority: 0,
    minimumTabs: 1,
    createdAt: "2025-01-01T00:00:00.000Z",
    ...overrides
  }
}

describe("ContextMenuService", () => {
  // biome-ignore lint/suspicious/noExplicitAny: vi.spyOn returns heterogeneous mock types
  type Spy = MockInstance<(...args: any[]) => any>
  let spyGetCustomRules: Spy
  let spyUpdateRule: Spy

  beforeEach(() => {
    spyGetCustomRules = vi.spyOn(rulesService, "getCustomRules").mockResolvedValue({})
    spyUpdateRule = vi.spyOn(rulesService, "updateRule").mockResolvedValue(true)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe("addDomainToRule", () => {
    it("should add a new domain to an existing rule", async () => {
      const rule = createMockRule()
      spyGetCustomRules.mockResolvedValue({ "rule-1": rule })
      spyUpdateRule.mockResolvedValue(true)

      const result = await contextMenuService.addDomainToRule("rule-1", "walmart.com")

      expect(result).toEqual({ success: true, alreadyExists: false })
      expect(spyUpdateRule).toHaveBeenCalledWith("rule-1", {
        name: "Shopping",
        domains: ["amazon.com", "ebay.com", "walmart.com"],
        color: "blue",
        enabled: true,
        priority: 0,
        minimumTabs: 1
      })
    })

    it("should return alreadyExists when domain is already in the rule", async () => {
      const rule = createMockRule()
      spyGetCustomRules.mockResolvedValue({ "rule-1": rule })

      const result = await contextMenuService.addDomainToRule("rule-1", "amazon.com")

      expect(result).toEqual({ success: true, alreadyExists: true })
      expect(spyUpdateRule).not.toHaveBeenCalled()
    })

    it("should match existing domains case-insensitively", async () => {
      const rule = createMockRule()
      spyGetCustomRules.mockResolvedValue({ "rule-1": rule })

      const result = await contextMenuService.addDomainToRule("rule-1", "Amazon.COM")

      expect(result).toEqual({ success: true, alreadyExists: true })
      expect(spyUpdateRule).not.toHaveBeenCalled()
    })

    it("should normalize domain to lowercase and trim whitespace", async () => {
      const rule = createMockRule()
      spyGetCustomRules.mockResolvedValue({ "rule-1": rule })
      spyUpdateRule.mockResolvedValue(true)

      const result = await contextMenuService.addDomainToRule("rule-1", "  Walmart.COM  ")

      expect(result).toEqual({ success: true, alreadyExists: false })
      expect(spyUpdateRule).toHaveBeenCalledWith(
        "rule-1",
        expect.objectContaining({
          domains: ["amazon.com", "ebay.com", "walmart.com"]
        })
      )
    })

    it("should return error when rule is not found", async () => {
      spyGetCustomRules.mockResolvedValue({})

      const result = await contextMenuService.addDomainToRule("nonexistent", "walmart.com")

      expect(result).toEqual({
        success: false,
        error: "Rule with ID nonexistent not found"
      })
      expect(spyUpdateRule).not.toHaveBeenCalled()
    })

    it("should return error when rulesService throws", async () => {
      spyGetCustomRules.mockRejectedValue(new Error("Storage read failed"))

      const result = await contextMenuService.addDomainToRule("rule-1", "walmart.com")

      expect(result).toEqual({
        success: false,
        error: "Storage read failed"
      })
    })

    it("should return error when updateRule throws", async () => {
      const rule = createMockRule()
      spyGetCustomRules.mockResolvedValue({ "rule-1": rule })
      spyUpdateRule.mockRejectedValue(new Error("Storage write failed"))

      const result = await contextMenuService.addDomainToRule("rule-1", "walmart.com")

      expect(result).toEqual({
        success: false,
        error: "Storage write failed"
      })
    })

    it("should not mutate the original rule domains array", async () => {
      const originalDomains = ["amazon.com", "ebay.com"]
      const rule = createMockRule({ domains: originalDomains })
      spyGetCustomRules.mockResolvedValue({ "rule-1": rule })
      spyUpdateRule.mockResolvedValue(true)

      await contextMenuService.addDomainToRule("rule-1", "walmart.com")

      expect(originalDomains).toEqual(["amazon.com", "ebay.com"])
    })

    it("should handle rule with empty domains array", async () => {
      const rule = createMockRule({ domains: [] })
      spyGetCustomRules.mockResolvedValue({ "rule-1": rule })
      spyUpdateRule.mockResolvedValue(true)

      const result = await contextMenuService.addDomainToRule("rule-1", "amazon.com")

      expect(result).toEqual({ success: true, alreadyExists: false })
      expect(spyUpdateRule).toHaveBeenCalledWith(
        "rule-1",
        expect.objectContaining({ domains: ["amazon.com"] })
      )
    })

    it("should handle non-Error exceptions gracefully", async () => {
      spyGetCustomRules.mockRejectedValue("string error")

      const result = await contextMenuService.addDomainToRule("rule-1", "walmart.com")

      expect(result).toEqual({
        success: false,
        error: "Unknown error"
      })
    })

    it("should preserve all rule properties when updating", async () => {
      const rule = createMockRule({
        name: "Custom Rule",
        color: "red",
        enabled: false,
        priority: 5,
        minimumTabs: 3
      })
      spyGetCustomRules.mockResolvedValue({ "rule-1": rule })
      spyUpdateRule.mockResolvedValue(true)

      await contextMenuService.addDomainToRule("rule-1", "walmart.com")

      expect(spyUpdateRule).toHaveBeenCalledWith("rule-1", {
        name: "Custom Rule",
        domains: ["amazon.com", "ebay.com", "walmart.com"],
        color: "red",
        enabled: false,
        priority: 5,
        minimumTabs: 3
      })
    })
  })

  describe("extractUniqueDomains", () => {
    it("should include websites whose name has no dot", () => {
      const tabs = createMockTabs(["http://intranet/", "chrome://settings/"])

      expect(contextMenuService.extractUniqueDomains(tabs)).toEqual(["intranet"])
    })

    it("should extract unique domains from tabs", () => {
      const tabs = createMockTabs([
        "https://amazon.com/product/123",
        "https://ebay.com/item/456",
        "https://amazon.com/cart"
      ])

      const domains = contextMenuService.extractUniqueDomains(tabs)

      expect(domains).toHaveLength(2)
      expect(domains).toContain("amazon.com")
      expect(domains).toContain("ebay.com")
    })

    it("should return sorted domains", () => {
      const tabs = createMockTabs(["https://zebra.com", "https://amazon.com", "https://ebay.com"])

      const domains = contextMenuService.extractUniqueDomains(tabs)

      expect(domains).toEqual(["amazon.com", "ebay.com", "zebra.com"])
    })

    it("should skip tabs without URLs", () => {
      const tabs = createMockTabs(["https://amazon.com", undefined, "", "https://ebay.com"])

      const domains = contextMenuService.extractUniqueDomains(tabs)

      expect(domains).toHaveLength(2)
      expect(domains).toContain("amazon.com")
      expect(domains).toContain("ebay.com")
    })

    it("should skip system URLs (chrome://, about:, etc)", () => {
      const tabs = createMockTabs([
        "https://amazon.com",
        "chrome://settings",
        "about:blank",
        "chrome-extension://abc123/popup.html",
        "https://ebay.com"
      ])

      const domains = contextMenuService.extractUniqueDomains(tabs)

      expect(domains).toHaveLength(2)
      expect(domains).toContain("amazon.com")
      expect(domains).toContain("ebay.com")
    })

    it("should handle subdomains by extracting base domain", () => {
      const tabs = createMockTabs([
        "https://www.amazon.com",
        "https://smile.amazon.com",
        "https://api.amazon.com"
      ])

      const domains = contextMenuService.extractUniqueDomains(tabs)

      expect(domains).toHaveLength(1)
      expect(domains).toContain("amazon.com")
    })

    it("should handle country code SLDs correctly", () => {
      const tabs = createMockTabs([
        "https://www.bbc.co.uk",
        "https://news.bbc.co.uk",
        "https://www.abc.com.au"
      ])

      const domains = contextMenuService.extractUniqueDomains(tabs)

      expect(domains).toHaveLength(2)
      expect(domains).toContain("bbc.co.uk")
      expect(domains).toContain("abc.com.au")
    })

    it("should return empty array for empty tabs array", () => {
      const domains = contextMenuService.extractUniqueDomains([])
      expect(domains).toEqual([])
    })

    it("should return empty array if all tabs have invalid URLs", () => {
      const tabs = createMockTabs(["chrome://settings", "about:blank", undefined])

      const domains = contextMenuService.extractUniqueDomains(tabs)

      expect(domains).toEqual([])
    })

    it("should handle mixed valid and invalid URLs", () => {
      const tabs = createMockTabs([
        "https://amazon.com",
        "not-a-valid-url",
        "https://ebay.com",
        "file:///local/path"
      ])

      const domains = contextMenuService.extractUniqueDomains(tabs)

      expect(domains).toHaveLength(2)
      expect(domains).toContain("amazon.com")
      expect(domains).toContain("ebay.com")
    })
  })

  describe("extractFullUrls", () => {
    it("should extract URL patterns from tabs (strips protocol)", () => {
      const tabs = createMockTabs([
        "https://amazon.com/product/123",
        "https://ebay.com/item/456",
        "https://amazon.com/cart"
      ])

      const urls = contextMenuService.extractFullUrls(tabs)

      expect(urls).toHaveLength(3)
      expect(urls).toContain("amazon.com/product/123")
      expect(urls).toContain("ebay.com/item/456")
      expect(urls).toContain("amazon.com/cart")
    })

    it("should use the article's address for Firefox's reader view", () => {
      const article = encodeURIComponent("https://amazon.com/story")
      const tabs = createMockTabs([
        `about:reader?url=${article}`,
        "about:reader?url=",
        "about:config"
      ])

      expect(contextMenuService.extractFullUrls(tabs)).toEqual(["amazon.com/story"])
    })

    it("should return sorted URL patterns", () => {
      const tabs = createMockTabs([
        "https://zebra.com/page",
        "https://amazon.com/product",
        "https://ebay.com/item"
      ])

      const urls = contextMenuService.extractFullUrls(tabs)

      expect(urls).toEqual(["amazon.com/product", "ebay.com/item", "zebra.com/page"])
    })

    it("should skip tabs without URLs", () => {
      const tabs = createMockTabs([
        "https://amazon.com/page",
        undefined,
        "",
        "https://ebay.com/item"
      ])

      const urls = contextMenuService.extractFullUrls(tabs)

      expect(urls).toHaveLength(2)
      expect(urls).toContain("amazon.com/page")
      expect(urls).toContain("ebay.com/item")
    })

    it("should skip system URLs (chrome://, about:, etc)", () => {
      const tabs = createMockTabs([
        "https://amazon.com/page",
        "chrome://settings",
        "about:blank",
        "chrome-extension://abc123/popup.html",
        "edge://settings",
        "moz-extension://xyz/popup.html",
        "https://ebay.com/item"
      ])

      const urls = contextMenuService.extractFullUrls(tabs)

      expect(urls).toHaveLength(2)
      expect(urls).toContain("amazon.com/page")
      expect(urls).toContain("ebay.com/item")
    })

    it("should preserve path, query params and fragments (without protocol)", () => {
      const tabs = createMockTabs([
        "https://example.com/search?q=test&page=1",
        "https://example.com/docs#section-2"
      ])

      const urls = contextMenuService.extractFullUrls(tabs)

      expect(urls).toHaveLength(2)
      expect(urls).toContain("example.com/search?q=test&page=1")
      expect(urls).toContain("example.com/docs#section-2")
    })

    it("should return empty array for empty tabs array", () => {
      const urls = contextMenuService.extractFullUrls([])
      expect(urls).toEqual([])
    })

    it("should return empty array if all tabs have system URLs", () => {
      const tabs = createMockTabs([
        "chrome://settings",
        "about:blank",
        "chrome-extension://abc/popup.html"
      ])

      const urls = contextMenuService.extractFullUrls(tabs)

      expect(urls).toEqual([])
    })

    it("should deduplicate identical URL patterns", () => {
      const tabs = createMockTabs([
        "https://amazon.com/page",
        "https://amazon.com/page",
        "https://ebay.com/item"
      ])

      const urls = contextMenuService.extractFullUrls(tabs)

      expect(urls).toHaveLength(2)
      expect(urls).toContain("amazon.com/page")
      expect(urls).toContain("ebay.com/item")
    })

    it("should handle http and https URLs the same way", () => {
      const tabs = createMockTabs(["http://example.com/page", "https://secure.example.com/page"])

      const urls = contextMenuService.extractFullUrls(tabs)

      expect(urls).toHaveLength(2)
      expect(urls).toContain("example.com/page")
      expect(urls).toContain("secure.example.com/page")
    })
  })
})
