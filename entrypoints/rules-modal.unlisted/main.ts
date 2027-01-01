import "./style.css"
import type { PatternConflict, RuleData, TabGroupColor, UserLocale } from "../../types"
import {
  applyDirectionToDom,
  applyI18nToDom,
  initI18n,
  resolveEffectiveLocale,
  t
} from "../../utils/i18n"
import { getPatternWarnings } from "../../utils/PatternWarnings"
import { urlPatternMatcher } from "../../utils/UrlPatternMatcher"

// Get URL parameters
const urlParams = new URLSearchParams(window.location.search)
const isEditMode = urlParams.get("edit") === "true"
const ruleId = urlParams.get("ruleId")

// Parameters for "Create from Group" mode
const isFromGroup = urlParams.get("fromGroup") === "true"
const groupName = urlParams.get("name") || ""
const groupColor = urlParams.get("color") || "blue"
const simpleDomains = urlParams.get("domains")?.split(",").filter(Boolean) || []
const explicitUrls = urlParams.get("urls")?.split(",").filter(Boolean) || []

// DOM Elements
const modalTitle = document.getElementById("modalTitle") as HTMLHeadingElement
const ruleForm = document.getElementById("ruleForm") as HTMLFormElement
const ruleNameInput = document.getElementById("ruleName") as HTMLInputElement
const rulePatternsInput = document.getElementById("rulePatterns") as HTMLTextAreaElement
const ruleColorInput = document.getElementById("ruleColor") as HTMLInputElement
const colorPicker = document.getElementById("colorPicker") as HTMLDivElement
const ruleEnabledCheckbox = document.getElementById("ruleEnabled") as HTMLInputElement
const rulePriorityInput = document.getElementById("rulePriority") as HTMLInputElement
const ruleMinimumTabsInput = document.getElementById("ruleMinimumTabs") as HTMLInputElement
const minimumTabsField = document.getElementById("minimumTabsField") as HTMLDivElement
const colorGroup = document.getElementById("colorGroup") as HTMLDivElement

// Blacklist mode — determined by URL param, not a checkbox
const isBlacklistMode = urlParams.get("blacklist") === "true"
const saveButton = document.getElementById("saveButton") as HTMLButtonElement
const cancelButton = document.getElementById("cancelButton") as HTMLButtonElement
const patternFeedback = document.getElementById("patternFeedback") as HTMLDivElement

// AI Assist elements
const aiDescription = document.getElementById("aiDescription") as HTMLTextAreaElement
const aiGenerateBtn = document.getElementById("aiGenerateBtn") as HTMLButtonElement
const aiAssistStatus = document.getElementById("aiAssistStatus") as HTMLDivElement
const isAiAssist = urlParams.get("aiAssist") === "true"

// Pattern mode toggle elements (for "Create from Group" mode)
const patternModeToggle = document.getElementById("patternModeToggle") as HTMLDivElement
const simpleModeBtn = document.getElementById("simpleModeBtn") as HTMLButtonElement
const explicitModeBtn = document.getElementById("explicitModeBtn") as HTMLButtonElement
const modeHint = document.getElementById("modeHint") as HTMLDivElement

// Conflict warning elements
const conflictWarning = document.getElementById("conflictWarning") as HTMLDivElement
const conflictList = document.getElementById("conflictList") as HTMLDivElement
const conflictResolutions = document.getElementById("conflictResolutions") as HTMLDivElement
const resolutionList = document.getElementById("resolutionList") as HTMLUListElement
const saveAnywayBtn = document.getElementById("saveAnywayBtn") as HTMLButtonElement
const goBackBtn = document.getElementById("goBackBtn") as HTMLButtonElement

// Half a pattern often looks wrong, so warnings wait for a pause in typing
const WARNING_DELAY_MS = 600
let warningTimer: ReturnType<typeof setTimeout> | undefined

