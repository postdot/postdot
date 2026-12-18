# AUDIT-COMPOSER Studio experience audit step 5: the composer

Outcome: the composer no longer reports a time it also asks for, never offers a delivery mode
that cannot change, keeps the writer's own blank lines, compares thumbnails in its media picker
instead of repeating the library, and reads before its buttons on a phone. Findings P1 to P6 and
P8 to P11 were already closed at `main` (`a0fc15005`, audit step 1 and step 2); this pass verified
each against the rendered surface and changed only what still reproduced.

Decisions:

- P7, one date: while the schedule panel is open its fields carry the time, so the disclosure
  summary names the section (`When and how`) instead of printing the same date a second time in
  another format. Closed, it still shows the time it will use.
- P7, one choice: a delivery mode with a single possible value is stated (`Publish by hand`),
  not offered as a menu. Two call sites (`Publishing` for the composition, `Channel delivery`
  per channel) share one `TargetFieldValue`. The exclusive capability is unchanged: an
  automatic-capable destination still gets a real select.
- P7, the manual fallback: an unconnected platform channel already explains itself in the same
  panel (`Connect this channel to publish automatically.` with `Manage connection`), so no
  second sentence was added.
- P12: the article profile (DEV.to, Medium, Ghost, …) keeps one blank line between blocks,
  so a deliberate second blank line was lost the moment the person typed in that scope. Such
  text now opens in its source field, which is the existing rule for syntax the document cannot
  hold; one blank line keeps the rich editor.
- P13: the attachment dialog keeps a search and a dense grid (four columns at its own width)
  instead of the library's Filter menu, Sort menu and view modes.
- P14: the preview follows the editor in the composition order, so a phone reads what it is
  writing before its submit buttons. The desktop columns are placed explicitly and do not move.
- Also fixed: after step 2 moved the schedule panel onto `Disclosure`, the summary kept its own
  chevron and the primitive added a second one.
- P9 was left as it is: restore is silent with `Start over`, and a dialog appears only for a
  genuine conflict between two versions (ADR-103 §6), which is the direction the audit
  recommended.

Validation:

- `bun run verify:changed` → see the pull request.
- i18n guardrails (compile, coverage, vocabulary, copy length) → unchanged catalogs, passed.
- `apps/web` unit tests, `tsc --noEmit`, `oxlint` → passed.
- Browser: `design-121-shell`, `media-library`, `channel-provider-connections`,
  `editor-composer-pilot`, `existing-post-save-model`, `composer-*`, `new-publication-recovery`,
  `thread-authoring`, `publication-media`, `web-124-outcome-states`.
- Rendered at 1440 and 390 px in both themes with three channels (one long name, one
  unconnected platform, one manual), an image, a video and an untitled scheduled post.

Open: "Publish now" from the audit's P7 direction is not offered: the composer's two final
actions remain `Save as draft` and `Schedule on N channels`, which name their outcome, and the
default slot is a round hour ahead instead of the current minute.
