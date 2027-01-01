# Changelog

All notable changes to Auto Tab Groups are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Releases before 3.5.2 predate this file; see the
[commit history](https://github.com/nitzanpap/auto-tab-groups/commits/master)
for those.

## [Unreleased]

## [3.17.0]

### Added

- The rule editor warns about patterns that match nothing, or far less than they
  seem to, such as `*youtube*`, `.*news.*` or `192.168.*`, and says what to write
  instead. Opening a rule you saved earlier shows the warnings too ([#141]).

### Changed

- The rule editor's help text mentions regular expressions, and the errors for a
  pasted `https://` address and for a regex without slashes say how to fix them
  ([#141]).

### Fixed

- Firefox: switching to reader view moved a tab to "System", even if a rule matched
  its site. It now stays in the group of its site or rule ([#140]).
- Firefox: opening Firefox View made a "System" group that stayed until the browser
  was closed. Firefox View is no longer grouped ([#140]).

## [3.16.5]

### Fixed

- With Group by set to "Rules only", a tab stayed in a rule's group, or in
  "System", after going to a page that no rule matches. It now leaves the group,
  and so does a link opened from it. Tabs you put in a group yourself stay
  ([#137]).
- Collapse All and auto-collapse also collapsed the group you were viewing in
  another window ([#137]).
- The shortcut that collapses or expands all groups never expanded them while the
  tab in view was in a group ([#137]).
- Websites without a dot in their name, such as `http://intranet/`, were taken for
  browser pages. They went to "System", or with that group off stayed ungrouped
  even if a rule matched them. They are now treated like any other website: rules,
  the catch-all rule and the right-click menu work for them, and they get their own
  group when grouping by domain or sub-domain ([#138]).

## [3.16.4]

### Fixed

- A setting changed just after the browser started, or after the extension had
  been idle, could turn itself back to its old value ([#135]).
- With sorting on, groups could end up in the wrong order when several sites were
  opened in a row ([#135]).
- Turning off group numbers while groups were being sorted could leave some numbers
  behind ([#135]).
- A regex with flags after it, such as `/abc/i`, was refused with an error about
  domains. The flags `g`, `i`, `m` and `s` now work, and the message for any other
  flag says what is wrong ([#135]).

## [3.16.3]

### Fixed

- With several windows open, a page that loaded in one of them could jump to the
  window you used last when it started a new group. A link opened from another
  app could end up in a Firefox web app's window. New groups now stay in the
  window their tab is in, and so do groups made from an AI suggestion ([#133]).
- Opening several pages of one site at once, such as a folder of bookmarks, could
  make several groups with the same name. They now share one ([#133]).
- Turning off group numbers now removes them in every window. Before, they stayed
  in the other windows, where a site could then get a second group ([#133]).
- With a minimum group size, a group could be taken apart while it was still
  getting its tabs, if another tab closed at that moment ([#133]).
- "Group Tabs" could put a tab that was still opening in the System group, even if
  its address arrived just then. It now goes to the group for its address ([#133]).
- With a minimum group size, a group could form with fewer tabs than the minimum,
  be taken apart when another tab closed, and then form again. Tabs that stay in
  another group, such as one you made yourself or a rule's, counted toward the
  minimum. Now only tabs that really join the new group count ([#131]).
- A site's new group no longer takes in tabs that a rule wants in another group
  that is still too small to form ([#131]).
- A catch-all rule with its own minimum now starts its group with all the tabs
  that were waiting for it, instead of only the last one ([#131]).
- Grouping all tabs could move a tab that was still opening into the System group,
  even if it was pinned or in a group you made or protected ([#131]).
- "Generate new colors" changed the color of a rule's group if groups are numbered
  or the rule names its groups after part of the address. Rules now keep their own
  color, and the new color of a numbered group is remembered ([#131]).

## [3.16.2]

### Fixed

- A rule with both `*` and `**` in its path never matched anything:
  `github.com/*/*/issues/**` was accepted by the rule editor, then did nothing.
  Both now work together, as they already did in the domain part ([#123]).
- With a catch-all (`*`) rule and a minimum group size, a site's first tab stayed
  in the catch-all group after the site got a group of its own. Tabs waiting
  there now move over as soon as their group is created, and go back to the
  catch-all group if theirs falls below the minimum again ([#124]).
- With numbered groups, a custom rule's own minimum size was ignored when a tab
  closed, so a catch-all group with a single tab could be taken apart ([#124]).
- With a minimum group size, a rule that names its groups after part of the
  address, using a `{variable}` or a regex, put tabs with different values into
  the same group. When the group for one ticket formed, it also took in the
  waiting tabs of every other ticket ([#125]).
- Groups made by such a rule ignored the rule's own minimum size once they
  existed, and used the global one. When a tab closed, a ticket's single-tab
  group could be taken apart even if the rule allowed it, or stay when it had
  become smaller than the rule asked for ([#126]).
- With numbered groups, a group could lose its name and show only a number, if
  the groups were being numbered at the moment it was created. Groups without a
  name are no longer numbered ([#125]).
- Some new tabs stayed in the System group for good instead of joining their
  site's group. A new tab starts out blank and goes to System first, and if its
  real address arrived before that was done, the extension missed it. In Firefox
  this hit links opened from other apps and bookmarks opened in a new tab, even
  with default settings. In Chrome it happened when several tabs opened in a row
  with "Keep groups sorted alphabetically" on ([#125]).
- Saving a rule changed its regex patterns to lowercase, which changes what they
  mean: `\S` (anything but a space) became `\s` (a space), so the rule stopped
  matching. Regexes are now saved exactly as typed. One that was already changed
  has to be typed again ([#127]).
- Importing rules dropped each rule's own minimum number of tabs, so restoring a
  backup lost them all. It also named blacklist rules "Unnamed Rule", and the
  preview said they would be skipped ([#127]).
- One damaged rule in an imported file could make the whole import fail, or be
  saved and disturb the order of the others. It is now skipped, and the rest are
  imported ([#127]).
- Some regexes and `{variable}` patterns could freeze the extension when a tab had
  a long or unusual address, such as `/site\.com\/(\w+)+$/`. A check refused the
  worst regexes, but it missed many and could freeze too. Matching now takes a
  limited amount of work whatever the pattern, so regexes that were refused as too
  slow are accepted ([#127], [#129]).
- The rule editor refused a regex with a repeat count, such as `\d{4}` or
  `[a-z]{2,}`, because it took the braces for a `{variable}` ([#128]).

## [3.16.1]

### Fixed

- In Firefox, "Keep groups sorted alphabetically" could put single tabs into
  whichever group came last. Sorting moved each single tab to the end of the tab
  bar, and Firefox adds a tab moved there to the group already at the end.
  Sorting now moves only groups, placing them right after pinned tabs, so single
  tabs stay ungrouped, keep their order and end up after the groups ([#117]).
- Tab groups you made yourself under your own name, or that another extension
  manages, no longer lose their tabs. Grouping used to take a tab out of any
  group as soon as it loaded a page on a site the extension groups, and adding,
  editing or deleting a rule, switching the grouping mode or importing rules
  dissolved every group in the window. Now grouping only moves tabs out of
  groups the extension could have made, and "Ungroup all" and "Generate new
  colors" only touch those ([#118]).
- Changing any setting no longer makes the extension forget group colors,
  including ones you picked by hand, or turn its AI features back off after
  the next restart ([#118]).
- In Zen, a new tab could vanish from the workspace you were in. Zen keeps all
  workspaces in one window and gives extensions every workspace's tab groups,
  so the extension could file the tab into a group of the same name in another
  workspace, and Zen moved the tab there. Grouping now only uses groups that
  have a tab in the workspace in view ([#119]).

## [3.16.0]

### Added

- "Collapse all groups" and "Expand all groups" keyboard shortcuts. Like the
  other shortcuts they ship unassigned: nothing is bound until you pick keys in
  the browser's shortcuts page. They do the same as the popup's Collapse all and
  Expand all buttons ([#114]).

## [3.15.5]

### Fixed

- A tab could blink in and out of its group indefinitely when another extension or
  browser feature kept moving it out, because the extension put it back every time.
  A tab is now put back at most 3 times a minute, then left where it was moved
  until things settle ([#110], refs [#109]).

## [3.15.4]

### Fixed

- Empty rule imports now clear existing rules when Replace mode is selected ([#104]).
- Rule deletion uses an in-page confirmation so it works when browser confirmation
  dialogs are suppressed ([#104]).

## [3.15.3]

### Fixed

- A tab group color picked by hand reverted on its own, seemingly when another
  group was opened. The color mapping a group is rebuilt from was only ever
  written by the extension, so a manual color was never recorded and the next
  rebuild — a group dropping below its minimum-tabs threshold and coming back,
  or the startup color restore — repainted it with the extension's old choice.
  A manual recolor is recorded now. The startup restore also skipped every
  group while tab sorting was on, because it looked up the title with its sort
  index still attached ([#103]).

## [3.15.2]

### Fixed

- `*.google.**` — any subdomain, any TLD — matched no host at all, though the
  docs have always shown it. The halves around a `**` were compared literally,
  so a `*` in them could only ever match a literal `*` in the host. They are
  globs now, like every other part of a pattern ([#98]).

## [3.15.1]

### Security

- Rule patterns could hang the extension. Every pattern type compiled to a
  regex that backtracks exponentially, so a pattern like `*a*a*a…b` with twenty
  wildcards took over a minute in a single match — with the service worker
  blocked for all of it, on every tab update, for every rule. Rules import from
  a JSON file, so a shared rules pack could do this to whoever imported it.
  Wildcard, path and title patterns are now scanned instead of compiled and
  cost the same whoever wrote them; extraction patterns are capped at 4
  wildcards and variables; a regex that backtracks catastrophically is refused
  when the rule is saved or imported, and one that slips through is skipped
  after its first slow run ([#98]).

## [3.15.0]

### Added

- Rules can match the page title. A pattern prefixed with `title:` —
  `title:Barely Sociable`, `title:*- Figma` — is matched against the tab's
  title instead of its URL, for pages whose address says nothing about what
  they are. Works as an exclusion too, and tabs are re-filed when a title
  changes ([#98]).

### Fixed

- A query written straight after the host (`youtube.com?ab_channel=Name`) was
  rejected as an invalid pattern: the host half swallowed the query and then
  refused it for containing `?` and `=`. It now reads as "anywhere on this
  host", so the parameter can sit anywhere in the query ([#98]).
- A `{variable}` in a query string captured everything after it, so a rule on
  `?ab_channel={channel}` named its group `Name&v=abc123` whenever the
  parameter was not the last one. A capture now stops at the next parameter
  ([#98]).
- Extraction patterns ignored the auto-subdomain pass that wildcard patterns
  get, so `youtube.com/watch?*v={id}` matched nothing on `www.youtube.com`
  while the same rule without `{id}` matched. Both behave the same way now
  ([#98]).

## [3.14.1]

### Fixed

- The minimum-tabs threshold took apart tab groups belonging to other
  extensions. Every tab close swept all groups in the window, and a group
  another extension created and kept below the minimum was ungrouped out from
  under it; the same happened per tab when a tab in such a group navigated.
  Extensions that name their groups per session could not be protected by
  title, so the threshold now only disbands groups Auto Tab Groups would have
  created itself, and no longer disbands protected ones ([#96], [#95]).

## [3.14.0]

### Added

- Merge groups that are split across windows. When the same group exists in
  several windows, Advanced offers to consolidate them into the window already
  holding most of each one. It shows exactly what will move before doing it,
  because the move cannot be undone. Groups excluded from auto-grouping, the
  System group and pinned tabs are left alone ([#94], follows [#68]).

## [3.13.1]

### Fixed

- Rules could not address anything after a `#`, so single-page apps that route
  through the fragment — `apps.example.com/directory/#/admin/` and
  `.../#/analytics/` — all collapsed into one group. A pattern containing `#` is
  now matched against the fragment as well ([#93], closes [#92]).

### Changed

- Rules import from the sidebar now opens the same dedicated page the popup
  uses, instead of an inline file picker.

## [3.13.0]

### Added

- "Move tab to its group's window", from the right-click menu or an (unassigned)
  keyboard shortcut. Sends a tab to the window where its group already lives,
  for people who keep windows roughly by topic. Grouping still never moves tabs
  between windows on its own ([#90], closes [#68]).

## [3.12.0]

### Added

- Optional "wait until I view a new tab before grouping it". Off by default.
  When on, a tab opened in the background from another tab stays next to the
  tab it came from until you switch to it, instead of being filed away before
  you have seen it. Foreground tabs, tabs with no opener, and the "Group Tabs"
  button are unaffected ([#89], addresses [#68] / [#88]).

## [3.11.0]

### Added

- Rules can match query strings. A pattern containing `?` is matched against
  the query as well as the host and path, so tabs on one domain can be split by
  a parameter — `domain.cz/?ticket={ticket}` puts each ticket in its own group,
  and a regex capture does the same. Patterns written before this behave
  exactly as they did ([#87], closes [#27]).

## [3.10.0]

### Added

- Keyboard shortcuts for turning auto-grouping on or off, grouping all tabs,
  ungrouping all tabs, and collapsing or expanding every group. No keys are
  assigned by default — installing takes none of your existing shortcuts, and
  nothing fires until you assign keys in the browser's own shortcut settings.
  Advanced → Keyboard shortcuts opens that page ([#86], closes [#25]).

## [3.9.1]

### Fixed

- The first-run setup could fire long after install. Storage stays empty until
  you change a setting, and the browser shuts down idle service workers — so a
  later restart looked like a fresh install and excluded whatever groups existed
  by then, including ones the extension had created itself. Auto-grouping then
  silently stopped managing them ([#84]).

## [3.9.0]

### Added

- Groups can be excluded from auto-grouping. Right-click a tab to exclude its
  group; the popup and sidebar list every exclusion and let you remove one.
  Groups that already exist when the extension is first installed are excluded
  automatically, so installing no longer dissolves organization you built by
  hand ([#82], closes [#23]).

## [3.8.1]

### Fixed

- The rule editor always showed "Create Custom Rule", even when adding a
  blacklist rule, editing a rule, or creating one from a group. The translation
  pass overwrote the title that mode setup had already applied ([#81]).

## [3.8.0]

### Added

- Rule priority and per-rule minimum tabs are editable in the rule editor.
  Both fields existed and were honoured, but could only be set by exporting
  rules, editing the JSON and re-importing ([#80]).

### Fixed

- Clearing a per-rule minimum had no effect — the previous value was kept.

## [3.7.1]

### Fixed

- Rule priority is honoured when matching tabs. It was documented as
  "higher = more priority" and validated on import, but never read: overlapping
  rules resolved by creation order instead. Rules that share a priority keep
  their existing order, so nothing changes unless you set one ([#79],
  closes [#78]).

## [3.7.0]

### Added

- Catch-all rules. A rule whose pattern is a lone `*` collects tabs nothing else
  claimed — every unmatched tab in rules-only mode, or tabs that can't form
  their own group in domain mode. Browser pages and blacklisted tabs are never
  collected ([#77], closes [#29]).

## [3.6.0]

### Added

- Opt-in setting to remove the "System" group. Off by default; turning it on
  keeps browser pages and new empty tabs ungrouped and dissolves any existing
  System group ([#76], closes [#31]).

### Fixed

- Dissolving the System group only affected the current window, and missed
  groups carrying a sort-index prefix.

## [3.5.2]

### Fixed

- Tab groups for internationalized domains showed punycode — `Xn--mnchen-3ya`
  instead of `München` ([#75], closes [#74]).

[unreleased]: https://github.com/nitzanpap/auto-tab-groups/compare/v3.17.0...HEAD
[3.17.0]: https://github.com/nitzanpap/auto-tab-groups/releases/tag/v3.17.0
[3.16.5]: https://github.com/nitzanpap/auto-tab-groups/releases/tag/v3.16.5
[3.16.4]: https://github.com/nitzanpap/auto-tab-groups/releases/tag/v3.16.4
[3.16.3]: https://github.com/nitzanpap/auto-tab-groups/releases/tag/v3.16.3
[3.16.2]: https://github.com/nitzanpap/auto-tab-groups/releases/tag/v3.16.2
[3.16.1]: https://github.com/nitzanpap/auto-tab-groups/releases/tag/v3.16.1
[3.16.0]: https://github.com/nitzanpap/auto-tab-groups/releases/tag/v3.16.0
[3.15.5]: https://github.com/nitzanpap/auto-tab-groups/releases/tag/v3.15.5
[3.15.4]: https://github.com/nitzanpap/auto-tab-groups/releases/tag/v3.15.4
[3.15.3]: https://github.com/nitzanpap/auto-tab-groups/releases/tag/v3.15.3
[3.15.2]: https://github.com/nitzanpap/auto-tab-groups/releases/tag/v3.15.2
[3.15.1]: https://github.com/nitzanpap/auto-tab-groups/releases/tag/v3.15.1
[3.15.0]: https://github.com/nitzanpap/auto-tab-groups/releases/tag/v3.15.0
[3.14.1]: https://github.com/nitzanpap/auto-tab-groups/releases/tag/v3.14.1
[3.14.0]: https://github.com/nitzanpap/auto-tab-groups/releases/tag/v3.14.0
[3.13.1]: https://github.com/nitzanpap/auto-tab-groups/releases/tag/v3.13.1
[3.13.0]: https://github.com/nitzanpap/auto-tab-groups/releases/tag/v3.13.0
[3.12.0]: https://github.com/nitzanpap/auto-tab-groups/releases/tag/v3.12.0
[3.11.0]: https://github.com/nitzanpap/auto-tab-groups/releases/tag/v3.11.0
[3.10.0]: https://github.com/nitzanpap/auto-tab-groups/releases/tag/v3.10.0
[3.9.1]: https://github.com/nitzanpap/auto-tab-groups/releases/tag/v3.9.1
[3.9.0]: https://github.com/nitzanpap/auto-tab-groups/releases/tag/v3.9.0
[3.8.1]: https://github.com/nitzanpap/auto-tab-groups/releases/tag/v3.8.1
[3.8.0]: https://github.com/nitzanpap/auto-tab-groups/releases/tag/v3.8.0
[3.7.1]: https://github.com/nitzanpap/auto-tab-groups/releases/tag/v3.7.1
[3.7.0]: https://github.com/nitzanpap/auto-tab-groups/releases/tag/v3.7.0
[3.6.0]: https://github.com/nitzanpap/auto-tab-groups/releases/tag/v3.6.0
[3.5.2]: https://github.com/nitzanpap/auto-tab-groups/releases/tag/v3.5.2
[#23]: https://github.com/nitzanpap/auto-tab-groups/issues/23
[#25]: https://github.com/nitzanpap/auto-tab-groups/issues/25
[#27]: https://github.com/nitzanpap/auto-tab-groups/issues/27
[#68]: https://github.com/nitzanpap/auto-tab-groups/issues/68
[#88]: https://github.com/nitzanpap/auto-tab-groups/issues/88
[#29]: https://github.com/nitzanpap/auto-tab-groups/issues/29
[#31]: https://github.com/nitzanpap/auto-tab-groups/issues/31
[#74]: https://github.com/nitzanpap/auto-tab-groups/issues/74
[#75]: https://github.com/nitzanpap/auto-tab-groups/pull/75
[#76]: https://github.com/nitzanpap/auto-tab-groups/pull/76
[#77]: https://github.com/nitzanpap/auto-tab-groups/pull/77
[#78]: https://github.com/nitzanpap/auto-tab-groups/issues/78
[#79]: https://github.com/nitzanpap/auto-tab-groups/pull/79
[#80]: https://github.com/nitzanpap/auto-tab-groups/pull/80
[#81]: https://github.com/nitzanpap/auto-tab-groups/pull/81
[#82]: https://github.com/nitzanpap/auto-tab-groups/pull/82
[#84]: https://github.com/nitzanpap/auto-tab-groups/pull/84
[#86]: https://github.com/nitzanpap/auto-tab-groups/pull/86
[#87]: https://github.com/nitzanpap/auto-tab-groups/pull/87
[#89]: https://github.com/nitzanpap/auto-tab-groups/pull/89
[#90]: https://github.com/nitzanpap/auto-tab-groups/pull/90
[#92]: https://github.com/nitzanpap/auto-tab-groups/issues/92
[#93]: https://github.com/nitzanpap/auto-tab-groups/pull/93
[#94]: https://github.com/nitzanpap/auto-tab-groups/pull/94
[#95]: https://github.com/nitzanpap/auto-tab-groups/pull/95
[#96]: https://github.com/nitzanpap/auto-tab-groups/issues/96
[#98]: https://github.com/nitzanpap/auto-tab-groups/issues/98
[#103]: https://github.com/nitzanpap/auto-tab-groups/pull/103
[#104]: https://github.com/nitzanpap/auto-tab-groups/pull/104
[#109]: https://github.com/nitzanpap/auto-tab-groups/issues/109
[#110]: https://github.com/nitzanpap/auto-tab-groups/pull/110
[#114]: https://github.com/nitzanpap/auto-tab-groups/pull/114
[#117]: https://github.com/nitzanpap/auto-tab-groups/pull/117
[#118]: https://github.com/nitzanpap/auto-tab-groups/pull/118
[#119]: https://github.com/nitzanpap/auto-tab-groups/pull/119
[#123]: https://github.com/nitzanpap/auto-tab-groups/pull/123
[#124]: https://github.com/nitzanpap/auto-tab-groups/pull/124
[#125]: https://github.com/nitzanpap/auto-tab-groups/pull/125
[#126]: https://github.com/nitzanpap/auto-tab-groups/pull/126
[#127]: https://github.com/nitzanpap/auto-tab-groups/pull/127
[#128]: https://github.com/nitzanpap/auto-tab-groups/pull/128
[#129]: https://github.com/nitzanpap/auto-tab-groups/pull/129
[#131]: https://github.com/nitzanpap/auto-tab-groups/pull/131
[#133]: https://github.com/nitzanpap/auto-tab-groups/pull/133
[#135]: https://github.com/nitzanpap/auto-tab-groups/pull/135
[#137]: https://github.com/nitzanpap/auto-tab-groups/pull/137
[#138]: https://github.com/nitzanpap/auto-tab-groups/pull/138
[#140]: https://github.com/nitzanpap/auto-tab-groups/pull/140
[#141]: https://github.com/nitzanpap/auto-tab-groups/pull/141
