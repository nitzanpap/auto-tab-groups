/**
 * Loading the saved settings while the background worker starts: everything
 * that happens meanwhile waits for them, and must not undo a changed setting.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

const { loadAllStorage, stored } = vi.hoisted(() => {
  vi.stubGlobal("defineBackground", (main: () => void) => ({ main }))
  return { loadAllStorage: vi.fn(), stored: {} as Record<string, unknown> }
})

vi.mock("../utils/storage", () => ({
  loadAllStorage,
  saveAllStorage: vi.fn(async (data: Record<string, unknown>) => {
    Object.assign(stored, data)
  }),
  cachedAiSuggestions: {}
}))
vi.mock("../utils/i18n", () => ({ initI18n: vi.fn() }))
vi.mock("../services/FirstRunService", () => ({ seedProtectedGroupsOnFirstRun: vi.fn() }))
vi.mock("../services/CommandService", () => ({ handleCommand: vi.fn() }))
vi.mock("../services", async () => ({
  tabGroupState: (await import("../services/TabGroupState")).tabGroupState,
  aiService: { updateFromStorage: vi.fn() },
  contextMenuService: { initialize: vi.fn() },
  rulesService: { hasTitleRules: () => false },
  tabGroupService: {
    restoreSavedColors: vi.fn(),
    groupAllTabs: vi.fn(),
    markAsNewTab: vi.fn(),
    noteOpenedFromGroup: vi.fn(),
    isNewTabUrl: () => false,
    handleTabUpdate: vi.fn()
  }
}))

import background from "../entrypoints/background"
import { tabGroupState } from "../services/TabGroupState"
import { DEFAULT_STATE } from "../types/storage"

type Listener = (...args: unknown[]) => unknown
let onMessage: Listener
let onTabCreated: Listener

/** Starts the worker, as the browser does whenever it has been idle */
function startWorker() {
  const event = () => ({ addListener: vi.fn() })
  const created = event()
  const message = event()
  vi.stubGlobal("browser", {
    runtime: { onMessage: message },
    tabs: {
      onCreated: created,
      onUpdated: event(),
      onRemoved: event(),
      onMoved: event(),
      onActivated: event()
    }
  })
  ;(background as unknown as { main: () => void }).main()
  onMessage = message.addListener.mock.calls[0][0]
  onTabCreated = created.addListener.mock.calls[0][0]
}

const send = (message: Record<string, unknown>) =>
  new Promise(resolve => onMessage(message, {}, resolve))

describe("settings while the worker starts", () => {
  beforeEach(() => {
    Object.assign(stored, DEFAULT_STATE)
    tabGroupState.updateFromStorage(DEFAULT_STATE)
    loadAllStorage.mockReset().mockImplementation(async () => {
      const found = { ...stored }
      await new Promise(resolve => setTimeout(resolve, 5 * loadAllStorage.mock.calls.length))
      return found
    })
  })

  it("keeps a setting changed while a tab opens", async () => {
    startWorker()
    const answer = send({ action: "toggleSortGroupsAlphabetically", enabled: true })
    const opened = onTabCreated({ id: 1, url: "https://example.com/" })
    await Promise.all([answer, opened])

    expect(tabGroupState.sortGroupsAlphabetically).toBe(true)

    // Any later change saves every setting
    await send({ action: "toggleOpenTabNextToCurrent", enabled: true })
    expect(stored).toMatchObject({ sortGroupsAlphabetically: true, openTabNextToCurrent: true })
  })

  it("loads them again if that failed", async () => {
    stored.sortGroupsAlphabetically = true
    loadAllStorage.mockRejectedValueOnce(new Error("storage unavailable"))
    startWorker()
    await new Promise(resolve => setTimeout(resolve, 0))

    expect(await send({ action: "getSortGroupsAlphabetically" })).toEqual({ enabled: true })
  })
})
