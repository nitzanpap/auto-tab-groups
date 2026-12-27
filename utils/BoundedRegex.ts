/**
 * Runs a regex with a limit on the work it may take.
 *
 * A browser's own engine tries every way a regex could match. On an unlucky URL
 * that takes "(\w+)+$", or even ".*-.*-.*-.*x", hours, and nothing can interrupt
 * it. Which regexes are safe can't be told apart either: "^(?:[^/]+\.)*site\.com"
 * is sensible, and hangs on a host with enough dots.
 *
 * This tries the same ways in the same order, but remembers every step that failed
 * at some position and never repeats it there. The work is then at most the size of
 * the regex times the length of the text, and the answer is the same: the tests
 * compare it with the browser's. Single characters are still left to the browser, so
 * what "\w" or "[^a-z]" means is not decided here.
 */

/** Most steps a regex may turn into. "(ab){1000}" is a few thousand of them */
const MAX_STEPS = 5000

/** Most work for one match. Sensible regexes need a hundredth of it */
const MAX_WORK = 2_000_000

/** Where each group starts and ends, and where each repeat last started */
type Marks = readonly (number | undefined)[]

interface Place {
  position: number
  marks: Marks
}

/** The places a step leads to: a position, then every one from there to `until` */
interface Way extends Place {
  until?: number
}

interface Step {
  id: number
  /** The marks of the repeats around this step, see Search.run */
  rounds: readonly number[]
  /** Where this step leads from a place, or null if it doesn't hold there */
  go?: (from: Place, search: Search) => Way | null
  /** Whether that can be more than one place */
  spreads: boolean
  /** What to try next, best first. Nothing means that it matched */
  next: readonly Step[]
}

/** Makes the steps of one part of a regex, given the step that follows it */
type Part = (next: Step) => Step

/** Where a character ends that starts at a position, or null if it's another one */
type Move = (text: string, position: number) => number | null

interface Repeat {
  min: number
  max: number
  lazy: boolean
}

const ONCE: Repeat = { min: 1, max: 1, lazy: false }

/**
 * An escape, a set, the start of a group, a repeat count or a single character.
 * Only ever used on a regex the browser accepted, so it needn't notice mistakes.
 */
