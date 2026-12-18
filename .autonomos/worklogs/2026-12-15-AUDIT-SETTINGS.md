# AUDIT-SETTINGS Studio experience audit step 4: settings and administration

Outcome: the settings lot closes on what actually still reproduced at `main` (`3c7637cb8`, audit
step 3). Seven of the ten findings (T1, T2, T5, T7, T8, T9, T10) were already closed by the
settings QA rounds and by steps 1 to 3; this pass verified each against the rendered surface and
changed only the three that did not hold: T3 (the danger zone repeated itself and its controls
did not read as actions), T4 (a project policy was filed under People) and T6 (the API key chips
printed `1 project(s)` / `1 action(s)`).

Decisions:

- T3, one verb and one noun: the danger-zone rows named the action twice, with the row title and
  the button carrying the same words (`Archive project` / `Archive project`, `Delete permanently`
  / `Delete permanently`), which at 390 px read as two labels rather than an action. The title now
  states the consequence in one sentence (`Publishing stops and the project becomes read-only.
  Posts and media are kept.`) and the button carries the verb (`Archive`, `Restore`, `Delete`).
  Archive still precedes a quieter, borderless `Delete`, so the destructive control is never the
  most prominent one (ADR-103 §5). The archived state names its status on the row and offers
  `Restore`, instead of repeating `Restore` on both sides.
- T3, one noun: the time-zone section is `Scheduling timezone` and its only row is `Time zone`,
  so the two no longer print the same label above the same value. The row label is also the
  combobox name in the create-project dialog and in search, so both now read `Time zone`.
- T4: `Project policy` (whether editors may remove published posts) is a setting that acts on the
  project, not a person, so it moved from People to Project settings, before the danger zone and
  after Webhooks, and the settings search lists the new section. Nobody loses the control: the
  same switch, the same owner-only note, the same endpoint. It renders its own heading and a
  loading row from the first paint, because a section that appears later grows the page after a
  search jump and can push the reached heading out of view.
- T6: the scope and action chips were written as `{count} project(s)` and `{count} action(s)`,
  which printed `1 project(s)`. They are real plurals in all 21 locales now, with
  `one`/`few`/`many`/`other` in Polish and Russian, and the tooltip keeps listing the projects by
  name.
- T2, copy: the installation General page described itself as `Retention, updates, telemetry, Labs
  and recovery`, a list of mechanisms. It now says what the page is for (`What applies to everyone
  on this installation.`). The telemetry row named the `DO_NOT_TRACK` environment variable in
  user-facing copy while the switch sat disabled; it now states the consequence (`Saved: on.
  Telemetry is turned off for this installation, so nothing is sent.`) and still explains why the
  switch cannot be moved (COH-01).
- Left as it is: the settings list keeps two `General` entries, one under Personal and one under
  Installation, each named by its scope label. Renaming either one would move a navigation label
  the browser suite and the search index both use, for no gain the rendered pages show.

Validation:

- `bun run verify:changed` → see the pull request.
- i18n guardrails (compile, coverage, vocabulary, copy length) → passed on all 21 locales.
- `apps/web` unit tests, `tsc --noEmit`, `oxlint` → passed.
- Browser: `settings-people`, `project-settings`, `resource-lifecycle`, `installation-settings`.
  Two scenarios changed with the surface they cover, neither removed, none retried, no assertion
  weakened: the danger-zone buttons are selected by the verb they now carry, and the policy switch
  is read from Project settings instead of People.
- Rendered at 1440 and 390 px in both themes with a workspace of several people, two projects in
  different time zones, two pending invitations and an API key bounded to one project.

Open: a workspace cannot be renamed anywhere in Studio, because there is no API route for it, so
Workspace settings still holds only the image and the danger zone. That is a capability gap, not
a settings placement defect, and it needs an API decision before the page can own a name field.
