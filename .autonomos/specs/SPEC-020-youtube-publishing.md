# SPEC-020 — YouTube publishing for self-hosted Postdot

- Status: publishing scope implemented on main (#106, #122, #124); follow-up capabilities below remain proposed
- Scope: YouTube channel connection, video authoring, delivery, and source-media lifecycle
- Provenance: YT-765, owner request on 2026-12-02 and evidence below
- Accepted delivery scope: installation-wide source budget and configurable retention are governed by [ADR-108](../decisions/ADR-108-media-budget-and-video-retention.md), which supersedes the budget and retention parts below.
- Related: SPEC-017, ADR-090, ADR-091, ADR-095, ADR-108, SPEC-013

## Feasibility

| Capability      | Provider surface                                                                                                                    | Proposed scope                                                                                                                                                   |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Video upload    | Data API `videos.insert` supports resumable media and explicit metadata. YouTube processes the video after upload.                  | One inspected MP4, user-selected title, description, category, visibility, audience and synthetic media declarations. Keep the existing Postdot scheduling flow. |
| Shorts          | YouTube classifies eligible square or vertical videos up to three minutes. The insert method has no Shorts switch.                  | Use the same video profile, with eligibility guidance based on inspected dimensions and duration.                                                                |
| Community posts | The Data API supports text and image posts in a limited partner pilot. Google plans broader access in 2027.                         | Keep an ordinary manual channel available and revisit when general access is available.                                                                          |
| Comments        | Data API supports comment threads and replies. Private, disabled and moderated comments have distinct availability and permissions. | Follow up with read and reply on known publications after reviewing scopes and the API's display, attribution and usability requirements.                        |
| Analytics       | Data API statistics and Analytics API owner reports (views, watch time, engagement and other metrics).                              | Start a separate capability once owner-only access, refresh/deletion and scope requirements fit Postdot's observation model.                                     |

Primary sources: [insert](https://developers.google.com/youtube/data/reference/rest/v3/videos/insert),
[Shorts](https://support.google.com/youtube/answer/15424877),
[Community posts pilot](https://developers.google.com/youtube/data/reference/rest/v3/posts),
[comment threads](https://developers.google.com/youtube/v3/docs/commentThreads),
[Analytics metrics](https://developers.google.com/youtube/analytics/metrics).

## Self-hosted access and compliance

- Configure a Web application OAuth client in Google Cloud, enable the YouTube Data API,
  configure Google Auth Platform consent and copy the exact Postdot callback URI into the
  client. One instance uses the operator's client credentials and each workspace connects
  its own YouTube channel. Keep the callback URI copy-ready in Studio.
  Verify organization and Brand Account/channel selection during live acceptance.
- Request only upload and read-only YouTube scopes for delivery and channel identity.
  Resolve the authenticated YouTube channel with `channels.list(mine=true)`, reject an
  ambiguous result and pin the channel ID. Google account identity alone cannot identify
  the publishing channel. Reconnect must preserve the binding and verify the refreshed
  authorization before transfer. Confirm the receipt channel against the pinned ID. If
  channel identity is missing or differs, preserve the known video ID for reconciliation.
- External Testing permits allowlisted accounts and normally expires refresh tokens after
  seven days. The production consent and verification path depends on audience and scope.
  OAuth verification and YouTube quota/compliance audit are separate processes.
- Google lifted the private-only rule for unverified API projects on November 2,
  superseding the private-lock wording documented in SPEC-017. Public and unlisted
  uploads are available within default quota. Google documents 100 daily insert
  calls, 100 daily search calls and 10,000 shared units for other endpoints by default.
  Display actual returned visibility and verify public/unlisted behavior on a fresh
  operator-authorized project before release. Earlier docs and competitor code may still
  describe the private lock. Channel-specific upload limits can apply independently.
- Present the applicable localized YouTube upload notice, community-guideline certification
  and copyright/privacy links at the authorizing action, per section 9 of the API terms. Store the applicable consent with the scheduled version so
  later content edits cannot inherit it silently. Review Google API user data and
  YouTube client policies before exposing a shared public integration. Track revocation
  and account/data deletion requirements, including purge of authorized API data.
  Source videos supplied by users and API-fetched metadata follow different lifecycle
  rules. Keep internal execution events distinct from YouTube API Data, including fetched
  channel titles, video identifiers and visibility. Set refresh and deletion behavior for
  those fields in the initial release. A transient renewal failure does not prove revocation.
  Do not fetch a YouTube copy as a substitute for the original.
- Before analytics, decide how to revalidate authorization and video existence every
  30 days where applicable, remove stale/revoked data, limit visibility to the correct
  owner and avoid cross-owner aggregates. Derived metrics and extended retention have
  separate policy and approval conditions.

Primary sources: [Google OAuth](https://developers.google.com/identity/protocols/oauth2/web-server),
[app states](https://developers.google.com/identity/protocols/oauth2/production-readiness/overview),
[quota and audit](https://developers.google.com/youtube/data/guides/quota_and_compliance_audits),
[API revision history](https://developers.google.com/youtube/data/revision_history),
[developer policies](https://developers.google.com/youtube/terms/developer-policies),
[API terms and notices](https://developers.google.com/youtube/terms/api-services-terms-of-service#9.-notices-to-users),
[required minimum functionality](https://developers.google.com/youtube/terms/required-minimum-functionality).

## Storage and delivery proposal

Postdot already has local/S3 range reads, streaming intake, a configurable per-object
limit (100,000,000 bytes by default), upload intent expiration and a media trash sweep.
An intent TTL covers incomplete intake and the deletion grace period starts once deletion
is requested. The source budget also limits the sum of uploaded and reserved originals.
Automatic retention needs the delivery and reference safeguards below.

1. Reuse inspected source media and private local/S3 storage. Read a bounded byte range
   per Google request. Carry a known byte count and preserve immutable representation
   identity across restart. Prove intake through Bun and the reverse proxy before raising
   defaults, including slow uploads that challenge the intent TTL and upload timeout.
   A standalone Bun 1.4.4 loopback server accepted a streamed 100 MB request and
   responded 413 for a 135 MB request with default settings. Measure the actual
   deployment before selecting a dedicated or resumable ingress path. Keep file size
   guidance bounded by each enforced layer. Test a representative long MP4 and a slow
   upload against the actual ingress and the inspector's codec, header and sample limits.
   Verify pinned-file integrity without re-reading the full source for each Google chunk.
2. Reserve bytes transactionally before accepting video data.
   `POSTDOT_MEDIA_MAX_SOURCE_BYTES` configures the installation budget for originals in
   the active store. Leave the budget optional for existing installations and surface
   it in YouTube setup. A workspace-specific budget is separate. Count ready, trash
   and in-flight reservations. Release
   reservations after failed intake cleanup and free used capacity after object deletion.
   Local copies, generated representations and backups need their own capacity headroom.
3. Apply automatic expiry only to video sources expressly marked temporary for a post.
   Offer a configurable interval measured from the last successful dependent publication,
   and let authors keep a source in the library. Reuse reversible media trash, then purge
   after its grace period. Guard both transitions against new references, ongoing writes,
   shared library use, scheduled drafts, and failed or ambiguous delivery. Keep history
   and external receipts. A successful automatic job tied to the exact execution revision
   must have delivered the source. Check the latest confirmed delivery and outstanding
   uses inside the same transaction that moves media to trash or claims purge. Cover
   unpublished composer drafts, post revisions, cross-post attachments, and retryable
   or uncertain outcomes. Keep restores by clearing temporary status. After expiry,
   duplication or retry requiring a source must ask for a new file.
4. Save the Google session encrypted under the durable execution fence before sending
   bytes. Probe on restart or uncertainty and resume from Google's offset. Bound each
   attempt and honor retry delays through the existing worker. Never automatically start
   another upload after a populated session is lost. For the first release, route this
   case to reconciliation. Record a confirmed
   video ID before processing/visibility checks. Keep processing, actual visibility,
   success and failure independently observable. A correct upload receipt also does not
   prove the upcoming video has reached a planned public time.
5. Give operators media usage, budget refusal, retention policy and cleanup failures in
   existing operational surfaces. Explain limits at file selection and retain an action
   to fix a rejected or expired Google connection. Do not grant the Assistant delivery
   authority through the provider module.

Alternatives: manual deletion alone is the leanest initial path but leaves growth to
the operator. Global expiry on every video is simple and can invalidate draft or shared
media unexpectedly. Temporary media with explicit keep and transactional admission adds
lifecycle work but lets operators bound storage and preserves existing library expectations.
S3 is an alternative backend for capacity and disk pressure, with storage and egress costs.
A second intake protocol or direct-to-S3 multipart path should follow measured ingress
problems. Bucket lifecycle deletion cannot see availability promises in Postdot and is
unsuitable for live objects shared with drafts or deliveries.

## Open-source comparison

- Postiz uses bounded resumable transfer with range reads, saves the session in pending
  publication state, and retains the published ID if thumbnail application fails.
  Its guide asks for operator OAuth credentials and several APIs. A publish-only setup
  can enable just Data API.
  [Provider at pinned revision](https://github.com/gitroomhq/postiz-app/blob/55e3baa09559e128274357db5310feb42d3f6e52/libraries/nestjs-libraries/src/integrations/social/youtube.provider.ts#L665-L954)
  [Setup](https://docs.postiz.com/self-host/providers/youtube)
- OpenPost persists the session and receipt, checks provider processing independently,
  and keeps unresolved or retryable jobs protected from temporary-media deletion.
  Its retention windows are fixed and it offers direct S3 uploads in some configurations.
  [Provider at pinned revision](https://github.com/getopenpost/openpost/blob/b16a2ac962bbe3749054700626ed7a7f09df0ab5/apps/server/internal/platform/youtube.go#L401-L567)
  [Storage at pinned revision](https://github.com/getopenpost/openpost/blob/b16a2ac962bbe3749054700626ed7a7f09df0ab5/docs/reference/configuration/media-storage.md#L39-L49)
- Mixpost's public Lite offering excludes YouTube. Its guide shows a useful onboarding
  pattern: copy the deployment-specific callback from the same screen used to enter
  client credentials. [Setup](https://docs.mixpost.app/services/social/google/youtube/)

## Studio direction

- Platform setup provides a copy-ready callback and the Google guide. A Channel
  displays both its Postdot name and the connected YouTube channel. Put the Google
  channel-selection hint before navigation and distinguish the operator who needs
  to fix Platform setup from the author who needs to reconnect.
- Reuse the active Channel version and shared text/media. Show the title and
  description in the YouTube version. Put category, visibility, audience and
  synthetic media disclosures in Content options, with unresolved required choices
  visible from the collapsed state. Start with Private and require an explicit
  audience choice before publication. Keep the YouTube notice on Publish and
  Schedule, including when a material scheduled edit needs renewed confirmation.
- Show media import progress in the picker. Show sending and YouTube processing in
  the publication lifecycle. Keep the remote link and actual visibility accessible
  when processing fails or visibility differs. Offer a status check for a known
  upload and gate retries through server-provided actions.
- Explain file expiry beside the video with a Keep action, and show how to replace
  an expired source when duplicating the post. Use actual file previews with the
  channel identity and intended visibility.

## Acceptance criteria

- Publish one permitted video through Studio and scheduled dispatch with the pinned
  channel and requested metadata. Authoring follows channel version conventions, including
  mixed destinations and actionable states for connection, readiness and failed processing.
- Deterministically cover incorrect callback state, missing scopes or channel, changed
  channel on reconnect, authorization loss, range boundaries, interruption, lost receipt,
  expired session, processing rejection and mismatched visibility.
- Cover quota reservation races, partial write cleanup and successful-source expiry
  on SQLite and PostgreSQL where applicable. Demonstrate memory use remains bounded by
  chunk and configured concurrency with representative large files. Verify a reference
  added during cleanup prevents deletion and receipts survive removal of local bytes.
- Verify Studio on desktop and narrow screens, both themes, with scheduled and failed
  delivery states. Independently review server recovery and Studio interaction.
- Verify a live setup and upload with an explicitly authorized test channel. Write a
  Google setup and troubleshooting guide with separate private and public visibility
  checks, optional feature permissions, capacity, retention and recovery examples.
  Keep subscriber notifications disabled during the live test or use an isolated test
  channel. Merge requires explicit owner authorization.