const TOKEN =
  /\\(?:c[a-zA-Z]|x[\da-fA-F]{2}|u[\da-fA-F]{4}|\d+|[\s\S])|\[(?:\\[\s\S]|[^\]\\])*\]|\(\?(?:<?[=!]|<[^>]*>|[ims-]*:)|\{\d+(?:,\d*)?\}|[\s\S]/g

const REPEAT = /^(?:[*+?]|\{(\d+)(,?)(\d*)\})$/
const GROUP = /^\((?:\?<([^=!].*)>)?$/

/** A group's name, in which "\u0061" is another way to write "a" */
function decodeName(name: string): string {
  return name.replace(/\\u(?:\{([\da-fA-F]+)\}|([\da-fA-F]{4}))/g, (_, braced, code) =>
    String.fromCodePoint(Number.parseInt(braced ?? code, 16))
  )
}

/** The steps that led nowhere or are being tried, by step and position */
interface Memory {
  tried: Set<number>
  /** Those that led to a match, or null if it matters which one, for its groups */
  matched: Set<number> | null
}

/** The remembered steps that led somewhere, the latest first */
type Path = { key: number; before: Path } | null

/** Steps still to try: each of them at a place, then at the next one until the last */
interface Branch extends Place {
  steps: readonly Step[]
  /** Which of the steps is next */
  index: number
  until: number
  path: Path
}

/** One attempt to match a text */
class Search {
  work = 0
  private readonly memories = new Map<Step, Memory>()

  constructor(
    readonly text: string,
    private readonly maxWork: number,
    private readonly remembers: boolean
  ) {}

  spend(amount: number): void {
    this.work += amount
    if (this.work > this.maxWork) throw new Error("Matching takes too much work")
  }

  /** What earlier runs from this step have learned, for runs that can share it */
  memoryOf(first: Step, groupsMatter: boolean): Memory {
    const matched = groupsMatter ? null : new Set<number>()
    const memory = this.memories.get(first) ?? { tried: new Set(), matched }
    this.memories.set(first, memory)
    return memory
  }

  /**
   * Follows the steps from a place to the end of the regex, or returns null.
   *
   * What can follow a step depends only on the position and on which of the repeats
   * around it have yet to match something in this round, so that is what is
   * remembered. Those are always the innermost ones, so counting them will do.
   */
  run(first: Step, { position, marks }: Place, memory: Memory): Place | null {
    const open: Branch[] = [
      { steps: [first], index: 0, position, until: position, marks, path: null }
    ]

    while (open.length > 0) {
      const branch = open[open.length - 1]
      let step = branch.steps[branch.index]
      let place: Place = { position: branch.position, marks: branch.marks }
      let path = branch.path
      if (!this.advance(branch)) open.pop()

      // Goes on for as long as there is only one way to go
      for (;;) {
        this.spend(1)

        let isKnown = false
        if (this.remembers && (step.spreads || step.next.length > 1)) {
          const key = this.keyOf(step, place)
          isKnown = memory.matched?.has(key) ?? false
          if (!isKnown && memory.tried.has(key)) break
          memory.tried.add(key)
          path = { key, before: path }
        }

        if (isKnown || step.next.length === 0) {
          for (let known = path; known; known = known.before) {
            if (memory.matched) memory.matched.add(known.key)
            else memory.tried.delete(known.key)
          }
          return place
        }

        const way: Way | null = step.go ? step.go(place, this) : place
        if (!way) break

        const { position, marks, until = position } = way
        if (step.next.length > 1 || until !== position) {
          open.push({ steps: step.next, index: 0, position, until, marks, path })
          break
        }
        step = step.next[0]
        place = way
      }
    }

    return null
  }

  /** Moves a branch on to its next step or place, unless that was the last one */
  private advance(branch: Branch): boolean {
    branch.index++
    if (branch.index < branch.steps.length) return true

    branch.index = 0
    const distance = branch.until - branch.position
    branch.position += Math.sign(distance)
    return distance !== 0
  }

  private keyOf(step: Step, { position, marks }: Place): number {
    let empty = 0
    if (step.rounds.length > 0) {
      this.spend(step.rounds.length)
      empty = step.rounds.filter(slot => marks[slot] === position).length
    }
    return (step.id + empty * MAX_STEPS) * (this.text.length + 1) + position
  }
}

/** Turns the text of a regex into steps */
class Compiler {
  private readonly tokens: readonly string[]
  /** The name of each group, or undefined without one. The first is group 1 */
  private readonly names: readonly (string | undefined)[]
  private index = 0
  private stepCount = 0
  private groupCount = 0
  private repeatCount = 0
  /** Inside a lookbehind, which is matched from its end to its start */
  private backward = false
  private modifiers: readonly string[] = []
  private rounds: readonly number[] = []

  /** Whether a failed step may be remembered. Not if "\1" makes it depend on the way there */
  remembers = true

  constructor(source: string) {
    const tokens = source.match(TOKEN) || []
    this.names = tokens.flatMap(token => {
      const group = GROUP.exec(token)
      return group ? [group[1] && decodeName(group[1])] : []
    })
    this.tokens = tokens.flatMap(token => this.withoutOldEscapes(token))
  }

  get groups(): number {
    return this.names.length
  }

  compile(): Step {
    return this.alternatives()(this.step([]))
  }

  /**
   * "\c" without a letter is a backslash and a "c", and "\12" without a group 12 is
   * the character with the octal number 12, or as much of it as makes a number.
   */
  private withoutOldEscapes(token: string): string[] {
    if (token === "\\c") return ["\\\\", "c"]

    const octal = /^\\(?:([0-3][0-7]{0,2}|[4-7][0-7]?)|[89])/.exec(token)
    const isGroup = /^\\[1-9]/.test(token) && Number(token.slice(1)) <= this.groups
    if (!octal || isGroup) return [token]

    const code = Number.parseInt(octal[1], 8).toString(16).padStart(2, "0")
    return [octal[1] ? `\\x${code}` : token[1], ...token.slice(octal[0].length)]
  }

  private step(next: readonly Step[], go?: Step["go"], spreads = false): Step {
    if (++this.stepCount > MAX_STEPS) throw new Error("its repeat counts add up to too much")
    return { id: this.stepCount, rounds: this.rounds, next, go, spreads }
  }

  private take(token: string): boolean {
    const found = this.tokens[this.index] === token
    if (found) this.index++
    return found
  }

  private alternatives(): Part {
    const parts = [this.sequence()]
    while (this.take("|")) parts.push(this.sequence())

    return parts.length === 1 ? parts[0] : next => this.step(parts.map(part => part(next)))
  }

  private sequence(): Part {
    const parts: Part[] = []
    while (this.index < this.tokens.length && !/^[|)]$/.test(this.tokens[this.index])) {
      parts.push(this.repeated())
    }

    // Each part needs to know what follows it, so the last one to run is made first
    const lastToFirst = this.backward ? parts : parts.reverse()
    return next => lastToFirst.reduce((following, part) => part(following), next)
  }

  /** A single character, position or group, and how often it repeats */
  private repeated(): Part {
    const token = this.tokens[this.index++]
    const firstGroup = this.groupCount + 1

    const larger = this.larger(token)
    if (!larger) return this.characters(this.character(token), this.repeat() ?? ONCE)

    const repeat = this.repeat()
    return repeat ? this.manyRounds(this.round(larger, firstGroup), repeat) : larger
  }

  private repeat(): Repeat | null {
    const repeat = REPEAT.exec(this.tokens[this.index] ?? "")
    if (!repeat) return null
    this.index++

    const [symbol, count, comma, limit] = repeat
    const min = symbol === "+" ? 1 : Math.min(Number(count || 0), Number.MAX_SAFE_INTEGER)
    const max = symbol === "?" ? 1 : count && !comma ? min : Number(limit || Infinity)
    return { min, max, lazy: this.take("?") }
  }

  /** A step that goes round and round, or on to the next one */
  private loop(round: Part, lazy: boolean, next: Step): Step {
    const loop = this.step([])
    loop.next = lazy ? [next, round(loop)] : [round(loop), next]
    return loop
  }

  /** The same character a number of times. Few enough to count are a single step */
  private characters(move: Move, { min, max, lazy }: Repeat): Part {
    if (max === Infinity) {
      const required = this.characters(move, { min, max: min, lazy })
      const one = this.characters(move, ONCE)
      return next => {
        const loop = this.loop(one, lazy, next)
        return min > 0 ? required(loop) : loop
      }
    }

    const go: Step["go"] = ({ position, marks }, search) => {
      let furthest = position
      let nearest = min === 0 ? position : null
      let count = 0
      while (count < max) {
        search.spend(1)
        const moved = move(search.text, furthest)
        if (moved === null) break
        furthest = moved
        if (++count === min) nearest = moved
      }

      if (nearest === null) return null
      return lazy
        ? { marks, position: nearest, until: furthest }
        : { marks, position: furthest, until: nearest }
    }
    return next => this.step([next], go, min < max)
  }

  private manyRounds(round: Part, { min, max, lazy }: Repeat): Part {
    const optional = this.optional(round)

    return next => {
      let step = next
      if (max === Infinity) {
        step = this.loop(optional, lazy, next)
      } else {
        for (let i = min; i < max; i++) {
          const again = optional(step)
          step = this.step(lazy ? [next, again] : [again, next])
        }
      }
      for (let i = 0; i < min; i++) step = round(step)
      return step
    }
  }

  /** One round of a repeat. The groups inside it start afresh */
  private round(part: Part, firstGroup: number): Part {
    const [from, to] = [2 * firstGroup, 2 * this.groupCount + 2]

    return next =>
      this.step([part(next)], ({ position, marks }, search) => {
        search.spend(marks.length)
        return { position, marks: marks.map((mark, i) => (i >= from && i < to ? undefined : mark)) }
      })
  }

  /** A round that has to match something, or the repeat could go on forever */
  private optional(round: Part): Part {
    const slot = 2 * (this.groups + 1) + this.repeatCount++
    const end: Part = next =>
      this.step([next], place => (place.marks[slot] === place.position ? null : place))

    return next => {
      const outer = this.rounds
      this.rounds = [...outer, slot]
      const step = round(end(next))
      this.rounds = outer
      return this.mark(slot)(step)
    }
  }

  /** Notes the position in the marks */
  private mark(slot: number): Part {
    return next =>
      this.step([next], ({ position, marks }, search) => {
        search.spend(marks.length)
        const copy = [...marks]
        copy[slot] = position
        return { position, marks: copy }
      })
  }

  /** What isn't a single character or position, or null if it is one */
  private larger(token: string): Part | null {
    if (token === "(?:") return this.inside()
    if (/^\(\?<?[=!]$/.test(token)) return this.look(token)
    if (/^\(\?[ims-]+:$/.test(token)) return this.modified(token)
    if (GROUP.test(token)) return this.group()
    if (/^\\[1-9]/.test(token)) return this.sameAgain([Number(token.slice(1))])
    // Without named groups it is just a "k"
    if (token === "\\k" && this.names.some(name => name !== undefined)) return this.sameAsNamed()
    return null
  }

  private inside(): Part {
    const part = this.alternatives()
    this.index++ // the ")"
    return part
  }

  private modified(token: string): Part {
    const outer = this.modifiers
    this.modifiers = [...outer, token]
    const part = this.inside()
    this.modifiers = outer
    return part
  }

  private group(): Part {
    const slot = 2 * ++this.groupCount
    const [first, last] = this.backward ? [slot + 1, slot] : [slot, slot + 1]
    const part = this.inside()
    return next => this.mark(first)(part(this.mark(last)(next)))
  }

  /** "(?=", "(?!", "(?<=" or "(?<!": checks what is ahead or behind without moving */
  private look(token: string): Part {
    const outer = this.backward
    const groupsBefore = this.groupCount
    this.backward = token.startsWith("(?<")
    const part = this.inside()
    this.backward = outer

    const first = part(this.step([]))
    const wanted = token.endsWith("=")
    const groupsMatter = wanted && this.groupCount > groupsBefore

    return next =>
      this.step([next], (place, search) => {
        const found = search.run(first, place, search.memoryOf(first, groupsMatter))
        if (!wanted) return found ? null : place
        return found && { position: place.position, marks: found.marks }
      })
  }

  /** "\k<name>" */
  private sameAsNamed(): Part {
    const end = this.tokens.indexOf(">", this.index)
    const name = decodeName(this.tokens.slice(this.index + 1, end).join(""))
    this.index = end + 1
    return this.sameAgain(this.names.flatMap((other, i) => (other === name ? [i + 1] : [])))
  }

  /** The text a group matched, once more. Groups that share a name can't both match */
  private sameAgain(groups: readonly number[]): Part {
    this.remembers = false
    const backward = this.backward
    const ignoresCase = this.modifiers.reduce(
      (ignores, token) => (token.includes("i") ? !/-.*i/.test(token) : ignores),
      true
    )
    const comparable = (text: string) => (ignoresCase ? text.toLowerCase() : text)

    return next =>
      this.step([next], ({ position, marks }, search) => {
        const group = groups.find(i => marks[2 * i] !== undefined && marks[2 * i + 1] !== undefined)
        const wanted = group ? search.text.slice(marks[2 * group], marks[2 * group + 1]) : ""
        search.spend(wanted.length)

        const end = backward ? position - wanted.length : position + wanted.length
        const found = search.text.slice(
          Math.max(0, Math.min(position, end)),
          Math.max(position, end)
        )
        return comparable(found) === comparable(wanted) ? { position: end, marks } : null
      })
  }

  private character(token: string): Move {
    const source = this.modifiers.reduceRight((inner, open) => `${open}${inner})`, token)
    const regex = new RegExp(source, "iy")
    const width = /^(?:[$^]|\\[bB])$/.test(token) ? 0 : 1

    if (this.backward) {
      return (text, position) => {
        regex.lastIndex = position - width
        return position >= width && regex.test(text) ? position - width : null
      }
    }
    return (text, position) => {
      regex.lastIndex = position
      return regex.test(text) ? position + width : null
    }
  }
}

/**
 * Gives the match and its groups in the first text that has any, or null without one.
 * Throws if there was none, but some text took too much work to be sure.
 */
export type BoundedRegex = (texts: Iterable<string>) => (string | undefined)[] | null

/**
 * Prepares a regex, which ignores case, for matching.
 *
 * @throws if the regex is wrong or too large
 */
export function boundedRegex(source: string): BoundedRegex {
  // The browser checks the syntax, and says what is wrong with it
  new RegExp(source, "i")

  const compiler = new Compiler(source)
  const first = compiler.compile()
  const { groups, remembers } = compiler
  // Can match only at the start. With a "|" it may be only one of the ways that does
  const isAnchored = /^\^[^|]*$/.test(source)

  const find = (search: Search): (string | undefined)[] | null => {
    const { text } = search
    const memory = search.memoryOf(first, true)

    for (let start = 0; start <= (isAnchored ? 0 : text.length); start++) {
      const end = search.run(first, { position: start, marks: [] }, memory)
      if (!end) continue

      const group = (i: number) => {
        const [from, to] = [end.marks[2 * i], end.marks[2 * i + 1]]
        return from === undefined || to === undefined ? undefined : text.slice(from, to)
      }
      return [
        text.slice(start, end.position),
        ...Array.from({ length: groups }, (_, i) => group(i + 1))
      ]
    }

    return null
  }

  return texts => {
    let workLeft = MAX_WORK
    let failure: unknown = null

    for (const text of texts) {
      // Half of what is left, so that a costly text leaves some for the others
      const search = new Search(text, workLeft / 2, remembers)
      try {
        const match = find(search)
        if (match) return match
      } catch (error) {
        failure = error
      }
      workLeft -= search.work
    }

    if (failure) throw failure
    return null
  }
}
