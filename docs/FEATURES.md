# Features

## Pinned Tabs

Pinned tabs are never moved to groups and remain at the beginning of the tab bar.

### Behavior of Pinned Tabs

- **Pinned tab created**: Stays ungrouped
- **Existing tab pinned**: Removed from group, moves to tab bar start
- **Pinned tab unpinned**: Automatically grouped based on URL
- **Pinned tab URL changed**: Stays pinned and ungrouped

### Implementation

```javascript
// In handleTabUpdate
if (tab.pinned) {
  return false // Skip grouping
}

// In background.js - detect unpinning
if (changeInfo.pinned === false) {
  await tabGroupService.handleTabUpdate(tabId)
}
```

## Groups Excluded From Auto-Grouping

Auto-grouping never touches a group whose title is on the excluded list.

Since 3.16.1 the extension also leaves alone any group it didn't create: one
whose title isn't `System`, an enabled rule's name, a title it has produced
before, or the title one of the group's tabs would be filed under. The list is
for everything else, such as a hand-made group with a title the extension
would produce.

- **Adding**: right-click a tab in the group → "Exclude group from auto-grouping".
- **Removing**: the popup and sidebar list every excluded group; removing one
  hands it back to auto-grouping if it's a group the extension would create.
- **At install**: groups that already existed the first time the extension runs
  are excluded automatically. A group present before the extension has ever run
  cannot have been created by it, so this needs no guesswork — it stops a fresh
  install from dissolving organization you built by hand.

Excluded groups are skipped by automatic grouping, by the "Group Tabs" button,
and by "Ungroup All". To dissolve one, use the browser's own right-click menu.

Titles are matched with any sort-index prefix stripped, so the "Number groups"
setting doesn't break exclusions. Renaming an excluded group ends its
exclusion — title is identity here, as everywhere else in the extension.

## Consolidating Groups Across Windows

When the same group exists in more than one window, Advanced shows a row saying
so. Clicking **Review** lists what would move; clicking again merges each group
into the window that already holds most of it.

The row only appears when something is actually split, and the two-step flow is
deliberate: **this cannot be undone.** Nothing records which window a tab came
from, so there is no way back. The preview is also a quick answer to "where did
my groups end up".

Skipped by design: groups excluded from auto-grouping, the System group, and
pinned tabs. There is no keyboard shortcut — an unrecoverable action shouldn't
be one keypress away.

## Moving a Tab to Its Group's Window

Right-click a tab and choose "Move tab to its group's window" to send it to the
window where that group already lives. There's a keyboard command for it too,
unassigned like the others.

Nothing happens automatically — grouping never moves tabs between windows on its
own. This is for when you keep windows roughly by topic and a tab lands in the
wrong one.

If several windows hold a group of that name, the largest one wins, which is
usually the main window for that topic. If no other window has it, nothing
happens.

## Waiting Until a Tab Is Viewed

Off by default. When on, a tab opened **in the background from another tab**
stays next to the tab it came from until you switch to it — then it is grouped
as usual.

This exists because filing a tab the instant it appears is what makes it seem
to vanish: you middle-click a search result, look away, and it has already been
moved to a group elsewhere in a long tab strip.

- Tabs opened in the foreground are unaffected — they are active immediately,
  so they group exactly as before.
- Tabs with no opener (address bar, bookmarks, restored sessions) are unaffected.
- "Group Tabs" files everything, including tabs still waiting to be viewed.

The grouping decision itself is unchanged — still purely a function of the URL.
Only its timing moves.

## Keyboard Shortcuts

The extension registers these commands, plus the browser's built-in "open the
popup":

| Command | Does |
| ------- | ---- |
| Turn auto-grouping on or off | Same as the Auto-Group Mode toggle |
| Group all tabs now | Same as the Group Tabs button |
| Ungroup all tabs | Same as the Ungroup All button |
| Collapse or expand all groups | Same as Collapse All, or as Expand All when there is nothing left to collapse |
| Collapse all groups | Same as the Collapse All button |
| Expand all groups | Same as the Expand All button |
| Move tab to its group's window | Same as the right-click item |

**No keys are assigned.** The manifest suggests none deliberately, so installing
the extension never takes a shortcut you already use, and nothing fires until
you assign keys yourself. Advanced → Keyboard shortcuts → "Set up" opens the
browser's own shortcut settings (`chrome://extensions/shortcuts` in Chrome,
Add-ons Manager in Firefox), which is the only place keys can be bound —
extensions cannot assign them for you.

