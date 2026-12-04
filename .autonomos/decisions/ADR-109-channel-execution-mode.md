# ADR-109: A channel's execution mode is independent of its platform profile

- Status: accepted (owner rule in [GitHub #146](https://github.com/postdot/postdot/issues/146), 2026-12-04)
- Scope: channel creation, conversion and readiness across Studio, the API, MCP and the CLI
- Provenance: task UX-787
- Related decisions: [ADR-083](ADR-083-active-channel-execution-summary.md), [ADR-091](ADR-091-static-provider-integration-modules.md), [ADR-103](ADR-103-studio-experience-principles.md)

## Context

Every manual channel used the generic `manual-message` profile. A channel the owner publishes by
hand on X therefore had no X preview, no X limits, no thread messages and an avatar cut from the
characters of its name. The profile's execution contract carried two facts at once: which
platform the content follows and whether Postdot posts it. ADR-083 made readiness depend on that
contract, so a manual channel could not follow a platform.

## Decision

1. **Two independent facts.** The profile keeps describing the platform (content schema,
   capabilities, built-in execution contract). `channels.execution_mode` (`automatic` or
   `manual`) says how publications leave Postdot. A manual profile is always `manual`; any other
   profile is `automatic` unless created `manual`.
2. **Manual channels keep their platform.** Native presentation (preview, weighted counting,
   thread messages, quotes) keeps resolving from the profile's built-in execution (ADR-083).
   Readiness, connection setup and delivery choices use `executionMode` instead of
   `execution.kind`.
3. **The server enforces the mode.** A `manual` channel refuses automatic publications and
   publisher connections, and skips the platform check of quote links.
4. **Conversion through the upgrade path.** `POST …/profile/upgrade` with `profile` gives a
   channel whose active profile is manual a built-in platform profile. The channel stays
   `manual`. Working drafts and pending targets are carried across by field meaning
   (`convertTargetContentToProfile`): the text is the first message, a headline the platform
   cannot hold opens the text, media keep their order. Content that no longer fits is marked for
   review, never shortened.
5. **Expand-only storage.** Migration 0032 adds the column with an `automatic` default, recreates
   `project_channel_contexts` for PostgreSQL and backfills `manual` for channels whose active
   profile is manual. The channel list derives `manual` from a manual profile as well, so a
   channel created by the previous release during a rolling update is still reported correctly.

## Consequences

- The channel entity and list items carry `executionMode`; ADR-083's summary still describes the
  profile's contract.
- Switching a platform channel between automatic and manual after creation is not offered yet.
- Channels without a platform mark show a neutral mark unless they have their own image; names
  are never cut into initials for a channel.
