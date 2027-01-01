import { describe, expect, it } from "vitest"
import { getPatternWarnings } from "../utils/PatternWarnings"
import { urlPatternMatcher } from "../utils/UrlPatternMatcher"

const warningFor = (pattern: string) => getPatternWarnings([pattern])[0] ?? null

describe("getPatternWarnings", () => {
  describe("patterns that can't match what they were meant for", () => {
    // From the feedback form: a regex without its slashes, and "*" as "contains"
    const mistakes = [
      [".*teststring.*", "/teststring/"],
      ["*ufabc*", "/ufabc/"],
      [".ufabc.", "/ufabc/"],
      ["**ufabc**", "/ufabc/"],
      ["**.ufabc.**", "/ufabc/"],
      ["*YouTube*", "/youtube/"],
      ["youtube*", "/youtube/"],
      ["youtube**", "/youtube/"],
      ["www.youtube*", "Use /www\\.youtube/"],
      ["mail.google*/inbox", "Use /mail\\.google/"],
      ["*mail.google.com*", "Use /mail\\.google\\.com/"],
      ["youtube.", "Use /youtube/"],
      ["www.youtube.", "Use /www\\.youtube/"],
      ["192.168.1.", "Use /192\\.168\\.1/"],
      [".192.168.1", "Use /192\\.168\\.1/"],
      ["*youtube.com*", "/youtube\\.com/"],
      ["*youtube.com", "youtube.com for"],
      [".youtube.com", "youtube.com for"],
      ["youtube", "youtube.com"],
      ["youtube/watch", "youtube.com"],
      ["youtube..com", "dot"],
      ["https://github.com/{org}", 'Leave out "https://"'],
      ["/^https:\\/\\/github\\.com/", 'Leave out "https://"'],
      ["/^https?:\\/\\/github\\.com/", 'Leave out "https://"'],
      ["/^(http|https):\\/\\/github\\.com/", 'Leave out "https://"'],
      ["/^(?:http|https):\\/\\/github\\.com/", 'Leave out "https://"'],
      ["/youtube\\.com$/", "\\/ instead"],
      ["/github\\.com$/i", "\\/ instead"],
      ["/example\\.org$/", "\\/ instead"],
      ["/^(www\\.)?github\\.com$/", "\\/ instead"],
      ["/localhost:3000/", "without the slashes"],
      ["/^example\\.com:8080\\/app/", "without the slashes"],
      ["localhost:3000/{app}", "port"],
      ["?ab_channel={channel}", "Start with the domain"],
      ["{site}", "without a dot"],
      ["you*be", "without a dot"],
      ["192.168.*", "192.168.*.*"],
      ["192.168.1", "192.168.1.*"],
      ["192.168.1.x", "192.168.1.*"],
      ["192.168.1*", "192.168.1*.*"],
      ["10.*", "10.*.*.*"],
      ["192.168.1.0/24", "192.168.1.*"],
      ["192.168.0.0/16", "192.168.*.*"],
      ["10.0.0.0/8", "10.*.*.*"],
      ["172.16.0.0/12", "Use * for a range"],
      ["example.com/a/**/c/**", '"**" works only once'],
      ["example.com/a/b c", "%20"],
      ["he.wikipedia.org/wiki/ישראל", "%20"],
      ["192.168.1.300", "any address"]
    ]

    it.each(mistakes)("should warn about %s", (pattern, hint) => {
      expect(urlPatternMatcher.validatePattern(pattern).isValid).toBe(true)

      expect(warningFor(pattern)).toContain(`"${pattern}"`)
      expect(warningFor(pattern)).toContain(hint)
    })

    it("should only suggest patterns that need no warning themselves", () => {
      const suggested = mistakes.flatMap(([pattern = ""]) =>
        [...(warningFor(pattern) ?? "").matchAll(/(?:Use|or|such as) ([^ ]*[./][^ ]*)/g)].map(
          ([, suggestion = ""]) => suggestion
        )
      )

      expect(suggested.length).toBeGreaterThan(25)
      for (const pattern of suggested) {
        expect(urlPatternMatcher.validatePattern(pattern)).toMatchObject({ isValid: true })
        expect(warningFor(pattern)).toBeNull()
      }
    })

    it.each([
      ["*youtube.com*", "https://a.b.youtube.com/x"],
      ["*youtube.com", "https://www.youtube.com/"],
      ["www.youtube*", "https://www.youtube.co.uk/"],
      ["192.168.1.", "http://192.168.1.5/"],
      ["192.168.1.x", "http://192.168.1.5/"],
      ["10.0.0.0/8", "http://10.1.2.3/"]
    ])("should suggest something for %s that matches %s", (pattern, url) => {
      const suggestion = warningFor(pattern)?.match(/(?:Use|such as) ([^ ]*\.[^ ]*)/)?.[1] ?? ""

      expect(urlPatternMatcher.match(url, suggestion, { allowAutoSubdomain: true }).matched).toBe(
        true
      )
    })

    it("should say to keep the exclusion mark", () => {
      expect(warningFor("!*youtube*")).toContain('Keep the "!"')
      expect(warningFor("*youtube*")).not.toContain('Keep the "!"')
    })
  })

  describe("patterns that work", () => {
    it.each([
      "google.com",
      "GitHub.com",
      "*.google.com",
      "docs.google.com/forms",
      "google.**/forms",
      "*.google.**",
      "*.google.*",
      "google.*",
      "site.com/**/admin",
      "github.com/**/issues",
      "github.com/*/*/issues/**",
      "console.cloud.google.com/**",
      "*",
      "**",
      "*.*",
      "*.com",
      "**.com",
      "*:3000",
      "*:*",
      "localhost",
      "localhost:3000/api",
      "localhost:*/api",
      "example.com:80",
      "*.example.com:443",
      "intranet:8080",
      "nas:*",
      "10.0.0.7:8080",
      "192.168.1.*",
      "192.168.**",
      "192.*.1.5",
      "*.*.*.*",
      "360.*",
      "123.com",
      "10.0.0.5/24",
      "*-staging.example.com",
      "*admin.example.com",
      "mail.google.com*",
      "prefix-*.suffix.com",
      "xn--mnchen-3ya.de",
      "site.com/?ticket=VZ01",
      "domain.cz/?ticket={ticket}",
      "youtube.com?ab_channel=BarelySociable",
      "youtube.com/watch?*ab_channel=x",
      "apps.example.com/directory/#/admin/*",
      "app.io/directory/#/{section}",
      "en.wikipedia.org/wiki/Foo_(bar)",
      "he.wikipedia.org/wiki/%D7%99%D7%A9",
      "{accountId}-*.{region}.console.aws.amazon.com",
      "{subdomain}.example.com",
      "{team:segment:dash}",
      "youtube.com/watch?",
      "app.io/#",
      "www.{shard}1",
      "192.168.{room}.1",
      "github.com/{org}",
      "web.archive.org/web/2024/https://example.com/",
      "example.com/login?next=https://example.com/home",
      "example.com/{page}?next=https://example.com/",
      "/teststring/",
      "/\\.pdf$/",
      "/item:1234567/",
      "/issue:123/",
      "/a.b:1/",
      "/next=.*example\\.com$/",
      "/\\/sites\\/example\\.com$/",
      "/^example\\.com\\/$/",
      "/example\\.com\\/at\\/12:30/",
      "/^(?:https?:\\/\\/)?github\\.com/",
      "/^example\\.com\\//",
      "/redirect\\?to=https:/",
      "title:Barely Sociable",
      "title:https://x"
    ])("should not warn about %s", pattern => {
      expect(urlPatternMatcher.validatePattern(pattern).isValid).toBe(true)
      expect(warningFor(pattern)).toBeNull()
    })
  })

  describe("a whole rule", () => {
    it("should warn about each pattern that needs it", () => {
      const warnings = getPatternWarnings(["*a*", "example.com", ".b.com"])

      expect(warnings).toHaveLength(2)
      expect(warnings[0]).toContain('"*a*"')
      expect(warnings[1]).toContain('".b.com"')
    })

    it("should warn about a rule that only leaves things out", () => {
      expect(getPatternWarnings(["!github.com", "!title:Draft"])).toEqual([
        expect.stringContaining('Add "*"')
      ])
      expect(getPatternWarnings(["*", "!github.com"])).toEqual([])
    })

    it("should have nothing to say about no patterns", () => {
      expect(getPatternWarnings([])).toEqual([])
    })
  })
})
