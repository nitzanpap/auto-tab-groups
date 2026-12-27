import { afterEach, describe, expect, it, vi } from "vitest"
import { urlPatternMatcher } from "../utils/UrlPatternMatcher"

/**
 * A pattern's cost must not depend on who wrote it.
 *
 * Rules are not only typed into the editor — they import from a JSON file, so
 * a shared rules pack is untrusted input that becomes a matcher. Every pattern
 * type used to compile to a regex that backtracks exponentially: twenty
 * wildcards against a sixty-character URL took over a minute in a single
 * match, with the service worker blocked for all of it, on every tab update.
 */
describe("Pattern safety", () => {
  const HOSTILE = "*a".repeat(20)
  const url = `https://example.com/${"a".repeat(60)}X`
  const BUDGET_MS = 100

  afterEach(() => {
    vi.restoreAllMocks()
  })

  function timed(fn: () => unknown): number {
    const started = performance.now()
    fn()
    return performance.now() - started
  }

  describe("wildcard patterns", () => {
    it("should match a hostile path pattern quickly", () => {
      const elapsed = timed(() => urlPatternMatcher.match(url, `example.com/${HOSTILE}b`))
      expect(elapsed).toBeLessThan(BUDGET_MS)
    })

    it("should match a hostile domain pattern quickly", () => {
      const elapsed = timed(() =>
        urlPatternMatcher.match(`https://${"a".repeat(50)}X.com/x`, `${HOSTILE}b.com`)
      )
      expect(elapsed).toBeLessThan(BUDGET_MS)
    })

    it("should match a hostile title pattern quickly", () => {
      const elapsed = timed(() =>
        urlPatternMatcher.match(url, `title:${HOSTILE}b`, { title: `${"a".repeat(60)}X` })
      )
      expect(elapsed).toBeLessThan(BUDGET_MS)
    })

    it("should stay quick on a hostile ** pattern", () => {
      const elapsed = timed(() =>
        urlPatternMatcher.match(`https://${"a".repeat(50)}X.com/x`, `${HOSTILE}**b.com`)
      )
      expect(elapsed).toBeLessThan(BUDGET_MS)
    })

    it("should stay quick on a hostile ** path, however long the URL", () => {
      // Each half nearly matches at every position, from both ends
      const run = "a".repeat(230)
      const path = `${"a".repeat(4000)}b/b${"a".repeat(4000)}`
      const elapsed = timed(() =>
        urlPatternMatcher.match(`https://example.com/${path}`, `example.com/*${run}b**b${run}*`)
      )
      expect(elapsed).toBeLessThan(BUDGET_MS)
    })

    it("should still match the patterns people actually write", () => {
      expect(
        urlPatternMatcher.match("https://docs.google.com/forms", "*.google.com/forms").matched
      ).toBe(true)
      expect(
        urlPatternMatcher.match("https://site.com/a/b/admin", "site.com/**/admin").matched
      ).toBe(true)
      expect(urlPatternMatcher.match("https://site.com/api/v2", "site.com/api/*").matched).toBe(
        true
      )
      expect(urlPatternMatcher.match("https://site.com/other", "site.com/api/*").matched).toBe(
        false
      )
    })
  })

  describe("extraction patterns", () => {
    it("should refuse a pattern with too many wildcards", () => {
      const result = urlPatternMatcher.validatePattern(`example.com/${HOSTILE}{id}b`)

      expect(result.isValid).toBe(false)
      expect(result.error).toContain("too many wildcards")
    })

    it("should keep accepting the patterns people actually write", () => {
      for (const pattern of [
        "*.reddit.com/r/{subreddit}/comments/*",
        "site.com/?ticket={ticket}",
        "app.io/directory/#/{section}"
      ]) {
        expect(urlPatternMatcher.validatePattern(pattern).isValid).toBe(true)
      }
    })

    it("should stay quick at the limit", () => {
      const atLimit = `example.com/${"*a".repeat(3)}{id}b`
      expect(urlPatternMatcher.validatePattern(atLimit).isValid).toBe(true)
      expect(timed(() => urlPatternMatcher.match(url, atLimit))).toBeLessThan(BUDGET_MS)
    })

    // One match tries each part of a host with each part of the address after it
    it("should stay quick on a long host and path together", () => {
      const huge = `https://${"a.".repeat(120)}example.com/${"a".repeat(200_000)}?q=1#h`
      const options = { allowAutoSubdomain: true }
      expect(
        timed(() => urlPatternMatcher.match(huge, "github.com/{owner}/{repo}", options))
      ).toBeLessThan(500)
    })

    it("should stay quick at the limit, however long the URL", () => {
      const long = `https://example.com/${"a-".repeat(1000)}`
      expect(timed(() => urlPatternMatcher.match(long, "example.com/*-*-*-{id}x"))).toBeLessThan(
        BUDGET_MS
      )
    })
  })

  describe("regex patterns", () => {
    it.each([
      ["a repeat inside a repeat", "/(a+)+$/"],
      ["the same behind fixed text", "/example\\.com\\/(\\w+)+$/"],
      ["alternatives that overlap", "/^example\\.com\\/(a|a)+$/"],
      ["many optional parts", `/example\\.com\\/${"a?".repeat(60)}q/`],
      ["many wildcards", `/example\\.com\\/${".*".repeat(20)}q/`]
    ])("should accept and quickly match a regex with %s", (_, pattern) => {
      expect(urlPatternMatcher.validatePattern(pattern).isValid).toBe(true)
      expect(
        timed(() => expect(urlPatternMatcher.match(`${url}!-`, pattern).matched).toBe(false))
      ).toBeLessThan(BUDGET_MS)
    })

    it.each([
      ["one huge count", "/(?:a?){99999999}/"],
      ["counts inside counts", "/(?:(?:(?:a?){30}){30}){30}b/"],
      ["a repeated group of many parts", `/(?:${"(|a)".repeat(80)}){1000}b/`]
    ])("should refuse %s, and not take long over it", (_, pattern) => {
      const elapsed = timed(() => {
        const result = urlPatternMatcher.validatePattern(pattern)
        expect(result.isValid).toBe(false)
        expect(result.error).toContain("repeat counts")
      })
      expect(elapsed).toBeLessThan(500)
    })

    it.each([
      "/([0-9a-f]{8})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{12})/",
      "/(\\d{1,3}\\.){3}\\d{1,3}/",
      "/\\/([a-f0-9]{2}){32}$/",
      "/(.*)-(.*)-(.*)-(.*)\\.aws\\.com/",
      "/^(?:[a-z0-9]{2,}\\.)+site\\.com\\/([A-Z]{2,5}-\\d{1,6})/",
      "/^(?:[^/]+\\.)*example\\.com/"
    ])("should accept a sensible regex: %s", pattern => {
      expect(urlPatternMatcher.validatePattern(pattern)).toMatchObject({ isValid: true })
    })

    it("should give an empty value for a group that took no part", () => {
      const { extractedValues } = urlPatternMatcher.match("https://b.com/", "/(a)|(b)/")

      expect(extractedValues).toEqual({ group1: "", group2: "b" })
    })

    it("should accept a regex that behaves", () => {
      const pattern = "/ab_channel=([a-z0-9]+)/"

      expect(urlPatternMatcher.validatePattern(pattern).isValid).toBe(true)
      expect(
        urlPatternMatcher.match("https://youtube.com/watch?ab_channel=barely", pattern).groupName
      ).toBe("barely")
    })

    // Nothing but trying can tell, so it is accepted, tried once and then left out
    it("should leave out a regex that is too much work on a short URL", () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
      const patterns = Array.from({ length: 50 }, (_, i) => `/(a*)*(a*)*(a*)*\\1\\2\\3!${i}/`)
      const matchAll = () => patterns.map(pattern => urlPatternMatcher.match(url, pattern).matched)

      expect(matchAll()).not.toContain(true)
      expect(warn).toHaveBeenCalledTimes(50)
      expect(timed(matchAll)).toBeLessThan(BUDGET_MS)
      expect(warn).toHaveBeenCalledTimes(50)
    })

    // Every rule is tried twice for each tab, and again whenever the tab changes
    it("should not repeat what was too much work on the same long URL", () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
      const long = `https://example.com/${"a".repeat(2000)}`
      const patterns = Array.from({ length: 50 }, (_, i) => `/(a*)*(a*)*(a*)*\\1\\2\\3!${i}$/`)
      const matchAll = (on: string) => patterns.map(p => urlPatternMatcher.match(on, p).matched)

      expect(matchAll(long)).not.toContain(true)
      expect(timed(() => matchAll(long))).toBeLessThan(20)

      // Only that URL, since on a long one the regex isn't to blame
      expect(warn).not.toHaveBeenCalled()
      expect(urlPatternMatcher.match("https://example.com/!7", patterns[7]).matched).toBe(true)
    })

    it("should not blame a sensible regex for a huge URL", () => {
      const pattern = "/([\\w-]+)\\.atlassian\\.net\\/browse\\/([A-Z]+)-\\d+/"

      urlPatternMatcher.match(`https://example.org/${"aB3dE5gH-".repeat(100_000)}?q=1#h`, pattern)

      expect(
        urlPatternMatcher.match("https://acme.atlassian.net/browse/ABC-12", pattern).groupName
      ).toBe("acme")
    })

    // These take more work than most, though they are nothing out of the ordinary
    it.each([
      ["/([\\w-]+).*[?&]id=\\1/", "https://a.com/shop?id=shop"],
      ["/(\\w{2,}).*\\1$/", "https://a.com/shop/shop"],
      ["/(?!.*(login|logout))app/", "https://app.com/"],
      ["/(?=.*(ticket-\\d+))/", "https://a.com/ticket-1"],
      ["/.{1,1000}ticket=(\\d+)/", "https://a.com/?ticket=1"],
      ["/(\\w+)\\/.*\\/\\1/", "https://a.com/x/y/x"]
    ])("should not blame a sensible regex for a longish URL: %s", (pattern, matching) => {
      const words = Array.from({ length: 200 }, (_, i) => `${i}items-${i}category`).join("-")
      for (const length of [75, 100, 150, 200, 400, 800, 1200, 2000]) {
        urlPatternMatcher.match(`https://www.example.org/shop/${words}`.slice(0, length), pattern)
      }

      expect(urlPatternMatcher.match(matching, pattern).matched).toBe(true)
    })

    it("should say so when a saved regex can't be used", () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
      const pattern = "/(?:(?:(?:a?){30}){30}){30}/"

      expect(urlPatternMatcher.match(url, pattern).matched).toBe(false)
      expect(urlPatternMatcher.match(url, pattern).matched).toBe(false)
      expect(warn).toHaveBeenCalledTimes(1)
    })

    it("should not blame a regex for a tab without a real URL", () => {
      expect(urlPatternMatcher.match("not a url", "/example/").matched).toBe(false)
      expect(urlPatternMatcher.match("https://example.com/", "/example/").matched).toBe(true)
    })
  })
})