// Validate patterns in real-time
function validatePatternsWhileTyping(): void {
  validatePatterns(false)
  clearTimeout(warningTimer)
  warningTimer = setTimeout(validatePatterns, WARNING_DELAY_MS)
}

function validatePatterns(showWarnings = true): void {
  const patterns = rulePatternsInput.value
    .split("\n")
    .map(p => p.trim())
    .filter(p => p)

  if (patterns.length === 0) {
    patternFeedback.textContent = ""
    patternFeedback.className = "pattern-feedback"
    return
  }

  const errors: string[] = []
  for (const pattern of patterns) {
    const validation = urlPatternMatcher.validatePattern(pattern)
    if (!validation.isValid) {
      errors.push(`"${pattern}": ${validation.error}`)
    }
  }

  const warnings = showWarnings && errors.length === 0 ? getPatternWarnings(patterns) : []

  if (errors.length > 0) {
    patternFeedback.textContent = errors.join("; ")
    patternFeedback.className = "pattern-feedback error"
  } else if (warnings.length > 0) {
    patternFeedback.textContent = warnings.join("\n")
    patternFeedback.className = "pattern-feedback warning"
  } else {
    const includeCount = patterns.filter(p => !p.startsWith("!")).length
    const excludeCount = patterns.filter(p => p.startsWith("!")).length
    const total = includeCount + excludeCount
    const parts = [`${includeCount} include`]
    if (excludeCount > 0) {
      parts.push(`${excludeCount} exclude`)
    }
    patternFeedback.textContent = `${parts.join(", ")} pattern${total === 1 ? "" : "s"}`
    patternFeedback.className = "pattern-feedback success"
  }
}

// Helper function for sending messages
function sendMessage<T = Record<string, unknown>>(message: Record<string, unknown>): Promise<T> {
  return new Promise(resolve => {
    browser.runtime.sendMessage(message, resolve)
  })
}

// Load existing rule for editing
async function loadExistingRule(): Promise<void> {
  if (!isEditMode || !ruleId) return

  try {
    const response = await sendMessage<{
      customRules?: Record<string, RuleData>
    }>({
      action: "getCustomRules"
    })

    if (response?.customRules?.[ruleId]) {
      const rule = response.customRules[ruleId]
      ruleNameInput.value = rule.name
      rulePatternsInput.value = rule.domains.join("\n")
      setColorPickerValue(rule.color || "blue")
      ruleEnabledCheckbox.checked = rule.enabled !== false
      rulePriorityInput.value = String(rule.priority ?? 1)
      ruleMinimumTabsInput.value =
        rule.minimumTabs === null || rule.minimumTabs === undefined ? "" : String(rule.minimumTabs)
      validatePatterns()
    }
  } catch (error) {
    console.error("Error loading rule:", error)
    alert(t("ruleModalFailedToLoad", "Failed to load rule for editing"))
  }
}

// Build RuleData from form inputs
function buildRuleData(): RuleData | null {
  const patterns = rulePatternsInput.value
    .split("\n")
    .map(p => p.trim())
    .filter(p => p)
  const color = ruleColorInput.value as TabGroupColor
  const enabled = ruleEnabledCheckbox.checked

  if (patterns.length === 0) {
    alert(t("ruleModalEnterPattern", "Please enter at least one URL pattern"))
    return null
  }

  const name = isBlacklistMode ? "" : ruleNameInput.value.trim()
  if (!isBlacklistMode && !name) {
    alert(t("ruleModalEnterName", "Please enter a rule name"))
    return null
  }

  const priority = Number.parseInt(rulePriorityInput.value, 10)
  if (Number.isNaN(priority) || priority < 1) {
    alert(t("ruleModalInvalidPriority", "Priority must be a whole number of 1 or more"))
    return null
  }

  // Empty means "use the global setting" — null tells the background to clear
  // any per-rule override, which undefined would leave in place.
  const rawMinimumTabs = ruleMinimumTabsInput.value.trim()
  let minimumTabs: number | null = null
  if (rawMinimumTabs !== "") {
    minimumTabs = Number.parseInt(rawMinimumTabs, 10)
    if (Number.isNaN(minimumTabs) || minimumTabs < 1 || minimumTabs > 10) {
      alert(t("ruleModalInvalidMinimumTabs", "Minimum tabs must be a number between 1 and 10"))
      return null
    }
  }

  return {
    name,
    domains: patterns,
    color,
    enabled,
    priority,
    // Blacklist rules never form groups, so a minimum tab count is meaningless
    minimumTabs: isBlacklistMode ? null : minimumTabs,
    isBlacklist: isBlacklistMode
  }
}

