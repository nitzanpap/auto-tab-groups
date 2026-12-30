import { beforeEach, describe, expect, it, vi } from "vitest"
import { mockBrowser } from "./setup"

vi.mock("../utils/storage", () => ({
  loadAllStorage: vi.fn().mockResolvedValue({}),
  saveAllStorage: vi.fn().mockResolvedValue(undefined),
  getGroupColor: vi.fn(),
  updateGroupColor: vi.fn(),
  groupColorMapping: { getValue: vi.fn().mockResolvedValue({}) }
}))

import { tabGroupState } from "../services/TabGroupState"
import { stripIndexPrefix, tabSortService } from "../services/TabSortService"
import { DEFAULT_STATE } from "../types/storage"

type StripEntry = number | "P" | "-"
type FakeTab = { id: number; groupId: number; pinned: boolean }

// A fake tab strip for the current window. tabs.query reads it and
// tabGroups.move changes it the way Firefox does, so tests check where tabs
// end up rather than which calls were made.
let strip: FakeTab[] = []

/** Sets the window's tabs, left to right: "P" pinned, "-" ungrouped, a number for a tab in that group */
function setStrip(...entries: StripEntry[]) {
  strip = entries.map((entry, i) => ({
    id: 100 + i,
    groupId: typeof entry === "number" ? entry : -1,
    pinned: entry === "P"
  }))
}

/** The strip as setStrip writes it */
function currentStrip(): StripEntry[] {
  return strip.map(tab => (tab.pinned ? "P" : tab.groupId === -1 ? "-" : tab.groupId))
}

/**
 * tabGroups.move, throwing where Firefox throws: an index among pinned tabs
 * or inside another group. Only moves to the left are modelled; Firefox
 * counts the index differently for moves to the right.
 */
async function fakeGroupMove(groupId: number, { index }: { index: number }) {
  const from = strip.findIndex(tab => tab.groupId === groupId)
  if (from === -1) throw new Error(`No group ${groupId}`)
  if (index > from) throw new Error("Unexpected move to the right")
  const rest = strip.filter(tab => tab.groupId !== groupId)
  if (rest.filter(tab => tab.pinned).length > index) throw new Error("Index among pinned tabs")
  const before = rest[index - 1]?.groupId
  if (before !== undefined && before !== -1 && before === rest[index]?.groupId) {
    throw new Error("Index in the middle of another group")
  }
  const moving = strip.filter(tab => tab.groupId === groupId)
  strip = [...rest.slice(0, index), ...moving, ...rest.slice(index)]
}

/** Groups in the current window, given ids 1, 2, 3... in the order passed */
function setGroups(...titles: Array<string | undefined>) {
  mockBrowser.tabGroups.query.mockResolvedValue(
    titles.map((title, i) => ({ id: i + 1, title, windowId: 1 }))
  )
}