## URL Patterns

Custom rules support advanced URL pattern matching beyond simple domains.

### Pattern Types

| Pattern | Example | Matches |
| ------- | ------- | ------- |
| Domain Only | `google.com` | `google.com/*` |
| Subdomain Wildcard | `*.google.com` | `docs.google.com/*` |
| Domain + Path | `docs.google.com/forms` | `docs.google.com/forms*` |
| TLD Wildcard | `google.**/forms` | `google.com/forms`, `google.org/forms` |
| Subdomain + TLD | `*.google.**` | `docs.google.com`, `mail.google.co.uk` |
| Path Wildcard | `site.com/**/admin` | `site.com/any/path/admin` |
| Catch-All | `*` | everything no other rule took |
| Query String | `site.com/?ticket=VZ01` | that exact query |
| Query Extraction | `site.com/?ticket={ticket}` | a group per ticket value |
| Page Title | `title:Barely Sociable` | any tab whose title says that |

### Catch-All Rules

A rule whose pattern is a lone `*` is a catch-all: a bucket for tabs nothing else
claimed. It never competes with normal rules — it is consulted only after every
other rule has declined the tab.

- **Rules-only mode**: collects every tab no rule matched.
- **Domain/sub-domain mode**: collects tabs that can't form their own group,
  i.e. domains below the minimum group size. They move to their own group once
  it forms, unless the catch-all group is protected, and come back if that group
  falls below the minimum again.
- Browser/system pages are never collected — they belong to the System group.
- Blacklist rules still win.
- Exclusions work as usual: `*` plus `!github.com` catches everything except GitHub.
- The global minimum group size does not apply to a catch-all group (it defaults
  to 1); set the rule's own minimum if you want one.

### Examples

```txt
github.com/**/issues        -> github.com/owner/repo/issues
github.com/*/*/issues/**    -> github.com/owner/repo/issues/12
*.google.**/forms           -> docs.google.com/forms
console.cloud.google.com/** -> any path on console.cloud.google.com
```

### Rule Priority

When two rules match the same tab, the one with the higher `priority` wins.
Rules default to priority `1`, and rules that tie keep creation order — so the
older rule wins, as before.

Set it in the rule editor. One caveat: an exact pattern still beats an implied
one regardless of priority. `www.example.com` wins over `example.com` matching
`www.example.com` by auto-subdomain, even if the latter has a higher priority.

### Query Strings

A pattern that contains `?` is matched against the query string as well as the
host and path, so tabs on one domain can be split by a parameter:

```txt
domain.cz/?ticket={ticket}          -> a group per ticket value
domain.cz/?ticket=VZ01              -> only that ticket
/.*domain\.cz.*ticket=([a-z0-9-]+)/ -> same, via regex; the capture names the group
/domain\.cz.*ticket=([A-Z]{2}\d+)/  -> only two letters and a number; {2} is a count
```

A regex always ignores case, so `/abc/i` and `/abc/` do the same. The flags `g`,
`m` and `s` are accepted too, and make no difference for an address.

With `{variable}` or a regex capture, the captured value becomes the group
title — so `?ticket=VZ01` and `?ticket=VZ02` land in separate groups.

The query is only consulted after host and path have failed to match, so
patterns written before this existed behave exactly as they did.

A query written straight after the host needs no path in between:

```txt
youtube.com?ab_channel=BarelySociable
```

reads as "anywhere on this host", which is why the parameter can sit anywhere
in the query. Written with a path — `youtube.com/watch?ab_channel=...` — the
parameter has to be the first one, so put a `*` before it if it might not be:
`youtube.com/watch?*ab_channel=...`.

### Hash Routes

Single-page apps often put the real route after a `#`. A pattern containing `#`
is matched against the fragment too, so those routes can be split apart:

```txt
apps.example.com/directory/#/admin/*     -> one group
apps.example.com/directory/#/analytics/* -> another
app.io/directory/#/{section}             -> a group per section
```

Write the `#` as-is — no escaping. Like the query, the fragment is only
consulted after host and path have failed to match.

### Page Titles

A pattern prefixed with `title:` is matched against the tab's title instead of
its URL. Useful when the page's address says nothing about what it is:

```txt
title:Barely Sociable      -> any tab with that text in its title
title:*- Figma             -> every Figma document
!title:*Private*           -> as an exclusion, like any other pattern
```

