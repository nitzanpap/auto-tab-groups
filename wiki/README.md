# Using Auto Tab Groups

A practical guide to getting the most out of the extension. For every option
in detail, see the [feature reference](https://github.com/nitzanpap/auto-tab-groups/blob/master/docs/FEATURES.md).

- [What it does out of the box](#what-it-does-out-of-the-box)
- [Where the controls are](#where-the-controls-are)
- [Choose how tabs are grouped](#choose-how-tabs-are-grouped)
- [Custom rules](#custom-rules)
- [Groups you make yourself](#groups-you-make-yourself)
- [Stay focused in a busy window](#stay-focused-in-a-busy-window)
- [Working with several windows](#working-with-several-windows)
- [Keyboard shortcuts](#keyboard-shortcuts)
- [AI features](#ai-features)
- [Setups that work well](#setups-that-work-well)
- [When something looks wrong](#when-something-looks-wrong)

## What it does out of the box

Once installed, it groups every tab by site as you browse:

- Tabs from the same site share a group named after it: `github.com` tabs go
  into **Github**.
- Browser pages (settings, extensions, new tabs) go into a **System** group.
- Pinned tabs are never grouped.
- Groups that existed before you installed the extension are left alone.

Each group keeps its color, including after a restart.

## Where the controls are

- **Popup:** click the extension's icon in the toolbar.
- **Sidebar:** the same controls in Chrome's side panel or Firefox's sidebar.
  Handy when you adjust settings while watching your tabs.
- **Right-click menu:** right-click a page and open **Auto Tab Groups** for
  actions on the current tab and its group. In Firefox the same items also
  appear when you right-click a tab in the tab bar.

The buttons at the top of the popup:

| Button | Does |
| ------ | ---- |
| Group Tabs | Groups every tab in the window now |
| Ungroup All | Ungroups the extension's own groups |
| Generate New Colors | Gives each group a new random color; rule colors stay |
| Collapse All / Expand All | Collapses or expands every group. The group you're viewing in each window stays open |

## Choose how tabs are grouped

**Group by** decides what makes a group. The sidebar shows the same options as
Rules only, Domain and Sub-domain.

| Option | Groups |
| ------ | ------ |
| Rules & Domain (default) | Your rules first, then one group per site |
| Rules & Sub-domain | Your rules first, then one group per sub-domain, so `docs.google.com` and `mail.google.com` are separate |
| Rules only | Only tabs a rule matches; everything else stays ungrouped. A tab leaves its group when it goes to a page no rule matches, unless you put it there yourself |

**Minimum tabs to form a group** is the setting that most changes how tidy the
tab bar feels. At 1, every site gets a group as soon as it has one tab. At 2 or
3, single tabs from one-off sites stay ungrouped, and a group appears once a
site has enough tabs. If a group drops below the minimum, it's ungrouped again.

Two more switches decide what happens to browser pages:

- **Group browser pages under "System"**
- **Group new empty tabs under "System"**: turn this off if you'd rather keep a
  new tab where you opened it until you load a page in it.

## Custom rules

Rules put several sites in one named group, such as `slack.com`,
`teams.microsoft.com` and `zoom.us` all in **Meetings**. A rule always wins over
grouping by site.

### Making a rule

- **From the popup:** Custom Rules → **Add New Rule**. Give it a name, a color,
  and one pattern per line.
- **From a group you already have:** right-click a page in that group →
  **Create Rule from Group**. The rule starts with the group's sites filled in.
- **Adding a site to a rule:** right-click a page → **Add Tab to Existing
  Rule**.

### Patterns

**Simple** mode takes plain domains: `google.com` covers every page on it.
**Explicit** mode takes full URL patterns:

| Pattern | Matches |
| ------- | ------- |
| `*.google.com` | Any sub-domain, such as `docs.google.com` |
| `docs.google.com/forms` | Only Google Forms pages |
| `github.com/**/issues` | Issue pages in any repository |
| `jira.example.com/?ticket={ticket}` | One group per ticket, named after it |
| `title:- Figma` | Any tab whose title contains "- Figma" |
| `!github.com` | Leaves GitHub out of a rule that would otherwise match it |
| `/youtube/` | Any address that contains "youtube" |
| `*` | Catch-all: every tab no other rule took |

Note that `*youtube*` does not mean "contains": a `*` stops at a dot. The rule
editor warns you when a pattern won't match what it seems to.

More patterns, including hash routes and regular expressions, are in
the [feature reference](https://github.com/nitzanpap/auto-tab-groups/blob/master/docs/FEATURES.md#url-patterns).

### Rule options

- **Priority:** when two rules match the same tab, the higher number wins.
- **Minimum tabs:** overrides the global minimum for this rule's group.
- **Enabled:** switch a rule off without deleting it.

### Blacklist

A blacklisted site is never grouped. Right-click a page → **Add to Blacklist**,
or add one in the popup's Blacklist section.

### Back up and share rules

**Export** saves your rules to a JSON file; **Import** loads one, either merged
with your rules or replacing them. Export before a big reorganization, or to
copy rules to another computer.

## Groups you make yourself

Name a group yourself and the extension won't touch it. It doesn't pull tabs
out of it, and "Ungroup All" leaves it standing. The same goes for groups
another extension manages.

This works as long as the group's title is one the extension wouldn't produce.
A hand-made group called "Github" looks like one of the extension's own. To
keep any group out of auto-grouping, whatever its name, right-click a page in
it → **Exclude group from auto-grouping**. Excluded groups are listed in the
popup, where you can remove them again. Renaming an excluded group ends the
exclusion.

## Stay focused in a busy window

- **Auto-collapse inactive groups:** only the group of the tab you're on stays
  open. **Collapse delay** waits a moment before collapsing, if instant feels
  jumpy.
- **Keep groups sorted alphabetically:** groups stay in A–Z (or Z–A) order,
  with ungrouped tabs after them.
- **Number groups:** adds each group's position to its title (1. AI, 2. Docs).
- **Open new tabs next to current tab:** a tab opened from a group lands next to
  the tab you opened it from, not at the end of the group.
- **Wait until I view a new tab before grouping it:** a tab you open in the
  background (for example by middle-clicking search results) stays next to the
  tab it came from until you switch to it. Useful when tabs seem to vanish into
  groups far along the tab bar.

## Working with several windows

Grouping happens within each window, so a site you browse in two windows gets a
group in each.

- **Move tab to its group's window:** right-click a page → **Move tab to its
  group's window** sends the tab to the window that already has its group.
- **Merging split groups:** when the same group is spread across windows, the
  Advanced section says so. **Review** shows what would move, and **Merge them**
  puts each group in the window that holds most of it. This can't be undone.

## Keyboard shortcuts

No keys are assigned when you install the extension, so it never takes a
shortcut you already use. Go to Advanced → Keyboard shortcuts → **Set up**, or
straight to `chrome://extensions/shortcuts` in Chrome or the Add-ons Manager's
"Manage Extension Shortcuts" in Firefox.

Available commands:

- Open Auto Tab Groups
- Turn auto-grouping on or off
- Group all tabs now
- Ungroup all tabs
- Collapse or expand all groups
- Collapse all groups
- Expand all groups
- Move tab to its group's window

## AI features

Experimental, and Chrome only for now. The model runs in your browser, so tab
titles and addresses never leave your computer. It needs WebGPU and downloads a
model the first time (about 250 MB to 900 MB, depending on the model).

1. In AI Features, turn on **Enable AI**, pick a model and click **Load Model**.
2. **Suggest Groups** proposes groups by topic rather than by site. **Apply**
   groups those tabs once, and the extension leaves that group alone
   afterwards, like one you made yourself. **Create Rule** turns a suggestion
   into a rule instead, so new tabs join the group too.
3. In the rule editor, **AI Assist** writes a rule from a description such as
   "Group all Google services". Check its patterns before saving.

## Setups that work well

**A few big groups instead of many small ones.** Set Group by to **Rules only**,
make rules for the areas you care about (Work, Reading, Shopping), and add a
catch-all rule with the pattern `*` for everything else.

**Tidy without single-tab groups.** Set Minimum tabs to form a group to **2**
and turn on **Auto-collapse inactive groups**.

**Research sessions.** Turn on **Wait until I view a new tab before grouping
it** and **Open new tabs next to current tab**, so tabs you open from search
results stay where you can see them until you read them.

**One group per ticket or project.** In Explicit mode, a pattern like
`jira.example.com/browse/{ticket}` gives each ticket its own group, named after
it.

## When something looks wrong

**A tab isn't grouped.** Check whether:
- it's pinned;
- its site is blacklisted;
- its site has fewer tabs than the minimum;
- it's in a group you made yourself or excluded;
- Group by is set to **Rules only** and no rule matches it.

**A group keeps disappearing.** It probably dropped below the minimum tabs.
Lower the minimum, or set a minimum on that group's rule.

**Two rules fight over the same tabs.** The rule editor warns about overlapping
patterns when you save. Give the rule that should win a higher priority.

**Tabs end up in a group in another window.** Groups are per window; see
[Working with several windows](#working-with-several-windows).

Still stuck? Use **Feedback & Requests & Support** at the bottom of the popup,
or [open an issue](https://github.com/nitzanpap/auto-tab-groups/issues).