// Persist rule to background
async function persistRule(ruleData: RuleData): Promise<void> {
  let response: { success?: boolean; error?: string }

  if (isEditMode && ruleId) {
    response = await sendMessage({
      action: "updateCustomRule",
      ruleId,
      ruleData
    })
  } else {
    response = await sendMessage({
      action: "addCustomRule",
      ruleData
    })
  }

  if (response?.success) {
    window.close()
  } else {
    alert(response?.error || t("ruleModalFailedToSave", "Failed to save rule"))
  }
}

// Render conflict items in the warning UI
function renderConflicts(
  conflicts: readonly PatternConflict[],
  resolutions: readonly string[]
): void {
  conflictList.innerHTML = ""
  for (const conflict of conflicts) {
    const item = document.createElement("div")
    item.className = "conflict-item"

    const badge = document.createElement("span")
    badge.className = "conflict-type"
    badge.textContent = conflict.conflictType.replace(/_/g, " ")

    item.appendChild(badge)
    item.appendChild(document.createTextNode(conflict.description))
    conflictList.appendChild(item)
  }

  if (resolutions.length > 0) {
    resolutionList.innerHTML = ""
    for (const resolution of resolutions) {
      const li = document.createElement("li")
      li.textContent = resolution
      resolutionList.appendChild(li)
    }
    conflictResolutions.classList.remove("hidden")
  } else {
    conflictResolutions.classList.add("hidden")
  }

  ruleForm.classList.add("hidden")
  conflictWarning.classList.remove("hidden")
}

// Hide conflict warning and show form again
function hideConflictWarning(): void {
  conflictWarning.classList.add("hidden")
  ruleForm.classList.remove("hidden")
}

// Save rule — checks for conflicts before persisting
async function saveRule(event: Event): Promise<void> {
  event.preventDefault()

  const ruleData = buildRuleData()
  if (!ruleData) return

  saveButton.disabled = true
  saveButton.textContent = t("ruleModalChecking", "Checking...")

  try {
    const analysis = await sendMessage<{
      success: boolean
      hasConflicts: boolean
      conflicts: PatternConflict[]
      resolutions: string[]
      error?: string
    }>({
      action: "analyzeRuleConflicts",
      ruleData,
      excludeRuleId: isEditMode ? ruleId : undefined
    })

    if (analysis?.hasConflicts && analysis.conflicts.length > 0) {
      renderConflicts(analysis.conflicts, analysis.resolutions)

      // Wait for user decision
      const proceed = await new Promise<boolean>(resolve => {
        const onSaveAnyway = (): void => {
          saveAnywayBtn.removeEventListener("click", onSaveAnyway)
          goBackBtn.removeEventListener("click", onGoBack)
          resolve(true)
        }
        const onGoBack = (): void => {
          saveAnywayBtn.removeEventListener("click", onSaveAnyway)
          goBackBtn.removeEventListener("click", onGoBack)
          resolve(false)
        }
        saveAnywayBtn.addEventListener("click", onSaveAnyway)
        goBackBtn.addEventListener("click", onGoBack)
      })

      hideConflictWarning()

      if (!proceed) {
        return
      }
    }

    await persistRule(ruleData)
  } catch (error) {
    console.error("Error saving rule:", error)
    alert(`Failed to save rule: ${(error as Error).message}`)
  } finally {
    saveButton.disabled = false
    saveButton.textContent = isEditMode
      ? t("ruleModalUpdate", "Update Rule")
      : t("ruleModalSave", "Save Rule")
  }
}