describe("TabSortService", () => {
  beforeEach(() => {
    tabGroupState.updateFromStorage(DEFAULT_STATE)
    vi.clearAllMocks()
    mockBrowser.windows.getCurrent.mockResolvedValue({ id: 1 })
    strip = []
    mockBrowser.tabs.query.mockImplementation(async () =>
      strip.map((tab, index) => ({ ...tab, index }))
    )
    mockBrowser.tabGroups.move.mockImplementation(fakeGroupMove)
  })

  describe("stripIndexPrefix", () => {
    it("should strip a single-digit prefix", () => {
      expect(stripIndexPrefix("1. GitHub")).toBe("GitHub")
    })

    it("should strip a multi-digit prefix", () => {
      expect(stripIndexPrefix("10. Long Name")).toBe("Long Name")
    })

    it("should return unchanged title when no prefix exists", () => {
      expect(stripIndexPrefix("GitHub")).toBe("GitHub")
    })

    it("should return empty string unchanged", () => {
      expect(stripIndexPrefix("")).toBe("")
    })

    it("should not strip partial patterns like '1.GitHub' (no space)", () => {
      expect(stripIndexPrefix("1.GitHub")).toBe("1.GitHub")
    })

    it("should not strip non-numeric prefixes", () => {
      expect(stripIndexPrefix("a. Something")).toBe("a. Something")
    })
  })

  describe("sortGroups", () => {
    it("should sort groups alphabetically by title", async () => {
      setGroups("GitHub", "Amazon", "Docs")
      setStrip(1, 2, 3)

      await tabSortService.sortGroups()

      expect(currentStrip()).toEqual([2, 3, 1])
    })

    it("should be case-insensitive when sorting", async () => {
      setGroups("zebra", "Apple")
      setStrip(1, 2)

      await tabSortService.sortGroups()

      expect(currentStrip()).toEqual([2, 1])
    })

    it("should sort by stripped title when groups already have index prefixes", async () => {
      setGroups("2. GitHub", "1. Amazon")
      setStrip(1, 2)

      await tabSortService.sortGroups()

      expect(currentStrip()).toEqual([2, 1])
    })

    it("should handle groups with undefined titles", async () => {
      // Empty string sorts before "Alpha"
      setGroups("Alpha", undefined)
      setStrip(1, 2)

      await tabSortService.sortGroups()

      expect(currentStrip()).toEqual([2, 1])
    })

    it("should not sort when there are no groups", async () => {
      setGroups()
      setStrip("-", "-")

      await tabSortService.sortGroups()

      expect(mockBrowser.tabGroups.move).not.toHaveBeenCalled()
    })

    it("should not move when there is only one group and it comes first", async () => {
      setGroups("Solo")
      setStrip(1, 1, "-")

      await tabSortService.sortGroups()

      expect(mockBrowser.tabGroups.move).not.toHaveBeenCalled()
    })

    it("should move a lone group in front of an ungrouped tab", async () => {
      setGroups("Solo")
      setStrip("-", 1)

      await tabSortService.sortGroups()

      expect(currentStrip()).toEqual([1, "-"])
    })

    // Firefox puts a tab moved to the end of the strip into the group sitting
    // last there, so sorting must never move ungrouped tabs itself.
    it("should never move ungrouped tabs, and leave them in order after the groups", async () => {
      setGroups("A", "B")
      setStrip("-", 2, "-", 1, "-")
      const ungroupedIds = [100, 102, 104]

      await tabSortService.sortGroups()

      expect(mockBrowser.tabs.move).not.toHaveBeenCalled()
      expect(currentStrip()).toEqual([1, 2, "-", "-", "-"])
      expect(strip.filter(tab => tab.groupId === -1).map(tab => tab.id)).toEqual(ungroupedIds)
    })

    it("should keep every tab of a multi-tab group together", async () => {
      setGroups("A", "B", "C")
      setStrip(1, 1, 3, 2, 2, "-")

      await tabSortService.sortGroups()

      expect(currentStrip()).toEqual([1, 1, 2, 2, 3, "-"])
    })

    it("should place groups right after pinned tabs", async () => {
      setGroups("A", "B")
      setStrip("P", "P", 2, "-", 1)

      await tabSortService.sortGroups()

      expect(currentStrip()).toEqual(["P", "P", 1, 2, "-"])
    })

    it("should move only the group out of place when the rest are in order", async () => {
      setGroups("B", "A", "C", "D")
      setStrip(1, 2, 3, 4)

      await tabSortService.sortGroups()

      expect(currentStrip()).toEqual([2, 1, 3, 4])
      expect(mockBrowser.tabGroups.move).toHaveBeenCalledTimes(1)
    })

    it("should move a new group to its place in one move", async () => {
      setGroups("B", "C", "D", "Aardvark")
      setStrip("P", 1, 1, 2, 3, 4, "-")

      await tabSortService.sortGroups()

      expect(currentStrip()).toEqual(["P", 4, 1, 1, 2, 3, "-"])
      expect(mockBrowser.tabGroups.move).toHaveBeenCalledTimes(1)
    })

    it("should not move when groups are in order and ungrouped tabs come after them", async () => {
      setGroups("A", "B")
      setStrip("P", 1, 2, 2, "-", "-")

      await tabSortService.sortGroups()

      expect(mockBrowser.tabGroups.move).not.toHaveBeenCalled()
    })

    it("should read the strip again when it changes before the groups are moved", async () => {
      tabGroupState.indexGroupTitles = true
      setGroups("A", "B")
      setStrip("P", 1, 1, "-", 2)
      // A tab opens in group A while titles are being renamed
      mockBrowser.tabGroups.update.mockImplementationOnce(async () => {
        strip = [...strip.slice(0, 3), { id: 200, groupId: 1, pinned: false }, ...strip.slice(3)]
      })

      await tabSortService.sortGroups()

      expect(currentStrip()).toEqual(["P", 1, 1, 1, 2, "-"])
    })

    it("should stop without throwing when a move fails", async () => {
      setGroups("A", "B", "C")
      setStrip(3, 2, 1)
      mockBrowser.tabGroups.move.mockRejectedValueOnce(new Error("Group was closed"))

      await expect(tabSortService.sortGroups()).resolves.toBeUndefined()
      expect(mockBrowser.tabGroups.move).toHaveBeenCalledTimes(1)
    })

    it("should handle errors gracefully without throwing", async () => {
      mockBrowser.tabGroups.query.mockRejectedValue(new Error("API error"))

      await expect(tabSortService.sortGroups()).resolves.toBeUndefined()
    })
  })

  describe("sortGroups with Z-A direction", () => {
    beforeEach(() => {
      tabGroupState.sortGroupsDirection = "desc"
    })

    it("should sort groups in reverse alphabetical order when direction is desc", async () => {
      setGroups("Amazon", "GitHub", "Docs")
      setStrip(1, 2, 3)

      await tabSortService.sortGroups()

      expect(currentStrip()).toEqual([2, 3, 1])
    })

    it("should put ungrouped tabs after the groups in Z-A order too", async () => {
      setGroups("Amazon", "GitHub")
      setStrip(1, "-", 2)

      await tabSortService.sortGroups()

      expect(currentStrip()).toEqual([2, 1, "-"])
    })

    it("should apply index prefixes in Z-A order when indexing is enabled", async () => {
      tabGroupState.indexGroupTitles = true
      setGroups("Amazon", "GitHub")
      setStrip(1, 2)

      await tabSortService.sortGroups()

      // Z-A order means GitHub is 1, Amazon is 2
      expect(mockBrowser.tabGroups.update).toHaveBeenCalledWith(2, { title: "1. GitHub" })
      expect(mockBrowser.tabGroups.update).toHaveBeenCalledWith(1, { title: "2. Amazon" })
    })

    it("should skip moves when groups are already in Z-A order", async () => {
      setGroups("GitHub", "Docs", "Amazon")
      setStrip(1, 2, 3)

      await tabSortService.sortGroups()

      expect(mockBrowser.tabGroups.move).not.toHaveBeenCalled()
    })

    it("should fall back to A-Z order when direction is asc", async () => {
      tabGroupState.sortGroupsDirection = "asc"
      setGroups("GitHub", "Amazon")
      setStrip(1, 2)

      await tabSortService.sortGroups()

      expect(currentStrip()).toEqual([2, 1])
    })

    it("should flip A-Z to Z-A when tab-strip order differs from tabGroups.query order", async () => {
      // Regression: tabGroups.query() is stable by creation/ID, not visual
      // tab-strip order. Relying on it caused Z-A (and reverse flips) to no-op
      // after an initial sort had already been applied.
      setGroups("Youtube", "Google")
      // But visually (after a prior A-Z sort) the strip is Google, Youtube
      setStrip(2, 1)

      await tabSortService.sortGroups()

      expect(currentStrip()).toEqual([1, 2])
    })
  })

  describe("sortGroups with indexing", () => {
    beforeEach(() => {
      tabGroupState.indexGroupTitles = true
    })

    it("should apply index prefixes after sorting when indexGroupTitles is enabled", async () => {
      setGroups("GitHub", "Amazon")
      setStrip(1, 2)

      await tabSortService.sortGroups()

      // Should update titles with index prefixes in alphabetical order
      expect(mockBrowser.tabGroups.update).toHaveBeenCalledWith(2, { title: "1. Amazon" })
      expect(mockBrowser.tabGroups.update).toHaveBeenCalledWith(1, { title: "2. GitHub" })
    })

    it("should not apply index prefixes when indexGroupTitles is disabled", async () => {
      tabGroupState.indexGroupTitles = false
      setGroups("GitHub", "Amazon")
      setStrip(1, 2)

      await tabSortService.sortGroups()

      expect(mockBrowser.tabGroups.update).not.toHaveBeenCalled()
    })

    it("should apply index prefix to single group when indexGroupTitles is enabled", async () => {
      setGroups("Solo")
      setStrip(1)

      await tabSortService.sortGroups()

      // Single group should still get prefix, but no move
      expect(mockBrowser.tabGroups.update).toHaveBeenCalledWith(1, { title: "1. Solo" })
      expect(mockBrowser.tabGroups.move).not.toHaveBeenCalled()
    })

    it("should correctly re-index when a new group is added among already-indexed groups", async () => {
      // Simulate: existing groups are already indexed, a new "Extensions" group was just created
      setGroups("1. AI", "2. Comms", "3. Github", "4. System", "Extensions")
      setStrip(1, 2, 3, 4, 5)

      await tabSortService.sortGroups()

      // Sorted alphabetically: AI(1), Comms(2), Extensions(3), Github(4), System(5)
      // "1. AI" and "2. Comms" are already correct, so no update needed for those
      // Extensions gets "3.", Github shifts from "3." to "4.", System from "4." to "5."
      expect(mockBrowser.tabGroups.update).toHaveBeenCalledWith(5, { title: "3. Extensions" })
      expect(mockBrowser.tabGroups.update).toHaveBeenCalledWith(3, { title: "4. Github" })
      expect(mockBrowser.tabGroups.update).toHaveBeenCalledWith(4, { title: "5. System" })
      // AI and Comms already have correct prefixes — should NOT be updated
      expect(mockBrowser.tabGroups.update).not.toHaveBeenCalledWith(1, expect.anything())
      expect(mockBrowser.tabGroups.update).not.toHaveBeenCalledWith(2, expect.anything())
      expect(currentStrip()).toEqual([1, 2, 5, 3, 4])
    })

    it("should leave a group without a name alone and number the rest", async () => {
      // A group has no name for a moment after it is created. Numbering it then
      // would overwrite the name it is about to get with just a number.
      setGroups("", "1. AWS", undefined, "2. GitHub")
      await tabSortService.sortGroups()

      expect(mockBrowser.tabGroups.update).not.toHaveBeenCalled()
    })

    it("should clear a number that an unnamed group got from an earlier version", async () => {
      setGroups("1. ", "2. AWS")
      setStrip(1, 2)
      await tabSortService.sortGroups()

      expect(mockBrowser.tabGroups.update.mock.calls).toEqual([
        [1, { title: "" }],
        [2, { title: "1. AWS" }]
      ])
    })

    it("should strip old prefixes before re-indexing", async () => {
      // Groups with stale/wrong indices
      setGroups("3. AI", "1. Comms")
      setStrip(1, 2)

      await tabSortService.sortGroups()

      // Should assign correct indices based on alphabetical order
      expect(mockBrowser.tabGroups.update).toHaveBeenCalledWith(1, { title: "1. AI" })
      expect(mockBrowser.tabGroups.update).toHaveBeenCalledWith(2, { title: "2. Comms" })
    })

    it("should skip title update when title already has correct prefix", async () => {
      setGroups("1. AI", "2. Comms")
      setStrip(1, 2)

      await tabSortService.sortGroups()

      // Titles already correct — no update calls needed
      expect(mockBrowser.tabGroups.update).not.toHaveBeenCalled()
    })

    it("should correctly index groups with the same starting letter", async () => {
      setGroups("Assets", "AI", "Amazon")
      setStrip(1, 2, 3)

      await tabSortService.sortGroups()

      // Alphabetical: AI, Amazon, Assets
      expect(mockBrowser.tabGroups.update).toHaveBeenCalledWith(2, { title: "1. AI" })
      expect(mockBrowser.tabGroups.update).toHaveBeenCalledWith(3, { title: "2. Amazon" })
      expect(mockBrowser.tabGroups.update).toHaveBeenCalledWith(1, { title: "3. Assets" })
    })

    it("should update titles before moving groups", async () => {
      const callOrder: string[] = []
      mockBrowser.tabGroups.update.mockImplementation(() => {
        callOrder.push("update")
        return Promise.resolve({})
      })
      mockBrowser.tabGroups.move.mockImplementation((groupId: number, props: { index: number }) => {
        callOrder.push("move")
        return fakeGroupMove(groupId, props)
      })
      setGroups("B", "A")
      setStrip(1, 2)

      await tabSortService.sortGroups()

      // All updates should come before all moves
      const firstMove = callOrder.indexOf("move")
      const lastUpdate = callOrder.lastIndexOf("update")
      expect(firstMove).toBeGreaterThan(-1)
      expect(lastUpdate).toBeLessThan(firstMove)
    })
  })

  describe("stripAllIndexPrefixes", () => {
    it("should remove prefixes from all groups", async () => {
      setGroups("1. AI", "2. Communications")

      await tabSortService.stripAllIndexPrefixes()

      expect(mockBrowser.tabGroups.update).toHaveBeenCalledWith(1, { title: "AI" })
      expect(mockBrowser.tabGroups.update).toHaveBeenCalledWith(2, {
        title: "Communications"
      })
    })

    it("should skip groups that have no prefix", async () => {
      setGroups("AI", "3. Communications")

      await tabSortService.stripAllIndexPrefixes()

      expect(mockBrowser.tabGroups.update).toHaveBeenCalledTimes(1)
      expect(mockBrowser.tabGroups.update).toHaveBeenCalledWith(2, {
        title: "Communications"
      })
    })

    it("should handle errors gracefully", async () => {
      mockBrowser.tabGroups.query.mockRejectedValue(new Error("API error"))

      await expect(tabSortService.stripAllIndexPrefixes()).resolves.toBeUndefined()
    })
  })

  describe("when groups change during a sort", () => {
    /** Runs this while the browser is still busy with the first group moved */
    function duringFirstMove(action: () => void) {
      mockBrowser.tabGroups.move.mockImplementationOnce(async (groupId, properties) => {
        action()
        await new Promise(resolve => setTimeout(resolve, 80))
        await fakeGroupMove(groupId, properties)
      })
    }

    /** Groups in the current window whose titles can be changed */
    function setLiveGroups(...titles: string[]) {
      const groups = titles.map((title, i) => ({ id: i + 1, title, windowId: 1 }))
      mockBrowser.tabGroups.query.mockImplementation(async () => groups.map(g => ({ ...g })))
      mockBrowser.tabGroups.update.mockImplementation(async (id, { title }) => {
        groups[id - 1].title = title
      })
      return groups
    }

    it("should put a new group in its place, not undo that with the old order", async () => {
      tabGroupState.indexGroupTitles = true
      const groups = setLiveGroups("Kiwi", "Zeta", "System", "Alpha")
      setStrip(1, 2, 3, 4)

      let second: Promise<void> | undefined
      duringFirstMove(() => {
        groups.push({ id: 5, title: "Omega", windowId: 1 })
        strip = [...strip, { id: 200, groupId: 5, pinned: false }]
        second = tabSortService.sortGroups()
      })
      await tabSortService.sortGroups()
      await second

      expect(currentStrip()).toEqual([4, 1, 5, 3, 2])
      expect(groups.map(g => g.title)).toEqual([
        "2. Kiwi",
        "5. Zeta",
        "4. System",
        "1. Alpha",
        "3. Omega"
      ])
    })

    it("should leave no numbers behind when they are turned off", async () => {
      tabGroupState.indexGroupTitles = true
      const groups = setLiveGroups("B", "A", "C")
      setStrip(1, 2, 3)

      let stripping: Promise<void> | undefined
      const rename = mockBrowser.tabGroups.update.getMockImplementation()
      mockBrowser.tabGroups.update.mockImplementationOnce(async (...args) => {
        tabGroupState.indexGroupTitles = false
        stripping = tabSortService.stripAllIndexPrefixes()
        await new Promise(resolve => setTimeout(resolve, 20))
        await rename?.(...args)
      })
      await tabSortService.sortGroups()
      await stripping

      expect(groups.map(g => g.title)).toEqual(["B", "A", "C"])
    })

    it("should sort the window in use when asked, not a later one", async () => {
      const sortedWindows: number[] = []
      mockBrowser.tabGroups.query.mockImplementation(async ({ windowId }) => {
        sortedWindows.push(windowId)
        return []
      })

      const sorts = [tabSortService.sortGroups(3), tabSortService.sortGroups()]
      mockBrowser.windows.getCurrent.mockResolvedValue({ id: 2 })
      sorts.push(tabSortService.sortGroups())
      await Promise.all(sorts)

      expect(sortedWindows.sort()).toEqual([1, 2, 3])
    })

    it("should number groups again when numbers are turned off and back on", async () => {
      tabGroupState.indexGroupTitles = true
      const groups = setLiveGroups("B", "A")
      setStrip(1, 2)

      const changes: Promise<void>[] = []
      duringFirstMove(() => {
        changes.push(tabSortService.sortGroups())
        setTimeout(() => {
          tabGroupState.indexGroupTitles = false
          changes.push(tabSortService.stripAllIndexPrefixes())
          tabGroupState.indexGroupTitles = true
          changes.push(tabSortService.sortGroups())
        }, 20)
      })
      await tabSortService.sortGroups()
      await Promise.all(changes)

      expect(groups.map(g => g.title)).toEqual(["2. B", "1. A"])
    })

    it("should sort once for all the changes that came in meanwhile", async () => {
      setLiveGroups("B", "A")
      setStrip(1, 2)

      const sorts: Promise<void>[] = []
      duringFirstMove(() => {
        for (let i = 0; i < 20; i++) sorts.push(tabSortService.sortGroups())
      })
      await tabSortService.sortGroups()
      await Promise.all(sorts)

      expect(mockBrowser.tabGroups.query).toHaveBeenCalledTimes(2)
    })
  })

  describe("applySorting", () => {
    it("should call sortGroups when sortGroupsAlphabetically is enabled", async () => {
      tabGroupState.sortGroupsAlphabetically = true
      setGroups("B", "A")
      setStrip(1, 2)

      await tabSortService.applySorting()

      expect(currentStrip()).toEqual([2, 1])
    })

    it("should not call sortGroups when sortGroupsAlphabetically is disabled", async () => {
      tabGroupState.sortGroupsAlphabetically = false

      await tabSortService.applySorting()

      expect(mockBrowser.tabGroups.move).not.toHaveBeenCalled()
    })
  })

  describe("Firefox compatibility", () => {
    it("should not sort when browser.tabGroups.move is not available", async () => {
      const originalMove = mockBrowser.tabGroups.move
      delete (mockBrowser.tabGroups as Record<string, unknown>).move

      await tabSortService.sortGroups()

      expect(mockBrowser.tabGroups.query).not.toHaveBeenCalled()

      // Restore
      mockBrowser.tabGroups.move = originalMove
    })
  })
})
