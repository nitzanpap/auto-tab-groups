import { describe, expect, it } from "vitest"
import { boundedRegex } from "../utils/BoundedRegex"

const match = (source: string, text: string) => boundedRegex(source)([text])

/** What the browser's own engine finds: the match and its groups */
function native(source: string, text: string): (string | undefined)[] | null {
  const match = new RegExp(source, "i").exec(text)
  return match && [...match]
}

function timed(run: () => unknown): number {
  const started = performance.now()
  run()
  return performance.now() - started
}

describe("boundedRegex", () => {
  const URLS = [
    "",
    "example.com/",
    "docs.example.com/a/b?ticket=ABC-123&x=1#top",
    "123-dev.eu.console.aws.amazon.com/s3/home",
    "github.com/nitzanpap/auto-tab-groups/pull/128",
    "10.0.0.255/admin/2026/12/27/",
    "cats/foo8/\\c-k<a>xx1\u00018",
    "aaa.bbb.aaa.com/foofoo/abab",
    "Docs/docs/xx"
  ]

  it.each([
    // What people write
    "^(\\d+)-.*\\.(\\w+)\\.console\\.aws\\.amazon\\.com",
    "ticket=([a-z]+-\\d{1,3})",
    "github\\.com\\/([^/]+)\\/([^/?#]+)(?:\\/pull\\/(\\d+))?",
    "^(?:[^/]+\\.)*example\\.com",
    "(\\d{1,3}\\.){3}\\d{1,3}",
    "(docs|wiki|github)\\.(?:example\\.)?(com|org)",
    "^(?!docs\\.)[^/]*\\.com",
    "(?<=ticket=)[^&]+",
    "(?<!docs\\.)example",
    "\\bADMIN\\b",
    "[A-Z]{3}",
    // Lazy, empty and nested repeats
    "\\/(.+?)\\/",
    "(a*)*b",
    "(a*)?",
    "(?:(a)|(b)|c)*",
    "(?:a?){2,4}\\.",
    "((a)|b)+",
    "(|a)+",
    "a{0}b",
    "(?=(a*))a",
    "(?=a)*b",
    // Going back to what a group matched
    "(\\w+)\\.\\w+\\.\\1",
    "(docs)\\/\\1",
    "(?=(.*x))\\w",
    "(?=.*(a+))(?=.*(b+)).+\\/",
    "(?!.*(login|top))c",
    "(?<word>foo)\\k<word>",
    "(?<=(\\w)(\\w))\\.",
    "(?<=\\1(a))b",
    // Characters that are special only in some places
    "[\\]/]+",
    "[^]",
    "[]",
    "a{,2}|]|}",
    "\\x61\\u0062",
    ".",
    // Old escapes that aren't what they look like
    "\\Cats",
    "foo\\8",
    "\\c-",
    "\\k<a>(x)",
    "(x)\\18?",
    "(?<a>x)\\k<\\u0061>",
    "(?<ab>x)\\k<\\u0061b>",
    "(?<\\u0061bcdef>x)",
    // Counts that are large, but harmless
    "^(?:[\\w-]{1,63}\\.){1,60}com",
    ".{0,2500}m",
    "\\/.{3,3000}?\\/",
    "\\w{3,}-"
  ])("should find what the browser finds: %s", source => {
    expect(URLS.map(url => match(source, url))).toEqual(URLS.map(url => native(source, url)))
  })

  // Newer syntax, which not every version of node knows. Not written as regexes, or
  // this file wouldn't even load there
  const isKnown = (source: string) => {
    try {
      return new RegExp(source) !== null
    } catch {
      return false
    }
  }

  it.each([
    "(?-i:ABC|docs)-\\d",
    "(?i-s:(a)(?-i:B))",
    "(?-i:a)b",
    "(a)(?-i:\\1)",
    "(?:(?<a>x)|(?<\\u0061>y))\\k<a>"
  ])("should find what the browser finds, if it knows %s", source => {
    if (!isKnown(source)) return
    const texts = [...URLS, "aB", "Ab", "aa", "aA", "ABC-1", "abc-1", "yy", "xy"]

    expect(texts.map(text => match(source, text))).toEqual(texts.map(text => native(source, text)))
  })

  // Made-up regexes over three letters, so that they often match, and in more
  // ways than anyone would think to list. The same ones on every run
  it("should find what the browser finds, for thousands of made-up regexes", () => {
    let seed = 1
    const random = (below: number) => {
      seed = (seed * 48271) % 2147483647
      return seed % below
    }
    const pick = (options: readonly string[]) => options[random(options.length)]

    const part = (depth: number): string => {
      const kind = random(depth > 0 ? 10 : 5)
      if (kind < 4) return pick(["a", "b", "-", ".", "[ab]", "[^a]", "\\w"])
      if (kind === 4) return pick(["^", "$", "\\b", "\\B", "\\1", "\\2"])
      const open = pick(["(", "(", "(", "(?:", "(?:", "(?=", "(?!", "(?<=", "(?<!"])
      return `${open}${regex(depth - 1)})`
    }
    const repeated = (depth: number): string => {
      const count = pick(["", "", "", "*", "+", "?", "*?", "+?", "??", "{2}", "{0,2}", "{1,}?"])
      const source = part(depth)
      return /^([$^]|\\[bB]|\(\?<[=!].*)$/.test(source) ? source : source + count
    }
    const regex = (depth: number): string =>
      Array.from({ length: 1 + random(2) }, () =>
        Array.from({ length: random(4) }, () => repeated(depth)).join("")
      ).join("|")

    /** Gives up on a few deeply nested regexes with "\\1", which is fine */
    const bounded = (source: string, text: string) => {
      try {
        return JSON.stringify(match(source, text))
      } catch {
        return "gave up"
      }
    }

    const differences: string[] = []
    let gaveUp = 0
    for (let i = 0; i < 5000; i++) {
      // Two groups at the end, so that "\1" and "\2" always have one to refer to
      const source = `${regex(3)}(?:|(a)(b))`
      const text = Array.from({ length: random(8) }, () => pick(["a", "b", "-"])).join("")

      const expected = JSON.stringify(native(source, text))
      const actual = bounded(source, text)
      if (actual === "gave up") gaveUp++
      else if (actual !== expected)
        differences.push(`/${source}/ on "${text}": ${actual}, ${expected}`)
    }

    expect(differences).toEqual([])
    expect(gaveUp).toBeLessThan(25)
  })

  describe("on regexes that hang the browser's engine", () => {
    it.each([
      ["a repeat inside a repeat", "site\\.com\\/(\\w+)+$", `site.com/${"a".repeat(2000)}!`],
      ["words that overlap", "(?:foo|f(?:oo)?)+$", `${"foo".repeat(700)}!`],
      ["many optional parts", `\\/${"z?".repeat(200)}q`, `site.com/${"z".repeat(2000)}`],
      ["many wildcards", `${".*".repeat(50)}x!`, "a".repeat(2000)],
      ["a repeat count of a repeat", "(\\w{1,30}){1,30}$", `${"a".repeat(100)}!`],
      ["a repeat inside a lookahead", "^(?!(?:\\w+)+$)", `${"a".repeat(2000)}!`],
      ["a lookahead at every position", "(?=.*x)(?=.*y)", "x".repeat(8000)],
      ["a lookahead with a group", "(?=.*(ticket-\\d+))", "x".repeat(8000)],
      ["a negative lookahead with a group", "(?!.*(x))a", "x".repeat(8000)]
    ])("should still answer: %s", (_, source, text) => {
      expect(timed(() => match(source, text))).toBeLessThan(1000)
    })

    it("should look for a regex with a ^ only at the start", () => {
      expect(match("^a", "b".repeat(3_000_000))).toBeNull()
    })

    it("should answer correctly, not just give up", () => {
      const text = `site.com/${"a".repeat(2000)}`

      expect(match("^site\\.com\\/(\\w+)+$", text)).toEqual([text, "a".repeat(2000)])
      expect(match("^site\\.com\\/(\\w+)+$", `${text}!`)).toBeNull()
    })

    it.each([
      ["remembering can't help", "(a*)*(a*)*(a*)*\\1\\2\\3b", "a".repeat(500)],
      ["are huge themselves", "(\\w{1,30}){1,30}$", `${"a".repeat(8000)}!`],
      ["go back to a long text", "(.*)\\1!", "a".repeat(20_000)],
      ["count a character very often", "a{9999}b", "a".repeat(50_000)],
      ["have many groups", `(?:${"(a?)".repeat(120)})+!`, "a".repeat(8000)],
      ["have many alternatives", `(?:a${"|".repeat(480)})*b`, "a".repeat(200_000)]
    ])("should give up on ones that %s", (_, source, text) => {
      expect(timed(() => expect(() => match(source, text)).toThrow("too much work"))).toBeLessThan(
        500
      )
    })
  })

  describe("on several texts", () => {
    it("should give the match in the first one that has any", () => {
      expect(boundedRegex("b(\\d)")(["a1", "b2", "b3"])).toEqual(["b2", "2"])
      expect(boundedRegex("b(\\d)")(["a1", "c2"])).toBeNull()
      expect(boundedRegex("b(\\d)")([])).toBeNull()
    })

    it("should go on to the next when it gives up on one", () => {
      const source = "(a*)*(a*)*(a*)*\\1\\2\\3b"

      expect(boundedRegex(source)(["a".repeat(500), "ab"])).toEqual(native(source, "ab"))
      expect(() => boundedRegex(source)(["a".repeat(500), "c"])).toThrow("too much work")
    })

    it.each([
      "^github\\.com\\/([^/]+)$",
      "github\\.com\\/([^/]+)$",
      "a*!|!"
    ])("should limit the work for all of them together: %s", source => {
      const texts = Array.from({ length: 500 }, (_, i) => `${"a.".repeat(i)}${"a".repeat(20_000)}`)

      expect(
        timed(() => {
          try {
            boundedRegex(source)(texts)
          } catch {}
        })
      ).toBeLessThan(500)
    })
  })

  describe("on regexes it can't run", () => {
    it("should pass on the browser's complaint about the syntax", () => {
      expect(() => boundedRegex("(a")).toThrow(SyntaxError)
    })

    it("should accept a count too large to be a number", () => {
      const digits = "9".repeat(400)

      expect(match(`a{${digits}}`, "aaa")).toBeNull()
      expect(match(`a{${digits},}`, "aaa")).toBeNull()
      expect(match(`a{1,${digits}}`, "aaa")).toEqual(["aaa"])
    })

    it.each([
      "(?:a?){99999999}",
      "((a{100}){100}){100}",
      "(?:(?:){9999}){9999}"
    ])("should refuse repeat counts that add up to too much: %s", source => {
      const started = performance.now()

      expect(() => boundedRegex(source)).toThrow("repeat counts")
      expect(performance.now() - started).toBeLessThan(500)
    })
  })
})