// Cancel and close
function cancel(): void {
  window.close()
}

// Color picker helpers
// Apply blacklist mode UI adjustments
function applyBlacklistMode(): void {
  if (!isBlacklistMode) return
  colorGroup.style.display = "none"
  minimumTabsField.style.display = "none"
  ruleNameInput.required = false
  const ruleNameGroup = ruleNameInput.closest(".form-group")
  if (ruleNameGroup) (ruleNameGroup as HTMLElement).style.display = "none"
  const aiAssistSection = document.getElementById("aiAssistSection")
  if (aiAssistSection) aiAssistSection.style.display = "none"
}

function setColorPickerValue(color: string): void {
  ruleColorInput.value = color

  // Update active state on buttons
  const buttons = colorPicker.querySelectorAll(".color-btn")
  buttons.forEach(btn => {
    const btnColor = btn.getAttribute("data-color")
    btn.classList.toggle("active", btnColor === color)
  })
}

function setupColorPicker(): void {
  colorPicker.addEventListener("click", e => {
    const target = e.target as HTMLElement
    if (target.classList.contains("color-btn")) {
      const color = target.getAttribute("data-color")
      if (color) {
        setColorPickerValue(color)
      }
    }
  })
}

// Pre-populate form from group data
function loadFromGroup(): void {
  if (!isFromGroup) return

  // Pre-populate form fields
  ruleNameInput.value = groupName
  setColorPickerValue(groupColor)
  rulePatternsInput.value = simpleDomains.join("\n")

  // Show the pattern mode toggle
  patternModeToggle.classList.remove("hidden")

  // Validate the pre-filled patterns
  validatePatterns()
}

// Set up pattern mode toggle functionality
function setupPatternModeToggle(): void {
  if (!isFromGroup) return

  simpleModeBtn.addEventListener("click", () => {
    rulePatternsInput.value = simpleDomains.join("\n")
    simpleModeBtn.classList.add("active")
    explicitModeBtn.classList.remove("active")
    modeHint.textContent = t("ruleModalSimpleModeHint", "Groups all pages from these base domains")
    validatePatterns()
  })

  explicitModeBtn.addEventListener("click", () => {
    rulePatternsInput.value = explicitUrls.join("\n")
    explicitModeBtn.classList.add("active")
    simpleModeBtn.classList.remove("active")
    modeHint.textContent = t("ruleModalExplicitModeHint", "Only matches these exact URLs")
    validatePatterns()
  })
}

// AI Assist: Check if AI model is available and update button state
async function checkAiAvailability(): Promise<void> {
  try {
    const response = await sendMessage<{
      modelStatus?: { status: string }
    }>({ action: "getAiModelStatus" })

    const isReady = response?.modelStatus?.status === "ready"
    aiGenerateBtn.disabled = !isReady

    if (!isReady) {
      aiAssistStatus.textContent = t(
        "ruleModalAiNeedsModel",
        "Load an AI model from the popup's AI Features section to use AI Assist"
      )
      aiAssistStatus.className = "ai-assist-status info"
    } else {
      aiAssistStatus.textContent = ""
      aiAssistStatus.className = "ai-assist-status"
    }
  } catch {
    aiGenerateBtn.disabled = true
  }
}

// AI Assist: Get current patterns from textarea for context
function getCurrentPatterns(): string[] {
  return rulePatternsInput.value
    .split("\n")
    .map(p => p.trim())
    .filter(p => p)
}