- The text has to appear somewhere in the title; `*` stands for any run of
  characters. Everything else, braces included, is literal.
- Matching ignores case, and the group is named after the rule.
- Titles arrive after the URL and change again on client-side navigation, so a
  tab is re-filed whenever its title changes — but only while some enabled rule
  actually matches on titles.
- There is no `{variable}` capture here: a title is prose, so
  `title:{channel} - YouTube` has no single right answer on
  `Video - Channel - YouTube`. Extraction stays on the URL side, where the
  structure makes it unambiguous.

### Common mistakes

The rule editor points these out while you type. They can still be saved.

| Pattern | Why it doesn't work | Use |
| ------- | ------------------- | --- |
| `*youtube*` | A pattern has to fit the whole domain, and `*` stops at a dot | `/youtube/` |
| `.*news.*` | A regex needs a slash at both ends | `/news/` |
| `youtube` | Matches only `http://youtube/` and sites ending in `.youtube` | `youtube.com` |
| `.youtube.com` | No address starts with a dot | `youtube.com` |
| `https://github.com/{org}` | Addresses are compared without `https://` | `github.com/{org}` |
| `/github\.com$/` | A `/` always follows the domain | `/github\.com\//` |
| `/localhost:3000/` | A regex can't see the port | `localhost:3000` |
| `192.168.*` | An IP address has four numbers | `192.168.*.*` |
| `!github.com` alone | Only leaves addresses out | add `*` |

### Limitations

- Single `**` per domain or path component
- Case-insensitive matching
- Protocol agnostic (works with http/https)
- An extraction pattern may hold at most 4 wildcards and `{variables}`
  combined.
- Regexes and extraction patterns are matched by `utils/BoundedRegex.ts`, not by
  the browser's own regex engine. That one can take hours over a regex like
  `/(a+)+$/` and can't be interrupted, and a rules file you imported from someone
  else is not something to run unbounded work for. The results are the same, but
  the work for one match has a limit, and a URL that reaches it doesn't match.
- A regex that reaches the limit on a URL of up to 100 characters would do so on
  most tabs, so it is skipped until the extension's background script restarts, and
  the console says so.
- A regex whose repeated groups add up to thousands of steps, such as
  `/((ab){100}){100}/`, is rejected when the rule is saved or imported.

## Export/Import Rules

### Export

1. Open popup -> Custom Rules -> Export
2. Downloads `auto-tab-groups-rules-YYYY-MM-DD.json`

### Import

1. Open popup -> Custom Rules -> Import
2. Select JSON file
3. Choose Replace (all existing rules deleted) or Merge (add alongside existing)

### File Format

```json
{
  "version": "1.0",
  "exportDate": "2025-06-15T12:00:00.000Z",
  "rules": {
    "rule-id": {
      "id": "rule-id",
      "name": "Rule Name",
      "domains": ["example.com", "*.subdomain.com"],
      "color": "blue",
      "enabled": true,
      "minimumTabs": 1,
      "priority": 1
    }
  },
  "totalRules": 1
}
```

### Validation

- Rule name: 1-50 characters
- At least one domain, max 20 per rule
- Valid domain format (supports wildcards)
- Valid color value

## Colors & UI

### Persistent Color Mapping

Group colors are saved persistently and restored after browser restarts.

- Colors saved when groups created or randomized
- Custom rule colors protected during "Generate New Colors"
- Automatic restoration on extension startup

### Collapse/Expand

Two stateless buttons for predictable behavior:

- **Collapse All**: Collapses all groups, except the one in view in each window
- **Expand All**: Expands all groups

## Minimum Tabs Threshold

Groups only created when minimum tab count is met.

### Configuration

- **Global Setting**: Default minimum for all domains
- **Per-Rule Setting**: Override global for specific rules.
  A rule that makes several groups, using a `{variable}` or a regex, applies its
  minimum to each of them

### Behavior of Threshold

- Below threshold: tabs remain ungrouped
- Meets threshold: group created with all matching tabs
- Falls below threshold: group disbanded, tabs ungrouped
- Only groups the extension itself would have created are disbanded. A group
  another extension or the browser's own "new group" made — anything whose
  title is not `System`, a rule's name, or a title the extension has produced
  before — is left alone, however few tabs it holds

## Focus Mode (Auto-Collapse)

Focus Mode automatically collapses inactive tab groups when switching tabs, keeping only the active tab's group expanded.

### How It Works

