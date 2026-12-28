import { beforeEach, describe, expect, it, vi } from "vitest"
import { tabGroupState } from "../services/TabGroupState"
import { DEFAULT_STATE, type StorageSchema } from "../types/storage"
import { mockBrowser } from "./setup"

vi.mock("../utils/storage", () => ({
  getGroupColor: vi.fn().mockResolvedValue(null),
  updateGroupColor: vi.fn().mockResolvedValue(undefined),
  groupColorMapping: { getValue: vi.fn().mockResolvedValue({}) }
}))

import { tabGroupService } from "../services/TabGroupService"

const TAB_WINDOW = 1
const ACTIVE_WINDOW = 2

/**
 * The browser makes a new group in the current window unless it is given one,
 * and moves the tab there. For a background script that is the window used
 * last, which in Firefox can be a web app window without a tab bar.
 */
describe("The window a new group is made in", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    tabGroupState.updateFromStorage({
      ...DEFAULT_STATE,
      autoGroupingEnabled: true
    } as StorageSchema)
  })

  it("should be the tab's own window when another window is active", async () => {
    const tab = {
      id: 1,
      url: "https://site.com/",
      pinned: false,
      windowId: TAB_WINDOW,
      groupId: -1
    }

    mockBrowser.tabs.get.mockImplementation(async () => ({ ...tab }))
    mockBrowser.tabs.query.mockImplementation(async () => [{ ...tab }])
    mockBrowser.tabGroups.query.mockResolvedValue([])
    mockBrowser.tabGroups.update.mockResolvedValue({})
    mockBrowser.tabs.group.mockImplementation(
      async ({ createProperties }: { createProperties?: { windowId?: number } }) => {
        tab.windowId = createProperties?.windowId ?? ACTIVE_WINDOW
        tab.groupId = 100
        return tab.groupId
      }
    )

    await tabGroupService.handleTabUpdate(tab.id)

    expect(tab.groupId).toBe(100)
    expect(tab.windowId).toBe(TAB_WINDOW)
  })
})