// AI Assist: Generate rule from natural language description
async function generateRuleFromDescription(): Promise<void> {
  const description = aiDescription.value.trim()
  if (!description) {
    aiAssistStatus.textContent = t("ruleModalAiEnterDescription", "Please enter a description")
    aiAssistStatus.className = "ai-assist-status error"
    return
  }

  aiGenerateBtn.disabled = true
  aiGenerateBtn.textContent = t("ruleModalGenerating", "Generating...")
  aiGenerateBtn.classList.add("generating")
  aiAssistStatus.textContent = t("ruleModalAiThinking", "AI is thinking...")
  aiAssistStatus.className = "ai-assist-status info"

  try {
    const response = await sendMessage<{
      success: boolean
      rule?: { name: string; domains: string[]; color: string }
      error?: string
      warnings?: string[]
    }>({
      action: "generateRule",
      description,
      existingDomains: getCurrentPatterns()
    })

    if (response?.success && response.rule) {
      ruleNameInput.value = response.rule.name
      rulePatternsInput.value = response.rule.domains.join("\n")
      setColorPickerValue(response.rule.color || "blue")
      validatePatterns()

      const warningText =
        response.warnings && response.warnings.length > 0
          ? ` (${response.warnings.join("; ")})`
          : ""
      aiAssistStatus.textContent = `${t("ruleModalAiGenerated", "Rule generated! Review and edit below, then save.")}${warningText}`
      aiAssistStatus.className = "ai-assist-status success"
    } else {
      aiAssistStatus.textContent =
        response?.error ||
        t("ruleModalAiGenerateError", "Failed to generate rule. Try rephrasing your description.")
      aiAssistStatus.className = "ai-assist-status error"
    }
  } catch (error) {
    aiAssistStatus.textContent = `${t("ruleModalAiGenerateError", "Failed to generate rule")}: ${(error as Error).message}`
    aiAssistStatus.className = "ai-assist-status error"
  } finally {
    aiGenerateBtn.disabled = false
    aiGenerateBtn.textContent = t("ruleModalAiGenerate", "Generate")
    aiGenerateBtn.classList.remove("generating")
  }
}
/**
 * Applies the title and save-button text for the current mode.
 *
 * This has to run *after* applyI18nToDom(): that pass re-translates every
 * [data-i18n] element, so anything written to the title earlier — during
 * blacklist, edit or from-group setup — would be overwritten by the generic
 * "Create Custom Rule". Running it here also guarantees t() sees the loaded
 * override catalog rather than falling back to the browser UI locale.
 */
function applyModeText(): void {
  if (isBlacklistMode) {
    modalTitle.textContent = isEditMode
      ? t("blacklistEditTitle", "Edit Blacklist Rule")
      : t("blacklistAddButton", "Add to Blacklist")
  } else if (isEditMode) {
    modalTitle.textContent = t("ruleModalEditTitle", "Edit Custom Rule")
  } else if (isFromGroup) {
    modalTitle.textContent = t("contextMenuCreateRuleFromGroup", "Create Rule from Group")
  }

  saveButton.textContent = isEditMode
    ? t("ruleModalUpdate", "Update Rule")
    : t("ruleModalSave", "Save Rule")
}
// Initialize — resolve locale from background, load override catalog if any,
// then translate the DOM and set text direction.
;(async () => {
  const resp = await sendMessage<{ locale?: UserLocale }>({ action: "getUserLocale" })
  const locale: UserLocale = resp?.locale ?? "auto"
  await initI18n(locale)
  applyI18nToDom()
  applyDirectionToDom(resolveEffectiveLocale(locale))

  // Both call t(), so they wait for the catalog and for the translation pass
  applyModeText()
  checkAiAvailability()
})()
setupColorPicker()
loadExistingRule()
loadFromGroup()
setupPatternModeToggle()

// Auto-focus AI description when opened via AI Assist entry point
if (isAiAssist) {
  aiDescription.focus()
}

// Event listeners
ruleForm.addEventListener("submit", saveRule)
cancelButton.addEventListener("click", cancel)
rulePatternsInput.addEventListener("input", validatePatternsWhileTyping)
aiGenerateBtn.addEventListener("click", generateRuleFromDescription)
aiDescription.addEventListener("focus", checkAiAvailability)

// Apply blacklist mode UI if opened via blacklist param
applyBlacklistMode()
