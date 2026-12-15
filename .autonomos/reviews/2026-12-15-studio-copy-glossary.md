# Studio copy glossary and banned list

Date: 2026-12-15 (Europe/Paris)
Status: reference for Studio copy; enforces nothing on its own, the guardrails below do
Provenance: step 1 of [the Studio experience audit](2026-11-14-studio-experience-audit.md) (W1, W2, W3), [ADR-103](../decisions/ADR-103-studio-experience-principles.md) section 1, `DESIGN.md` "Content and state contract"
Scope: every string rendered by `apps/web`, in all 22 catalogs under `apps/web/messages/`

This file records the vocabulary the interface uses, the words it must not use, and the
rules a new string follows. `ADR-103` decides the principle; this file decides the words.

## User vocabulary

A person writes a post once, chooses where it goes and when, and reads what happened.
Anything that names the storage model instead is a defect.

| Say                                | Never show                                               |
| ---------------------------------- | -------------------------------------------------------- |
| Post                               | source, source document, source revision                 |
| Channel                            | target, destination                                      |
| Channel version                    | target content, payload, override                        |
| Content rules                      | profile, contract, schema, capability, binding           |
| Publication                        | delivery, job, work item                                 |
| Platform                           | OAuth application, provider application                  |
| Installation                       | instance                                                 |
| Draft, Scheduled, Publishing, Published, Failed, Needs attention, Cancelled, Could not confirm | queued, ready, promoted, claimed, ambiguous, uncertain, reconciled, outcome |
| Save changes                       | promote, apply to channel, use this version, rebase      |
| Publish by hand                    | manual delivery, due manual work                         |
| characters                         | graphemes, weighted characters                           |

One concept keeps one noun in each locale. The API, CLI and MCP keep their own field
names; this table governs only what Studio displays.

## Verbs

The verb says which of three things a control does, so the same action never wears two
verbs on one surface.

- **Create** commits the creation of an object: `Create project`, `Create channel`,
  `Create tag`. It is the label of the button that ends a creation form.
- **Add** attaches something that already exists to the current work: `Add channel` on a
  post, `Add media` to a post, `Add tag` to a post.
- **New** opens a creation form, and names that form: the entry a person presses
  (`New channel…`) and the title of the dialog it opens (`New channel`, `New project`).
- **Save** writes a change to something that already exists: `Save changes`, `Save as draft`.

A dialog therefore reads: title `New channel`, secondary line `In {project}`, action
`Create channel`. `Add a channel` is reserved for adding a destination to a post.

## States

One name per state, everywhere: in a row, in a tab, in a filter, in a summary.

- `Draft`, `Scheduled`, `Publishing`, `Published`, `Failed`, `Needs attention`,
  `Cancelled`, `Could not confirm`.
- `Due` is a time relation, not a state, and never replaces `Scheduled`.
- A status line uses one of two forms and no other: `Saving…` then `Saved` for work in
  progress, `Draft saved` where the object is explicitly a draft. `Composition` is not a
  word Studio uses.

## Errors

An error names what happened and the next step. A generic sentence is not a final
message, and an internal identifier is never part of the sentence a person reads.

- Wrong email or password: `Email or password is incorrect.` and both fields marked.
- A refused channel change: `This channel cannot change yet. Try again in a moment.`
- A server fault: say it failed on Postdot's side, say to try later, and name Diagnostics
  for an administrator. A reference code may stay for support; a storage term may not.
- Untranslatable internals stay in the API. Studio shows the consequence, not the slug.

## Helper text

One sentence stating the consequence of the control next to it, or nothing. Helper text
never explains how the application is built: no autosave mechanism, no data shape, no
worker, no JSON, no table. If the consequence is only interesting occasionally, it belongs
behind the section info tooltip or a disclosure (`DESIGN.md`, "Minimum copy"). Length
budgets are enforced per key role, so a longer explanation belongs in a tooltip, not in a
longer string.

## Headings and punctuation

- A heading, title, label, tab or button carries no terminal period.
- A question used as a dialog title keeps its question mark: `Delete this draft?`
- No em dash, no en dash, no semicolon chain, no exclamation mark, no ASCII ellipsis, no
  straight quotes. Typographic punctuation per locale.

## Enforced banned list

`scripts/i18n-vocabulary.ts` rejects these terms in every catalog and runs on `pretest`
and `prebuild`. The English patterns are the reference; each locale has its own.

`profile`, `target`, `payload`, `contract`, `revision`, `rebase`, `promote`, `snapshot`,
`runtime`, `worker`, `reconcile`, `claim`, `graphemes`, `escape hatch`, `json`, `schema`,
`binding`, `capability`, `ambiguous`, `outcome`, `source`, `destination`, `instance`,
`provider application`, `oauth application`, `mime`, `weighted characters`, `uncertain`,
`manual delivery`, `due manual work`, `override`, `queued`, `composition`

`VOCABULARY_ALLOWLIST` exempts twelve keys with a stated reason each. An exemption is for
a string whose *subject* is a storage concept the person is legitimately configuring, such
as an API key permission, or for a hidden search alias. It is never a way to keep a term
on a normal screen. A new exemption needs a reason in that map.

The other gates: `scripts/i18n-coverage.ts` (every key in every locale, placeholders
identical), `scripts/i18n-copy-length.ts` (length budget per key role),
`apps/web/src/lib/copy-typography.test.ts` (punctuation and register), `cspell` (spelling).

## State at 2026-12-15

The audit's copy findings were mostly repaired before this pass. Verified against
`66ee10a9d`:

- Fixed before this pass: W1 (all 21 catalogs pass the vocabulary gate), W3's named
  strings (`The request could not be completed.`, `Channel action failed`,
  `Media action failed`, `Validation issue ({code})`), W4, W5, W6, W7, S9, S17, P11, and
  F1's message.
- Repaired by this pass: F1's field marking, W3's remaining internal slug in
  `api_validation_issue`, and the W2 collision where `Add a channel` named both the
  channel creation dialog and the add-destination dialog on a post.

## Residual items

These are recorded, not repaired here, because each needs a decision this file cannot make.

- `Add channel` opens the creation flow while `Create project` names the equivalent action
  for projects. Aligning them changes a label asserted in 13 browser specs; it needs the
  specs run, so it belongs to the navigation step, not this one.
- `Add media` on the Media page creates an asset rather than attaching one, which reads as
  `Add` under this table. The Media surface is reworked in its own step.
- `api_keys_action_manage_channels` renders `Manage channels and profiles` because it names
  an API permission. It is allowlisted; the wording is worth revisiting with the API key
  page.