1. **Tab Switch Detection**: Listens to `tabs.onActivated` events
2. **Active Group Identification**: Queries browser for fresh active tab state
3. **Collapse Others**: Collapses all groups except the active tab's group
4. **Expand Active**: Expands the active group if it was collapsed

### Settings

- **Toggle**: Enable/disable via popup settings
- **Collapse Delay**: Configurable delay before collapsing (default: 300ms)

### Behavior

- Only triggers on actual tab switches (event-driven, not polling)
- Respects user intent: manually expanded groups won't auto-collapse until you switch tabs
- Active tab's group always stays expanded
- Ungrouped tabs: all groups collapse when switching to an ungrouped tab, except
  the group in view in each other window

### Reliability Mechanism

Chrome's tab API can throw "Tabs cannot be edited right now" during tab transitions. The feature uses **exponential backoff** to handle this:

| Attempt | Delay  | Cumulative |
| ------- | ------ | ---------- |
| 0       | 0ms    | 0ms        |
| 1       | 25ms   | 25ms       |
| 2       | 50ms   | 75ms       |
| 3       | 100ms  | 175ms      |
| 4       | 200ms  | 375ms      |
| 5       | 400ms  | 775ms      |

This provides ~95% reliability by extending the retry window to ~775ms while keeping fast success on quick machines.

## AI Features (On-Device via WebLLM)

All AI features run entirely on-device using [WebLLM](https://github.com/mlc-ai/web-llm) with WebGPU acceleration. No tab data leaves the browser.

### Architecture

- **AiService** (`services/ai/AiService.ts`): Orchestrator managing model lifecycle (load/unload), settings persistence, and provider delegation
- **WebLlmProvider** (`services/ai/WebLlmProvider.ts`): WebLLM backend using dynamic `import()` (never loaded until user triggers it)
- **AiResponseParser** (`utils/AiResponseParser.ts`): Robust JSON extraction with multiple fallback strategies
- **PromptTemplates** (`utils/PromptTemplates.ts`): Engineered prompts for suggestion and rule generation

### Available Models

| Model | Size | VRAM | Notes |
|-------|------|------|-------|
| Qwen2.5 3B (Recommended) | 1750 MB | 2505 MB | Best quality for tab grouping |
| Llama 3.2 3B | 1820 MB | 2264 MB | Good alternative |
| Phi-3.5 Mini 3.8B | 2150 MB | 3672 MB | Largest, most capable |

### Tab Group Suggestions

1. User clicks "Suggest Groups" in popup/sidebar
2. Background queries current window tabs (filters pinned, extension, and system URLs; caps at 50)
3. Prompt instructs model to group by **topic** (not domain) with descriptive category names
4. Model returns `{"groups": [{ groupName, tabIndices, color }]}` (JSON mode enforced)
5. Parser validates, maps indices to tab IDs, deduplicates, and normalizes colors
6. UI renders suggestion cards with "Apply" and "Create Rule" buttons

### Suggestion Caching

Suggestions persist in `browser.storage.local` so they survive popup reopens:

- After `suggestGroups`: cache saved with `appliedIndices: []`
- After `applySuggestion`: the applied suggestion's index is added to `appliedIndices`
- On popup reopen: cached suggestions render with applied ones marked "Applied!" and disabled
- Cache expires after 30 minutes
- "Dismiss" button clears cache; clicking "Suggest Groups" overwrites with fresh results

### AI Rule Generation

1. User describes a rule in natural language (e.g., "Group social media sites")
2. Background sends description + existing domains to model
3. Model returns `{ name, domains[], color }`
4. Parser validates domains and color, returns structured rule for the rules modal

### Response Parsing Strategy

The AI response parser uses multiple extraction strategies for robustness:

1. Direct JSON parse (for clean `json_object` mode output)
2. `{"groups": [...]}` wrapper extraction
3. Markdown code fence extraction
4. Brace/bracket block extraction from surrounding text
5. JSONL (one object per line) concatenation

Each suggestion is individually validated:
- Group name truncated to 30 chars
- Tab indices validated against actual tab list
- Invalid colors normalized to `blue`
- Tabs deduplicated across groups (first-wins)

### Model State Management

- Model state is **ephemeral** (service workers restart); settings are persisted to storage
- UI polls `getAiModelStatus` every 500ms during loading to show progress
- Background fires-and-forgets `loadModel()` (never awaits it in message handler)
- WebGPU capability checked before enabling the load button
