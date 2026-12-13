---
name: postdot-delivery
description: How to organise multi-agent delivery on Postdot: batching, local proof, one push per batch, adversarial review, human-like QA rounds and machine limits. Use when planning, delegating, reviewing or merging work, or when CI time grows.
---

# Postdot delivery

Measured on 2026-12-11/12: six UI pull requests needed 3 to 24 CI runs each because work
was pushed fix by fix and every fix broke brittle end-to-end tests. The rules below exist to
keep CI runs per merged pull request near two.

## Machine

- The desktop is shared with other projects. At most three heavy agents at once (an agent
  that runs a browser, a dev server, a type check or Playwright counts as heavy).
- Locally, run only the proof for what changed, one command at a time, under `nice -n 15`.
  Never the full `verify:changed`, full type check or full Playwright on the desktop. CI runs
  the broad proof.
- One shared dev installation serves all exploratory QA agents (see Human-like QA). Agents do
  not start their own servers unless their task is the server.

## Batch, prove, push once

1. Work in a worktree on a branch from `origin/main`.
2. Commit locally after each logical fix (crash safety). Do not push intermediate states:
   every push to an open pull request runs the whole CI.
3. Prove locally only what the batch touched (unit tests of changed modules, the specs of the
   changed journeys, `i18n:copy-length`).
4. Push once and open the pull request with the finding ids and their status.
5. At most one more push to fix CI. A flaky failure in an untouched spec is rerun once and
   recorded, never patched in the batch.

## Tests

Follow `postdot-testing`. A fix adds a test only when it protects a user-visible behavior or
a contract; extend an existing journey before adding a spec. When an old test breaks because
copy, layout, structure or timing changed, apply the pruning rule (Rewrite, Move or Delete
with evidence) instead of copying the new string into the assertion. Never relax an
assertion to get green; list every intentionally changed expectation in the pull request.

## Review

Review runs in two tiers, so worker models carry the per-batch load and the orchestrator
reviews a wave once:

1. Cross-review between worker models first. The author model is model A. A different worker
   model (model B) reads the diff against `origin/main` adversarially against ADR-103,
   performance and test hygiene. It ranks findings by severity with a concrete failure
   scenario and lists weakened tests. Blocking findings are fixed in one local commit and
   one push.
2. Grouped final review and merge by the orchestrator. After a wave of batches passes
   cross-review and CI, the orchestrator reads the wave together, checks that the batches
   fit together, and merges each pull request with
   `gh pr merge <n> --squash --match-head-commit <sha>` after checking the base is `main`.
   Grouping preserves orchestrator quota without lowering quality, because tier 1 has
   already removed per-batch defects.

## Human-like QA

Code review misses flow bugs. After each batch of UI work and before every release:

1. Start one seeded installation: `bun scripts/dev-demo.ts` (API and Studio on free loopback
   ports with the screenshot seed: an empty personal workspace and a populated one).
2. Testers use `scripts/qa-driver.ts`: screenshots, mouse coordinates and keyboard only. No
   source code, DOM queries, selectors, API calls or page scripts. One area per tester, at
   most three in parallel, each with its own driver port. Use `/reload` to reload (F5 does
   not reload headless Chromium) and aim at the centre of a control: a "dead tap" report
   is first checked against the screenshot coordinates before it is filed as a bug. Full
   screenshots reach the tester downscaled, so aim small controls with `/zoom` (a
   full-resolution crop with a labelled 20 px coordinate grid) before clicking.
3. Each tester writes findings as they go: id, severity, steps from sign-in, expected and
   actual, screenshot paths.
4. A different agent reproduces every blocker and major and half of the minors, marks
   duplicates and test artifacts (shared data), and groups confirmed findings into batches
   with disjoint file ownership and human acceptance checks.
5. Fix batches run in parallel, then a regression round replays the confirmed findings on a
   fresh installation. Stop iterating when only minors remain; minors go to the backlog.

## Delegation notes

- Never kill processes you did not start (no `pkill` or `killall` by name): other agents
  share the machine and the demo installation. Start your own `bun run demo` when you
  need one; it picks free ports.

- Brief each agent with the owner rules it needs (copy budget, no em dashes, "installation"
  never "instance", Conventional Commits, locales) and with this skill; agents start cold.
- Watch pull requests from the orchestrator instead of asking agents to poll CI for hours.
- When an agent crashes after committing, resume in the same worktree rather than redoing work.
