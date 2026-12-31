import { describe, expect, it } from "vitest"
import {
  extractDomain,
  getDomainDisplayName,
  isIPAddress,
  validateStrictDomain
} from "../utils/DomainUtils"

describe("DomainUtils", () => {
  describe("extractDomain", () => {
    it("should extract domain from simple URL", () => {
      expect(extractDomain("https://example.com")).toBe("example.com")
    })

    it("should extract domain from URL with path", () => {
      expect(extractDomain("https://example.com/path/to/page")).toBe("example.com")
    })

    it("should extract domain from URL with www", () => {
      expect(extractDomain("https://www.example.com")).toBe("example.com")
    })

    it("should extract domain from URL with subdomain when not including subdomain", () => {
      expect(extractDomain("https://blog.example.com")).toBe("example.com")
    })

    it("should include subdomain when requested", () => {
      expect(extractDomain("https://blog.example.com", true)).toBe("blog.example.com")
    })

    it("should handle country code SLDs correctly (co.uk)", () => {
      expect(extractDomain("https://www.bbc.co.uk")).toBe("bbc.co.uk")
    })

    it("should handle country code SLDs correctly (com.au)", () => {
      expect(extractDomain("https://news.abc.com.au")).toBe("abc.com.au")
    })

    it("should handle country code SLDs with subdomain (co.il)", () => {
      expect(extractDomain("https://www.ynet.co.il")).toBe("ynet.co.il")
    })

    it("should return system for chrome:// URLs", () => {
      expect(extractDomain("chrome://settings")).toBe("system")
    })

    it("should return system for chrome-extension:// URLs", () => {
      expect(extractDomain("chrome-extension://abcdef/popup.html")).toBe("system")
    })

    it("should return system for moz-extension:// URLs", () => {
      expect(extractDomain("moz-extension://abcdef/popup.html")).toBe("system")
    })

    it("should return system for about: URLs", () => {
      expect(extractDomain("about:blank")).toBe("system")
    })

    it.each([
      "chrome-search://local-ntp/local-ntp.html",
      "devtools://devtools/bundled/devtools_app.html",
      "resource://gre/",
      "file:///Users/me/notes.html"
    ])("should return system for other browser pages: %s", url => {
      expect(extractDomain(url)).toBe("system")
    })

    it.each([
      ["http://intranet/", "intranet"],
      ["https://my-local-vm:8443/login", "my-local-vm"],
      ["http://NAS/", "nas"]
    ])("should return the name of a website without a dot: %s", (url, name) => {
      expect(extractDomain(url)).toBe(name)
      expect(extractDomain(url, true)).toBe(name)
    })

    it("should return the site of an article in Firefox's reader view", () => {
      const url = `about:reader?url=${encodeURIComponent("https://news.abc.com.au/story?a=1#part")}`

      expect(extractDomain(url)).toBe("abc.com.au")
      expect(extractDomain(url, true)).toBe("news.abc.com.au")
      expect(extractDomain(`${url}#part`)).toBe("abc.com.au")
    })

    it.each([
      "about:reader",
      "about:reader?url=",
      "about:reader?url=about%3Aconfig"
    ])("should return system for a reader view without a website: %s", url => {
      expect(extractDomain(url)).toBe("system")
    })

    it("should return null for empty string", () => {
      expect(extractDomain("")).toBe(null)
    })

    it("should return null for undefined", () => {
      expect(extractDomain(undefined as unknown as string)).toBe(null)
    })

    it("should return system for invalid URLs", () => {
      expect(extractDomain("not-a-valid-url")).toBe("system")
    })

    it("should handle URLs with ports", () => {
      expect(extractDomain("https://example.com:8080/path")).toBe("example.com")
    })

    it("should handle localhost", () => {
      expect(extractDomain("http://localhost")).toBe("localhost")
    })

    it("should handle localhost with port", () => {
      expect(extractDomain("http://localhost:3000")).toBe("localhost")
    })

    it("should handle localhost with path", () => {
      expect(extractDomain("http://localhost:8080/api/v1")).toBe("localhost")
    })

    it("should handle IPv6 loopback [::1]", () => {
      expect(extractDomain("http://[::1]:3000")).toBe("localhost")
    })

    it("should handle IPv4 loopback 127.0.0.1", () => {
      expect(extractDomain("http://127.0.0.1")).toBe("127.0.0.1")
    })

    it("should handle IPv4 loopback with port", () => {
      expect(extractDomain("http://127.0.0.1:8080")).toBe("127.0.0.1")
    })

    it("should handle 0.0.0.0", () => {
      expect(extractDomain("http://0.0.0.0:3000")).toBe("0.0.0.0")
    })

    it("should handle other IP addresses", () => {
      expect(extractDomain("http://192.168.1.100:9090")).toBe("192.168.1.100")
    })
  })

  describe("getDomainDisplayName", () => {
    it("should return capitalized display name for simple domain", () => {
      expect(getDomainDisplayName("example.com")).toBe("Example")
    })

    it('should return "System" for system domain', () => {
      expect(getDomainDisplayName("system")).toBe("System")
      expect(getDomainDisplayName("intranet")).toBe("Intranet")
    })

    it("should remove www prefix and capitalize", () => {
      expect(getDomainDisplayName("www.example.com")).toBe("Example")
    })

    it("should handle country code SLDs (co.uk) and capitalize", () => {
      expect(getDomainDisplayName("bbc.co.uk")).toBe("Bbc")
    })

    it("should handle country code SLDs (com.au) and capitalize", () => {
      expect(getDomainDisplayName("abc.com.au")).toBe("Abc")
    })

    it("should handle subdomains with ccSLDs and capitalize", () => {
      expect(getDomainDisplayName("news.bbc.co.uk")).toBe("News.bbc")
    })

    it("should capitalize single word domains", () => {
      expect(getDomainDisplayName("localhost")).toBe("Localhost")
    })

    it("should return empty string for empty input", () => {
      expect(getDomainDisplayName("")).toBe("")
    })

    it("should return domain if only TLD after removal", () => {
      // Edge case: when domain is just tld.tld
      expect(getDomainDisplayName("co.uk")).toBe("co.uk")
    })

    it("should return IP address as-is for IPv4", () => {
      expect(getDomainDisplayName("127.0.0.1")).toBe("127.0.0.1")
    })

    it("should return IP address as-is for other IPv4", () => {
      expect(getDomainDisplayName("192.168.1.100")).toBe("192.168.1.100")
    })

    it("should display IDN domains as Unicode instead of punycode", () => {
      expect(getDomainDisplayName("xn--mnchen-3ya.de")).toBe("München")
      expect(getDomainDisplayName("www.xn--bcher-kva.example")).toBe("Bücher")
      expect(getDomainDisplayName("xn--fiq228c42rmna.xn--fiqs8s")).toBe("中文网络")
    })
  })

  describe("validateStrictDomain", () => {
    it("should validate correct domain", () => {
      const result = validateStrictDomain("example.com")
      expect(result.isValid).toBe(true)
      expect(result.error).toBe(null)
    })

    it("should validate domain with subdomain", () => {
      const result = validateStrictDomain("blog.example.com")
      expect(result.isValid).toBe(true)
    })

    it("should reject empty string", () => {
      const result = validateStrictDomain("")
      expect(result.isValid).toBe(false)
      // Empty string is falsy, so it triggers the first check
      expect(result.error).toBe("Domain must be a string")
    })

    it("should reject null", () => {
      const result = validateStrictDomain(null as unknown as string)
      expect(result.isValid).toBe(false)
      expect(result.error).toBe("Domain must be a string")
    })

    it("should reject wildcards", () => {
      const result = validateStrictDomain("*.example.com")
      expect(result.isValid).toBe(false)
      expect(result.error).toBe("Wildcards not allowed in domain format")
    })

    it("should reject domain starting with dot", () => {
      const result = validateStrictDomain(".example.com")
      expect(result.isValid).toBe(false)
    })

    it("should reject domain ending with dot", () => {
      const result = validateStrictDomain("example.com.")
      expect(result.isValid).toBe(false)
    })

    it("should reject domain with consecutive dots", () => {
      const result = validateStrictDomain("example..com")
      expect(result.isValid).toBe(false)
      expect(result.error).toBe("Domain cannot contain consecutive dots")
    })

    it("should reject domain starting with hyphen", () => {
      const result = validateStrictDomain("-example.com")
      expect(result.isValid).toBe(false)
    })

    it("should reject domain ending with hyphen", () => {
      // The check is for the whole domain ending with hyphen, not parts
      const result = validateStrictDomain("example.com-")
      expect(result.isValid).toBe(false)
    })

    it("should allow hyphen in middle of domain part", () => {
      // Hyphens in the middle are valid (e.g., my-website.com)
      const result = validateStrictDomain("my-website.com")
      expect(result.isValid).toBe(true)
    })

    it("should reject domain exceeding max length", () => {
      const longDomain = `${"a".repeat(250)}.com`
      const result = validateStrictDomain(longDomain)
      expect(result.isValid).toBe(false)
      expect(result.error).toBe("Domain too long (max 253 characters)")
    })
  })

  describe("isIPAddress", () => {
    it("should return true for valid IPv4 address", () => {
      expect(isIPAddress("192.168.1.1")).toBe(true)
    })

    it("should return true for valid IPv4 loopback", () => {
      expect(isIPAddress("127.0.0.1")).toBe(true)
    })

    it("should return true for IPv4 with 0.0.0.0", () => {
      expect(isIPAddress("0.0.0.0")).toBe(true)
    })

    it("should return false for invalid IPv4 (value > 255)", () => {
      expect(isIPAddress("256.1.1.1")).toBe(false)
    })

    it("should return false for regular domain", () => {
      expect(isIPAddress("example.com")).toBe(false)
    })

    it("should return true for IPv6 address", () => {
      expect(isIPAddress("::1")).toBe(true)
    })

    it("should return true for full IPv6 address", () => {
      expect(isIPAddress("2001:0db8:85a3:0000:0000:8a2e:0370:7334")).toBe(true)
    })
  })
})
