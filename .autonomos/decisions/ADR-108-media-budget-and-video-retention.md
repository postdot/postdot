# ADR-108: Installation media budget and temporary video retention

- Status: accepted (owner decisions of 2026-12-02)
- Scope: installation media storage budget and automatic video retention across Studio, the API, MCP, the CLI and background media reconciliation
- Provenance: review of PR #106; decision tracked in [GitHub #110](https://github.com/postdot/postdot/issues/110); provider neutrality follow-up in [GitHub #109](https://github.com/postdot/postdot/issues/109)
- Related decisions: [ADR-019](ADR-019-separate-media-assets-representations-and-deliveries.md), [ADR-091](ADR-091-static-provider-integration-modules.md), [ADR-103](ADR-103-studio-experience-principles.md), [ADR-107](ADR-107-deleting-posts.md)
- Supersedes: the media budget and temporary video retention sections of [SPEC-020](../specs/SPEC-020-youtube-publishing.md)

## Context

Video publishing introduces much larger source files than text and image posts. PR #106 implemented an installation-wide source media budget and automatic temporary video retention based on draft SPEC-020, but the rules for when user media may be removed automatically, how the budget behaves when lowered, and how people see and cancel scheduled removal were not yet accepted in a decision record.

Without clear boundaries:
- operators might worry that lowering a storage budget could silently delete existing user files;
- authors might lose videos unexpectedly if automatic cleanup were enabled by default or skipped the recoverable media trash;
- automatic retention tied to a single provider violates ADR-091 and misleads people when shown on every video.

## Decision

1. **The installation media budget never deletes anything.**
   - `maxSourceBytes` caps the total size of original media (ready, trashed and in-flight upload reservations) across all projects.
   - When a new upload would exceed the budget, Postdot refuses the upload with a clear error message.
   - Lowering the budget never deletes, trashes or purges existing media files.

2. **Video retention is off by default and adjustable per project and per video.**
   - New projects start with automatic video retention turned off (`video_retention_days = null`), and individual videos are kept in the library unless retention is enabled on the project or on the video itself.
   - Project owners can enable or disable project-wide video retention and set its delay in days (1 to 3650 days).
   - Editors and owners can override retention on any individual video, either enabling retention when the project default is off or cancelling it (keeping the file in the library) when the project default is on.
   - Retention is provider-neutral (ADR-091): it counts any confirmed automatic publication that delivered the video through an execution revision, not only one provider.
   - Retention never triggers while any publication on the post is unpublished, while a composer draft or newer working draft references the video, or while another post uses the file.
   - When retention runs, it moves the file to the **media trash** (`deletion_requested`). It never deletes permanently right away, so the file remains recoverable during the media trash grace period. Restoring a video from the media trash cancels automatic retention for that video so it stays in the library.

3. **The rule is announced on the video and can be cancelled before the deadline.**
   - Whenever automatic retention applies to a video (from the project setting or a per-video choice), Studio announces the rule directly on the video: before publication ("Will move to the trash {days} days after publication") and once a deadline is scheduled ("Will move to the trash on {date}").
   - A clear cancel action lets the person cancel scheduled removal before the deadline and keep the file in the library.

## Alternatives considered

1. **Delete oldest files automatically when the installation media budget is exceeded.** Rejected: automatic eviction risks destroying scheduled, draft or shared assets without explicit consent. Refusing new uploads with a clear message is predictable and safe.
2. **Turn automatic video retention on by default.** Rejected: surprising deletion of user-uploaded media erodes trust. Opt-in per project or per video makes cleanup explicit.
3. **Purge expired temporary videos permanently without going through the media trash.** Rejected: moving to the recoverable media trash gives people a safety net matching ADR-107's recoverable post trash.
4. **Restrict video retention to YouTube deliveries only.** Rejected: violates ADR-091 and leaves the UI control misleading on videos uploaded to other providers.

## Consequences

- `projects` gains a nullable `video_retention_days` column (default `null`, off) and `temporary_video_retention` gains a nullable `policy` column (`'temporary' | 'keep'`) so per-video cancellation overrides a project-level default cleanly.
- Project settings expose a Video retention control in Studio, the API (`GET/PUT /api/projects/:projectId/media/retention`), MCP and the CLI.
- Studio announces active retention on each affected video and offers a direct Cancel action before the deadline.
- Existing installations keep their current media files untouched; existing per-video rows without a `policy` value continue to behave as `'temporary'`.
