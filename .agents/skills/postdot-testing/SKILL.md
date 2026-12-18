---
name: postdot-testing
description: Write, change, review, prune or debug Postdot tests, and choose the proof to run before pushing. Use for any bun test or Playwright work, a red CI run, a flaky test, or the pre-push check.
---

# Postdot testing

A test earns its place by failing when a user-visible behavior or a contract breaks, and
by passing for everything else. Copy, sizes and structure must stay free to change.

## Authoring gate

Before adding or changing a test, answer in one line each:

1. Which observable behavior or contract does it protect?
2. Which credible regression makes it fail? Prove it once: break the behavior, watch the
   test fail for that reason, restore.
3. Does an existing test already catch that regression? Extend it instead of adding one.
4. Does it need a production export, flag or hook that only the test uses? Test through
   the real boundary instead.

A behavior-preserving refactor must not break the test. A fix lands with a test that
failed before it.

## Junk patterns

Reject or rewrite:

- Exact UI copy, CSS classes, pixel sizes or DOM structure, unless that string is the
  contract (an API error code, an accessible name used as a locator, a translation key).
  Locate by role and label; assert the state the person sees.
- Snapshot-only tests and screenshots used as assertions.
- Assertions on implementation or call shape: which helper ran, how many times, with
  which arguments, when the result is observable instead.
- Mocks that supply the behavior being asserted, and expected values computed by the
  code under test.
- Sleeps, polling with fixed delays, `requests.at(-1)` style "the last thing that
  happened", short real timers and any order the product does not guarantee.

## Retention bar

Keep, even when slow or static, the tests that protect:

- the HTTP API and its OpenAPI document;
- migrations and SQLite/PostgreSQL parity (ADR-097);
- storage and media contracts;
- security: authentication, access, scopes, secrets, untrusted content;
- publishing idempotency and claims (ADR-009, ADR-090): one platform effect per intent;
- i18n coverage and vocabulary;
- provider neutrality of `packages/core` and the publisher contracts;
- upgrade and restore acceptance.

A red test in this list is a bug to fix, never a test to delete.

## Pruning

Audit in coherent batches, never for a deletion count. For each candidate write one
line: **Keep**, **Rewrite** (behavior worth protecting, brittle assertion), **Move** (to
the cheaper boundary that owns it, e.g. an E2E check into a unit test) or **Delete**
(duplicate or junk), with the evidence: the test that still covers the behavior, or the
mutation that showed nothing fails without it.

## Brittleness

An assertion that fails for a legitimate change, or only sometimes, costs a CI round and
usually gets patched with the new string, which teaches nothing. Before writing one, check:

- **Does the element outlive the assertion?** A region the app replaces on commit (a
  `<main>`, a page shell) cannot carry a transient attribute across it. Prove the state
  while the flow is still on the old element: gate the commit the test controls, assert,
  then release. Asserting after the release races the swap.
- **Who drives the effect?** Drive it directly (scroll the window, release the gate) rather
  than through a real pointer, wheel or timer whose target depends on layout or data. A
  timer that only sometimes lands inside the assertion window is a flake by construction.
- **Does the locator lean on a neighbour?** Find a row or entry by its own id or test id.
  Filtering by accompanying content asserts the ordering or grouping the product does not
  guarantee.
- **Is the fake total?** A handler that edits a real response must spread over the real
  section (`report.area = { ...report.area, field }`), so a body that raced another read
  and lacks it cannot turn into a `TypeError` inside the fake.

## Determinism

- Each test owns its data: its own database (`openTestDatabase`), its own ids, no state
  left for the next test. One scenario per test, so each has its own time budget.
- Control time with an injected clock, not with `Bun.sleep` or a short product timeout.
  A fake that should "time out" rejects with a `TimeoutError` itself.
- Find concurrent work by what it carries (a tool call id, a Studio message), never by
  arrival order.
- Every bun suite that touches persistence must pass on both engines. Run PostgreSQL with
  `POSTDOT_TEST_ENGINE=postgres POSTDOT_TEST_POSTGRES_URL=...`; `verify:changed` starts a
  disposable server when none is set.

## Browser tests

Write an E2E scenario only for a user journey a unit or API test cannot prove: routing,
focus, live updates, several tabs or people, real browser APIs.

- Locate with `getByRole` and `getByLabel`; use retrying assertions (`toBeVisible`,
  `toHaveText`, `expect.poll`); never `waitForTimeout`.
- Do not click a control that the app may legitimately disable first (a live event can
  freeze the editor); `click()` then waits for an enabled target until the test times out.
  Focus it, or assert the state that both paths reach.
- Rewrite real responses with `fulfillEditedJson` from `e2e/support/route.ts`: a refetch
  aborts the request and a bare `route.fetch()` then fails with "Response has been
  disposed". Match routes on `url.pathname`, so query strings cannot bypass the fake.
- Audit accessibility with `AxeBuilder` from `e2e/support/accessibility.ts`, which waits
  for animations and theme transitions.
- Playwright runs serially. Never pass `--workers` above 1.

## Proof policy

Delivery cadence lives in [postdot-delivery](../postdot-delivery/SKILL.md).

- Before pushing, run `bun run verify:changed`. It reads the diff against `origin/main`
  (with uncommitted and untracked files), prints what it chose and why, and runs only that:
  format, lint and types of the touched workspaces, unit tests of those workspaces and
  their dependents, the PostgreSQL suites for persistence or SQL changes, the affected or
  edited browser scenarios, and spelling. Documentation-only changes get spelling and
  whitespace only. Use `--plan` to preview, `--no-e2e` to skip browsers, `--e2e-full` for
  the whole matrix.
- A root test that guards workspace files instead of a script, such as
  `scripts/turbo-global-inputs.test.ts`, belongs in `REPOSITORY_GUARDS` in
  `scripts/verify-changed.ts` with the paths it guards. Otherwise a workspace change that
  breaks it, like a config importing a root file, passes `verify:changed` and fails CI.
- The **Verify** check reports on every PR. Root and guidance prose gets spelling and
  whitespace checks. Packaged distribution notices use the full suite. Changes to
  the docs application get its build and affected workspace checks. Integration
  changes get the independent npm package workflow where its paths match.
- Studio-only PRs also run affected static and unit checks, the full browser matrix, and
  the production build and footprint budget. Edits limited to Studio component, library or UI
  unit tests run static and unit checks on the affected workspaces. Backend changes run the
  entire CI suite, including PostgreSQL parity, container recovery and upgrade acceptance.
  Unknown paths use the full suite.
- Pushes to `main` and `validation/**`, and PRs from or into release branches, always run
  every job. Add the `ci:full` label to run every job on any PR.
  GitHub starts a new run when the label changes. Leave the broad proof to CI.
- Never rerun CI or push again only to get green. Read the failed log
  (`gh run view <id> --log-failed`, artifacts for Playwright traces) and fix the cause.
- A flaky test is a defect. Find the cause (shared state, ordering, timing, a real race in
  the product) and fix it there, the product included. Never add retries, longer timeouts
  or weaker assertions. Prove the fix by repetition: a loop of at least 30 bun runs on the
  failing engine, or `playwright test --repeat-each=10 --workers=1`, and, when you can,
  force the losing order once to show it now passes.
- Report what you ran, what you left to CI, and any proof you could not get.

## Credits

Adapted from OpenClaw's `test-audit` and `openclaw-testing` skills (MIT License,
copyright OpenClaw contributors), Kent Beck's Test Desiderata, and the prune-tests
Keep/Rewrite/Move/Delete audit.
