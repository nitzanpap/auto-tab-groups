/**
 * Utility functions for domain handling
 */

import type { PatternValidationResult } from "../types"
import { punycodeToUnicode } from "./Punycode"

/**
 * Common country code second-level domains that should be treated as single TLD units
 */
const COUNTRY_CODE_SLDS = new Set([
  "co.uk",
  "org.uk",
  "net.uk",
  "ac.uk",
  "gov.uk",
  "co.il",
  "org.il",
  "net.il",
  "ac.il",
  "gov.il",
  "com.au",
  "net.au",
  "org.au",
  "edu.au",
  "gov.au",
  "co.nz",
  "net.nz",
  "org.nz",
  "ac.nz",
  "govt.nz",
  "co.za",
  "org.za",
  "net.za",
  "ac.za",
  "gov.za",
  "co.jp",
  "or.jp",
  "ne.jp",
  "ac.jp",
  "go.jp",
  "co.kr",
  "or.kr",
  "ne.kr",
  "ac.kr",
  "go.kr",
  "com.br",
  "org.br",
  "net.br",
  "edu.br",
  "gov.br",
  "com.cn",
  "org.cn",
  "net.cn",
  "edu.cn",
  "gov.cn",
  "com.mx",
  "org.mx",
  "net.mx",
  "edu.mx",
  "gob.mx",
  "co.in",
  "org.in",
  "net.in",
  "edu.in",
  "gov.in",
  "com.sg",
  "org.sg",
  "net.sg",
  "edu.sg",
  "gov.sg"
])

/**
 * Gets the effective TLD length for a hostname (handles ccSLDs)
 */
function getEffectiveTldLength(hostname: string): number {
  const parts = hostname.split(".")

  // Check for country code second-level domains
  if (parts.length >= 2) {
    const lastTwoParts = parts.slice(-2).join(".")
    if (COUNTRY_CODE_SLDS.has(lastTwoParts)) {
      return 2 // ccSLD takes 2 parts (e.g., "co.uk")
    }
  }

  return 1 // Regular TLD takes 1 part (e.g., "com")
}

/**
 * The address of the page a tab shows. In Firefox's reader view, the tab's own
 * address is "about:reader?url=" with the article's address after it.
 */
export function getPageUrl(url: string): string {
  if (!url.startsWith("about:reader?")) return url
  return new URL(url).searchParams.get("url") || url
}

/**
 * Extracts the domain from a URL
 * @param url - The URL to extract domain from
 * @param includeSubDomain - Whether to include the subdomain
 * @returns The extracted domain or "system" for browser/extension URLs
 */
export function extractDomain(url: string, includeSubDomain = false): string | null {
  // Return null early for empty, undefined, or invalid URLs
  if (!url || typeof url !== "string" || url.trim() === "") {
    return null
  }

  try {
    const urlObj = new URL(getPageUrl(url))
    const { protocol, hostname } = urlObj

    // Handle localhost and IPv6 loopback
    if (hostname === "localhost" || hostname === "[::1]") {
      return "localhost"
    }

    // Handle IP addresses — return full IP as domain
    if (isIPAddress(hostname)) {
      return hostname
    }

    // Handle browser-specific and extension URLs. An address without a dot is one
    // of those too, unless it is a website's, such as http://intranet/.
    const isWebsite = protocol === "http:" || protocol === "https:"
    if (
      protocol === "chrome:" ||
      protocol === "chrome-extension:" ||
      protocol === "moz-extension:" ||
      protocol === "about:" ||
      protocol === "edge:" ||
      protocol === "safari:" ||
      hostname === "" ||
      (!isWebsite && !hostname.includes("."))
    ) {
      return "system"
    }

    if (includeSubDomain) {
      return hostname
    }

    const parts = hostname.split(".")
    if (parts.length <= 2) {
      return hostname
    }

    // Use effective TLD length to properly extract domain
    const tldLength = getEffectiveTldLength(hostname)
    const domainLength = tldLength + 1 // TLD + domain name

    if (parts.length <= domainLength) {
      return hostname
    }

    return parts.slice(-domainLength).join(".")
  } catch {
    return "system" // Fallback to system group for invalid URLs
  }
}

/**
 * Gets a display name for a domain by removing the TLD
 * @param domain - The domain to get display name for
 * @returns The display name
 */
export function getDomainDisplayName(domain: string): string {
  if (!domain) return ""

  try {
    // Handle system/browser URLs - group them all together
    if (domain === "system") {
      return "System"
    }

    // Handle IP addresses — display as-is
    if (isIPAddress(domain)) {
      return domain
    }

    // Show IDN domains as Unicode instead of punycode (e.g. xn--mnchen-3ya -> münchen)
    const unicodeDomain = punycodeToUnicode(domain)
    const parts = unicodeDomain.split(".")

    // If domain has no TLD (single word), return it capitalized
    if (parts.length === 1) {
      return unicodeDomain.charAt(0).toUpperCase() + unicodeDomain.slice(1)
    }

    // Use effective TLD length to properly remove TLD parts
    const tldLength = getEffectiveTldLength(domain)
    const displayParts = parts.slice(0, -tldLength)

    // Remove 'www' if it's the first part
    if (displayParts.length > 0 && displayParts[0] === "www") {
      displayParts.shift()
    }

    const displayName = displayParts.join(".")

    // Capitalize first letter of display name
    if (displayName) {
      return displayName.charAt(0).toUpperCase() + displayName.slice(1)
    }

    // If we end up with an empty string, return the original domain
    return unicodeDomain
  } catch {
    return domain // Fallback to original domain if error occurs
  }
}

/**
 * Validates a strict domain format (NO wildcards allowed)
 * Use this for validating actual domains, not rule patterns
 * @param domain - Domain to validate (no wildcards allowed)
 * @returns Validation result with isValid and error message
 */
export function validateStrictDomain(domain: string): PatternValidationResult {
  if (!domain || typeof domain !== "string") {
    return { isValid: false, error: "Domain must be a string" }
  }

  const cleanDomain = domain.trim().toLowerCase()

  if (cleanDomain.length === 0) {
    return { isValid: false, error: "Domain cannot be empty" }
  }

  if (cleanDomain.length > 253) {
    return { isValid: false, error: "Domain too long (max 253 characters)" }
  }

  // Reject wildcards - this is for strict domain validation
  if (cleanDomain.includes("*")) {
    return { isValid: false, error: "Wildcards not allowed in domain format" }
  }

  // Regular domain validation
  const domainPattern = /^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/

  if (!domainPattern.test(cleanDomain)) {
    return { isValid: false, error: "Invalid domain format" }
  }

  // Check for invalid patterns
  if (cleanDomain.startsWith(".") || cleanDomain.endsWith(".")) {
    return { isValid: false, error: "Domain cannot start or end with a dot" }
  }

  if (cleanDomain.includes("..")) {
    return { isValid: false, error: "Domain cannot contain consecutive dots" }
  }

  if (cleanDomain.startsWith("-") || cleanDomain.endsWith("-")) {
    return {
      isValid: false,
      error: "Domain cannot start or end with a hyphen"
    }
  }

  return { isValid: true, error: null }
}

/**
 * Checks if a hostname is an IP address
 */
export function isIPAddress(hostname: string): boolean {
  // Simple IPv4 check
  const ipv4Pattern = /^(\d{1,3}\.){3}\d{1,3}$/
  if (ipv4Pattern.test(hostname)) {
    const parts = hostname.split(".")
    return parts.every(part => {
      const num = parseInt(part, 10)
      return num >= 0 && num <= 255
    })
  }

  // IPv6 check (simplified)
  return hostname.includes(":")
}
