# ADR-093 — Re-upload a Provider GIF Inside the Claimed Publication Effect

- Status: proposed
- Scope: the opt-in file path for provider GIFs on platforms that need a file
- Provenance: owner approval of the Klipy re-hosting constraints; the `feat/klipy-reupload` work
- Related decisions: [ADR-009](ADR-009-fence-external-effects-with-durable-claims.md), [ADR-019](ADR-019-separate-media-assets-representations-and-deliveries.md), [ADR-090](ADR-090-bounded-project-effects-and-renewal.md)

## Context

A GIF picked in the composer is a provider reference, not a Postdot asset. Bluesky and
Discord render the provider's own address. X, Telegram, Mastodon, LinkedIn, Threads and
most others need a file, and the provider's terms do not cover re-hosting under a standard
integration. The owner approved a per-channel opt-in: when it is on, Postdot downloads the
GIF at publish time, uploads it through the platform's media pipeline and keeps nothing.

The per-media fence in ADR-019/ADR-090 assumes a media asset with representations: the
delivery row is keyed by `executionMediaId`, the upload is reserved, started, checkpointed
and completed, and a crashed attempt is reconciled from that row. A provider GIF has no
asset, no representation and no pinned revision. It is a row in `publication_gifs` written
when the publication was scheduled.

## Decision

The GIF upload runs **inside** `performExternalEffect`, after the durable `effect_started_at`
boundary and after `assertActive()`, which is exactly where provider adapters already call
providers:

1. The publication's pinned GIF row is read. A `link` decision downloads nothing, so a
   channel that got the link costs the provider nothing.
2. A `reupload` decision downloads the provider address through the same
   `createNetworkControlledBinaryFetcher` egress policy as every other outbound call, with a
   byte cap, a timeout and no redirect following. The bytes stay in memory.
3. The bytes go to the adapter's existing `uploadMedia` on the same access token the post
   uses. X takes `media_category=tweet_gif`; Mastodon takes `image/gif`.
4. The temporary media id is attached to the post that this same effect then creates.
5. Nothing is written to disk or to the media library, so there is nothing to delete and no
   file to orphan.
6. A refusal, a size the platform will not take, or a transport failure publishes the post
   without the GIF and records `reupload_failed` on `publication_gifs`. The publication
   result then says why.

Platforms Postdot cannot hand bytes to are decided at scheduling time
(`provider_not_supported`) and never reach this path.

## Why the reserve/upload/finalize cycle does not fit

- `provider_media_deliveries` requires a pinned `executionMediaId` and a representation
  revision. A GIF has neither; inventing a media asset for it would store provider media,
  which is the thing the decision forbids.
- ADR-019's reconciliation story ("the same pinned revision reproduces the same effect")
  cannot hold for bytes fetched from a mutable provider address. A second upload is the
  same GIF only as far as Klipy has not replaced it.

## The smallest change this proposes

Add one optional column to `provider_media_deliveries` (or a sibling table) so a delivery
can be keyed by `(publication_id, gif_id)` with a null media reference, and let the adapter
use the existing reserve/start/record/complete calls against it. That would make the upload
per-media idempotent without inventing an asset. Until then the upload is idempotent only at
the publication level: a crash between the upload and the post carries the publication's
effect fence, so the post is never created twice; the worst case is one uploaded media id on
the platform that no post references, which providers expire on their own.

## Consequences

- No local file exists at any point, so crash recovery has nothing to clean up.
- A recovered claim becomes ambiguous, never an automatic retry, exactly as ADR-009 says.
- The publication result is the record of what each channel got, and why it got nothing.
- An installation that leaves the switch off keeps the pure link behaviour of ADR-009's
  original scope: no download, no upload, no provider media stored.
