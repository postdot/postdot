# ADR-107 — Deleting posts: a recoverable trash, platform removal later

- Status: proposed (2026-11-30). The owner decides before any deletion is implemented.
- Scope: posts and their publications (channel versions) in Studio, the API, MCP and the CLI;
  queue, calendar, analytics, webhooks and the audit journal; provider-side removal
- Provenance: owner test of 0.1.0-alpha.14 in production (a post can only be cancelled, never
  deleted, in any state); UX-743; decision tracked in
  [GitHub #91](https://github.com/postdot/postdot/issues/91)
- Related decisions: [ADR-034](ADR-034-use-guarded-channel-lifecycle.md),
  [ADR-094](ADR-094-project-and-workspace-lifecycle.md),
  [ADR-095](ADR-095-workspace-channels-and-project-attachments.md),
  [ADR-103](ADR-103-studio-experience-principles.md)
- Related specs: [SPEC-013](../specs/SPEC-013-one-post-composer.md),
  [SPEC-014](../specs/SPEC-014-project-events-and-webhooks.md)

## Context

### What exists today

- A **draft** channel version can be deleted (`DELETE /publications/{id}`, Studio row menu and
  composer chip, MCP `delete_draft_publication`). The row is removed at once and a
  `publication.deleted` fact is written to the audit journal. When the last channel of a post
  goes, the post goes with it. There is no undo.
- A **scheduled** publication can only be cancelled. `cancelled` is terminal in the domain
  (`publicationTransitions.cancelled = []`). UX-743 adds "Cancel all" for a whole post and
  "Duplicate as draft" to reuse a cancelled or published post.
- **Published**, **failed**, **ambiguous** and **cancelled** publications cannot be removed. They
  stay in the queue (cancelled ones now under their own filter), the calendar and analytics.
- A whole **project** can be permanently deleted (ADR-094): the SQL graph is removed with
  cascades, storage cleanup is queued durably, a minimal receipt survives outside the project,
  and "published remote content is not deleted by removing local data".
- Every table that hangs off `publications` (jobs, working drafts, target revisions, execution
  receipts, thread messages, comment and analytics snapshots, moves, first comments) is declared
  `ON DELETE CASCADE`. The audit journal references publications only by identifier, so its
  facts survive a deletion. Delivery analytics read the journal with a `left join` on
  publications, so counts survive, but without their channel once the row is gone; provider
  metrics snapshots do not survive.

### Why delete is absent, and whether the reasons hold

No decision record forbids deleting a post. The absence follows from four choices that were
made for other reasons:

1. **Accountability.** Publications carry who scheduled, who published and what was sent
   (ADR-034 archives channels with history instead of deleting them; ADR-095 says moves never
   rewrite execution history). This holds for *active* history, but it does not require keeping
   a post forever: the journal already keeps the facts after a row is removed, and ADR-094
   accepts permanent deletion of a whole project with only a receipt.
2. **Terminal states.** `cancelled` and `published` are final so that webhooks and the worker
   never see a publication go backwards. This holds, and it argues against "un-cancel", not
   against deletion. Deleting is a different act from changing state.
3. **External effects.** A row must not disappear while a fenced effect is running (ADR-090).
   This holds, and it is already how cancellation behaves: refuse while a job runs.
4. **Remote content.** Removing a local record does not remove the post from the platform.
   This holds; it is the main thing the interface must say clearly.

None of these reasons justifies refusing to delete. They define *how* to delete: keep the
journal, refuse during delivery, never imply that a platform copy is gone.

### What comparable tools do

| Tool | Scheduled | Published, locally | Published, on the platform | Recovery |
| --- | --- | --- | --- | --- |
| Buffer | Delete | Kept in Sent, cannot be deleted | Not supported ("a limitation of most social network APIs") | None |
| Hootsuite | Delete | Removed with the platform post | X, Facebook Pages, YouTube; one account at a time | None |
| Later | Discard, cannot be undone | Stays in the calendar history | Not supported | None ("no history of deleted posts") |
| Postiz | Delete one channel or all channels | Can be deleted | Not deleted; the platform post stays live | None |
| Typefully | Delete in any state (API: draft, scheduled, published, error) | Can be deleted | Only to clean up a failed X thread | None documented |
| Publer | Delete | "Delete from Publer" | "Delete now" removes it from the network | None documented |

Sources: [Buffer FAQ](https://support.buffer.com/en-us/articles/miscellaneous-buffer-information-PSKekzyBZN),
[Hootsuite](https://help.hootsuite.com/hc/en-us/articles/1260804252150-Edit-or-delete-published-content-in-streams),
[Hootsuite scheduled](https://help.hootsuite.com/hc/en-us/articles/204585110-Manage-Scheduled-Messages),
[Later](https://help.later.com/hc/en-us/articles/360043245633-Edit-or-Delete-a-Post),
[Postiz actions](https://docs.postiz.com/general/posts/actions-and-stats),
[Postiz concepts](https://docs.postiz.com/general/concepts),
[Typefully calendar](https://support.typefully.com/en/articles/9210135-scheduling-and-calendar),
[Typefully API](https://typefully.com/docs/api),
[Typefully failed threads](https://support.typefully.com/en/articles/9577433-why-did-my-post-fail),
[Publer](https://publer.com/help/en/article/how-to-delete-published-posts-through-publer-wlxpv4).

Two lessons: everyone lets people delete what has not gone out, and the tools that can remove a
published post make it a **separate, explicit** choice from removing the local record (Publer's
two buttons are the clearest). None offers recovery, which is where Postdot can be safer.

### What the platforms allow

| Platform | Removal API | Notes |
| --- | --- | --- |
| Bluesky | [`com.atproto.repo.deleteRecord`](https://docs.bsky.app/docs/api/com-atproto-repo-delete-record) | Per record; a thread is several records |
| Mastodon | [`DELETE /api/v1/statuses/:id`](https://docs.joinmastodon.org/methods/statuses/#delete) | Federated copies are asked to delete, not guaranteed |
| X | [`DELETE /2/tweets/:id`](https://docs.x.com/x-api/posts/delete-post) | Per post; a thread is several posts |
| LinkedIn | [`DELETE /rest/posts/{urn}`](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api) | Needs the write scope already used to publish |
| Facebook Page | [`DELETE /{post-id}`](https://developers.facebook.com/docs/graph-api/reference/post/) | Page token |
| Instagram | [`DELETE /{ig-media-id}`](https://developers.facebook.com/blog/post/2025/12/03/instragram-api-updates/) | Since December 2025, Facebook Login only; not with direct Instagram Login (ADR-088) |
| Discord | [Delete Message](https://discord.com/developers/docs/resources/message#delete-message) | Bot's own messages |
| Telegram | [`deleteMessage`](https://core.telegram.org/bots/api#deletemessage) | Only within 48 hours of sending |
| DEV Community | None; [`PUT published: false`](https://developers.forem.com/api/v1) unpublishes | An unpublish, not a deletion |
| Custom HTTP | No contract | Would need a retraction event in the webhook contract |
| Manual channel | None | The person removes it by hand |

Platform removal is therefore partial, time-limited for Telegram, unavailable for DEV and
Instagram Login, and asynchronous for Mastodon. It is an external effect with its own
uncertainty, exactly like publishing.

## Decision (proposed)

**Add "Delete post" as a recoverable move to a trash, kept for 30 days, for every state except
while a channel is being delivered or awaits an answer. Keep platform removal out of this step;
propose it later as a separate, per-channel action.**

### Meaning per state

Deletion acts on the **post**; the existing per-channel draft deletion stays as it is.

| Channel state | Deleting the post |
| --- | --- |
| Draft | Removed with the post |
| Scheduled, ready | Cancelled in the same transaction (journal and `publication.cancelled` webhook as today), then removed with the post |
| Cancelled | Removed with the post |
| Failed | Any pending retry is cancelled, then removed with the post |
| Publishing (job running) | Refused: "A channel is being sent; try again in a moment" |
| Ambiguous (needs an answer) | Refused until the person records what happened: deleting would lose the only place to reconcile it |
| Published | Removed from Postdot only. The confirmation names each published channel and says the post stays on the platform, with a link to it |

### Soft delete with a recovery window

- Deleting sets `deleted_at` and `deleted_by_actor_id` on the post. Its publications keep their
  rows; nothing cascades yet.
- A deleted post leaves the queue, calendar, search, overview and post links (a link shows
  "This post is in the trash" with Restore). Analytics reports exclude it while it is in the
  trash; delivery counts derived from the journal are unaffected.
- **Restore** brings the post back exactly as it was. Cancelled channels stay cancelled; nothing
  is rescheduled (ADR-094 already says restore never requeues cancelled work).
- A trash view (Queue filter "Deleted", like the media trash) lists deleted posts with who
  deleted them and when, with Restore and "Delete forever".
- After 30 days, or on "Delete forever", the post is purged: the existing cascades remove its
  publications and the rows that depend on them, and media usage is released through the existing media
  deletion grace. The retention is an installation setting editable in Studio, API and CLI,
  with 30 days as the default (runtime configuration over environment variables).
- One-click delete from a list offers Undo in the toast (ADR-103 §6); the trash is the longer
  safety net.

### Analytics, webhooks and audit

- **Audit journal:** `post.deleted`, `post.restored` and `post.purged` facts, with actor, time
  and per-state counts. The journal is append-only and keeps them after purge, so who removed
  what stays answerable.
- **Webhooks:** new `post.deleted` and `post.restored` events, identifiers only like every other
  event (SPEC-014). Scheduled channels emit their usual `publication.cancelled` first. Purge
  emits nothing: consumers already learned of the deletion.
- **Analytics:** in the trash, the post is excluded from reports. After purge, provider metrics
  snapshots are gone; Postdot-side delivery counts remain from the journal. To keep them per
  channel, the purge copies the channel identifier into the `post.purged` fact (or the
  execution facts gain it), so the `left join` no longer loses attribution. Exports state the
  period's totals, not per-post rows for purged posts.

### Permissions

- Deleting and restoring a post with **no published channel**: project editors and owners, and
  API keys with `publication:manage` (the same as deleting a draft today).
- Deleting a post with **a published channel**: project owners only, and API keys whose owner
  is a project owner and that carry `publication:dispatch`. Removing published history changes
  what the team reports, so it takes the higher authority.
- "Delete forever" and emptying the trash: project owners.
- MCP: `delete_post` and `restore_post` are destructive, require `confirm: true`, and must
  name the published channels before asking.
- Viewers cannot delete. An archived project refuses deletion like every other write.

### Platform removal (a later, separate decision)

When the owner wants it, add "Remove from {platform}" **per published channel**, never as a side
effect of deleting the post:

- It is a fenced external effect (ADR-090) with outcomes removed, failed and uncertain, recorded
  in the journal and shown on the channel, like publishing.
- Providers declare the capability; Studio shows the action only where the platform allows it
  and explains limits (Telegram's 48 hours, Mastodon's federation, DEV's unpublish, Instagram
  Login). Threads remove every message Postdot recorded.
- It requires `publication:dispatch` and the owner role, and a confirmation naming the account.
- Deleting the post afterwards stays a local act.

## Alternatives considered

1. **Keep the status quo, add "Hide".** Lowest risk, but the owner asked for freedom and Postdot
   already deletes drafts and whole projects. Hiding without deleting keeps personal data and
   media forever, which a self-hoster cannot clean up.
2. **Immediate hard delete with an Undo toast** (what draft deletion does). Simplest, matches
   Buffer, Later and Postiz. Rejected for published and cancelled posts: an Undo toast lasts ten
   seconds, while the regret ("where did last month's launch post go?") comes days later, and a
   purge loses provider metrics for good.
3. **Allow un-cancel ("Restore to draft").** Rejected: it makes `cancelled` non-terminal, breaks
   webhook consumers that treat it as final, and conflicts with moved publications whose
   cancelled original has a replacement. "Duplicate as draft" (UX-743) covers the need.
4. **Delete on the platform together with the post.** Rejected for the first step: it mixes a
   reversible local act with an irreversible, partly unsupported and uncertain remote effect.
   Hootsuite and Publer keep them distinct; Postdot should too.
5. **Per-channel deletion of non-draft versions.** Deferred: the post is what people think of
   deleting; per-channel removal of a published version is the platform-removal action above.

## Consequences

- One nullable column pair on `posts`, a purge job on the existing maintenance runtime, a trash
  filter, three journal facts, two webhook events and five routes (delete, restore, purge, list
  trash, retention setting). Every reader of posts must filter `deleted_at`; a shared query
  fragment and a test per reader (queue, calendar, search, analytics, notifications, MCP
  listings, exports, the Assistant tools) guard it.
- Media referenced only by trashed posts stays until purge, so storage is released later than
  with a hard delete.
- Backups taken during the window contain trashed posts; restoring a backup can bring back a
  post that was purged since, which matches how the rest of the database behaves.
- Platform removal remains unavailable until its own decision; the confirmation copy must say
  so plainly.

## Open questions for the owner

1. Is 30 days the right default retention, and should "Delete forever" be offered at all?
2. Should editors be allowed to delete posts with a published channel, or is owner-only right?
3. Is platform removal wanted, and for which providers first (Bluesky, Mastodon and X have the
   simplest APIs)?
