/**
 * Points out patterns that are allowed, but match nothing or less than they
 * seem to. Only a hint: such a rule can still be saved.
 */

import { extractDomain } from "./DomainUtils"
import { PATTERN_TYPES, urlPatternMatcher } from "./UrlPatternMatcher"

const NO_PROTOCOL = 'Leave out "https://", since addresses are compared without it'

/** What to write instead, for someone who is after addresses with this text in them */
function suggestFor(text: string, host: string): string {
  const regex = `/${text.replaceAll(".", "\\.")}/`
  // "www.youtube*" leaves the ending open, so "www.youtube" is no website
  const isWholeSite = /\.[a-z][a-z0-9-]*$/.test(text) && !/[*.]$/.test(host)
  return isWholeSite
    ? `Use ${text} for that site and its subdomains, or ${regex} for every address that contains it`
    : `Use ${regex} for every address that contains "${text}"`
}

/** An IP address pattern that starts with these parts */
function toAddress(parts: readonly string[]): string {
  return [...parts, "*", "*", "*"].slice(0, 4).join(".")
}

/** Whether the pattern matches itself, with some text in place of every wildcard */
function matchesExample(pattern: string, filler: string): boolean {
  const example = pattern
    .replace(/\{[^}]+\}/g, filler)
    .replaceAll("*", filler)
    .replace(/[?#]$/, `$&${filler}`)
  return urlPatternMatcher.match(`http://${example}`, pattern, { allowAutoSubdomain: true }).matched
}

function getHostWarning(host: string, hasPort: boolean): string | null {
  if (!host) return "Start with the domain, such as youtube.com"

  const text = host.replace(/^[*.]+|[*.]+$/g, "")
  const isPlain = /^[a-z0-9][a-z0-9-]*(\.[a-z0-9-]+)*$/.test(text)
  const suggestion = isPlain ? `. ${suggestFor(text, host)}` : ""

  if (host.startsWith(".") || host.endsWith(".") || host.includes("..")) {
    return `Addresses don't start or end with a dot, or have two in a row${suggestion}`
  }
  if (host.split("**").length > 2) return `"**" works only once before the path${suggestion}`

  // "x" is how people write "any number" outside of patterns
  const labels = host.split(".")
  const isAddress = labels.every(label => /^(\d+\*?|\*|x)$/.test(label))
  const numbers = labels.filter(label => /^\d/.test(label))
  if (isAddress && (numbers.length > 1 || labels[0] === "10")) {
    if (labels.length === 4 && !labels.includes("x")) return null
    const parts = labels.map(label => (label === "x" ? "*" : label))
    return `An IP address has four numbers, such as ${toAddress(parts)}`
  }

  // A "*" that touches the text, as in "*youtube*", reads like "contains"
  const isOpenAtStart = /^\*[a-z0-9]/.test(host)
  const isOpenAtEnd = /[a-z0-9]\*+$/.test(host)
  if (isPlain && (isOpenAtStart || isOpenAtEnd)) {
    const isDomain = extractDomain(`http://${text}`) === text
    if (isDomain || (isOpenAtStart && isOpenAtEnd)) {
      return `A pattern has to fit the whole domain, so this can miss addresses with "${text}" in them${suggestion}`
    }
  }

  if (host.includes(".") || host === "localhost") return null
  if (isPlain && host === text) {
    // With a port, it is surely a computer on the local network
    return hasPort
      ? null
      : `This only matches http://${text}/ and sites ending in ".${text}". For a website, write all of it, such as ${text}.com`
  }
  return matchesExample(host, "x.x") ? null : "This only matches names without a dot"
}

function getRegexWarning(pattern: string): string | null {
  if (/^\/\^?(https?\??|\((\?:)?https?\|https?\)):/i.test(pattern)) return NO_PROTOCOL
  if (/^\/\^?(localhost|[a-z0-9-]+(\\?\.[a-z0-9-]+)+):\d{2,5}(?!\d)/i.test(pattern)) {
    return "A regex can't see the port. Write the address without the slashes, such as localhost:3000"
  }
  // Only for the domain itself: a path or a query can well end in ".com"
  if (/^\/[^/=]*\.(com|org|net|edu|gov|io)\$\/[a-z]*$/i.test(pattern)) {
    return 'A "/" always follows the domain. End with \\/ instead of $'
  }
  return null
}

/** What is wrong with a valid pattern, or null if nothing is */
function getPatternWarning(pattern: string): string | null {
  const type = urlPatternMatcher.detectPatternType(pattern)
  if (type === PATTERN_TYPES.TITLE) return null
  if (type === PATTERN_TYPES.REGEX) return getRegexWarning(pattern)

  const [beforePath = ""] = pattern.toLowerCase().split(/[/?]/, 1)
  const path = pattern.substring(beforePath.length)
  if (beforePath.endsWith(":") && path.startsWith("//")) return NO_PROTOCOL

  const { domainPattern, portPattern } = urlPatternMatcher.splitDomainPort(beforePath)
  const hostWarning = getHostWarning(domainPattern, portPattern !== null)
  if (hostWarning) return hostWarning

  if (/^\d+\.\d+\.\d+\.0$/.test(domainPattern) && /^\/\d{1,2}$/.test(path)) {
    const fixedParts = { "/8": 1, "/16": 2, "/24": 3 }[path]
    const example = fixedParts
      ? `, such as ${toAddress(domainPattern.split(".").slice(0, fixedParts))}`
      : ""
    return `"${path}" is read as a page. Use * for a range${example}`
  }
  if (path.split("**").length > 2) return '"**" works only once in a path'

  // Letters don't fit in an IP address, and numbers don't fit in every domain
  if (matchesExample(pattern, "x") || matchesExample(pattern, "1")) return null
  if (type === PATTERN_TYPES.SEGMENT_EXTRACTION && portPattern !== null) {
    return "A pattern with a {variable} can't have a port"
  }
  if (/[^!-~]/.test(path)) {
    return 'Addresses have codes such as "%20" for spaces and some letters. Copy that part from the address bar'
  }
  return "This doesn't seem to match any address"
}

/** The warnings for a rule's patterns, all of which have to be valid */
export function getPatternWarnings(patterns: readonly string[]): string[] {
  const isExclusion = (pattern: string) => urlPatternMatcher.isExclusionPattern(pattern)

  const warnings = patterns.flatMap(pattern => {
    const warning = getPatternWarning(pattern.replace(/^!/, ""))
    if (!warning) return []
    return [`"${pattern}": ${warning}${isExclusion(pattern) ? '. Keep the "!" in front' : ""}`]
  })

  return patterns.length > 0 && patterns.every(isExclusion)
    ? [...warnings, 'These patterns only leave addresses out. Add "*" to match all the others']
    : warnings
}
