# Draft, review, schedule and inspect

Inspect channels and the active profile first. The following JSON is only for a
manual message channel whose declared content matches these fields. It is not a
universal payload for LinkedIn, articles or every other destination.

Create a JSON file `draft.json` with the selected channel ID:

```json
{
    "title": "Release announcement",
    "sourceContent": {
        "body": { "text": "The release is ready.", "format": "plain_text" },
        "media": []
    },
    "publications": [
        {
            "channelId": "REPLACE_WITH_CHANNEL_ID",
            "deliveryMode": "manual",
            "targetContent": { "body": "The release is ready.", "media": [] }
        }
    ]
}
```

```sh
python3 "$SKILL_DIR/scripts/request.py" POST "/api/projects/$PROJECT_ID/posts" --input draft.json
python3 "$SKILL_DIR/scripts/request.py" GET "/api/projects/$PROJECT_ID/publications?limit=100"
python3 "$SKILL_DIR/scripts/request.py" GET "/api/projects/$PROJECT_ID/publications/$PUBLICATION_ID/editor"
```

Omitting destination `scheduledAt` creates unscheduled drafts. Setting it creates
executable scheduling, not a harmless proposal. Preserve returned IDs and inspect
server state. Lists are paginated: follow `nextCursor` only as needed for the task,
not silently across all project history.

To save a draft, PATCH `/api/projects/{projectId}/publications/{publicationId}/draft`
with its inspected `expectedRevision` and intended `sourceContent`/`targetContent`.
Read the live schema before constructing less common fields. If a conflict occurs,
re-read and compare; do not substitute a newer revision to overwrite user edits.

## Threads, replies and quotes

Use the structured fields for actual threads, replies and separate quotes. The
check cannot tell some ordinary text from thread numbering: `1/ 2/ 3/` lists,
`1/2 ... 2/2` scores, `(Part 1)` labels or `[Quote]` after lead text. Keep such
text as written when the person wrote it as one post, and ask before splitting
it when the intent is unclear.

- **Thread:** when the active profile declares `thread`, put the first message in
  the text and the following ones in order, for example
  `"targetContent": { "text": "First", "thread": [{ "text": "Second" }, { "text": "Third" }] }`.
- **Reply under the post:** PUT
  `/api/projects/{projectId}/publications/{publicationId}/first-comment` with
  `text`, `delaySeconds` and `expectedRevision`. It exists for automatic delivery
  on platforms with comments; elsewhere, make the reply the last thread message.
- **Quote from another account:** create a separate post on that account's channel.
  Set its `targetContent.quoteUrl` to the published post's link when the profile
  declares `quoteUrl`, which means it can only be completed after the first post is out.
  Until then, keep its text on the post: POST
  `/api/projects/{projectId}/posts/{postId}/pending-quotes` with `label` (who posts
  it) and `text`. Studio shows it under the post. DELETE
  `.../pending-quotes/{quoteId}` once the person says it is posted. The CLI
  equivalent is `postdot posts pending-quotes list|add|remove`.

When a text with such markers reaches a channel with threads, the write still
succeeds and the response carries `structureWarnings` with the proposed split.
MCP and CLI writes use these advisory warnings. Use the proposal when the
parts are separate messages.

For an API check before saving, send `postdot-structured-text: require`. If
markers are flagged, the API returns 422 `structured_text_required` without
writing. To keep confirmed single-post text, retry the same request with
both the strict header and `postdot-structured-text-acknowledgement` set to
`error.structureAcknowledgement` from that response. The value is tied to the
path, the caller, the body and the warnings: a changed request is refused again.
The accepted write still returns the warnings.

## Request review without dispatch

POST `/api/projects/{projectId}/publications/{publicationId}/approval-request`
with `expectedDraftRevision` and `proposedScheduledAt` (Unix milliseconds).
A `publication:manage` key can submit this request. It remains a draft with an
inert proposal: no worker job or executable schedule exists. Report "requested
review", not "scheduled". Approving or rejecting the request requires a human
session with project approval authority or an API key carrying the separate
`publication:approve` capability. From 0.14 a key never decides a request made by the
person it acts for: they decide it signed in to Postdot. Editing the
draft supersedes a pending request. An overdue proposal does not automatically
publish.

## Authorized direct scheduling

A `publication:dispatch` key can POST
`/api/projects/{projectId}/publications/{publicationId}/draft/promote`
with `expectedRevision` and the authorized `scheduledAt` in Unix milliseconds.
Read back the publication and report the server's actual state/time. Resolve the
user's timezone and daylight-saving ambiguity before converting a civil time.
A queued job is not a confirmed publication. Existing queued jobs use the
rescheduling contract, not draft promotion; inspect the live API schema or
`postdot --help` before using it.

## Stopping or reusing a whole post

POST `/api/projects/{projectId}/posts/{postId}/cancel`
(CLI `posts cancel`, MCP `cancel_post`) cancels every channel of a post that is
still scheduled, in one transaction. It needs `publication:dispatch` and the
person's agreement: name the channels first, and pass those publication IDs as
`expectedPublicationIds` so a changed set is refused. Drafts, published and failed
channels stay, and nothing is deleted. Cancelled work cannot be scheduled again;
POST `/api/projects/{projectId}/posts/{postId}/duplicate` (CLI `posts duplicate`,
MCP `duplicate_post`) starts a new post with unscheduled drafts instead.

## Deleting a post

DELETE `/api/projects/{projectId}/posts/{postId}` (CLI
`posts delete`, MCP `delete_post`) moves a post to the trash and cancels its
scheduled channels in the same step. It needs `publication:delete` and the
person's agreement. Read the post first, then name the channels it cancels and
the published channels Postdot forgets, and say plainly that a published post
stays on the platform. Pass those published IDs as
`expectedPublishedPublicationIds` so a changed set is refused. It is refused with
`post_sending` while a channel is being sent and with `post_needs_answer` while a
channel waits for its outcome to be recorded; settle those first.

Removing a post with a published channel needs a project owner, or an editor
when the project policy `editorsCanRemovePublishedPosts` is on
(GET/PUT `/api/projects/{projectId}/policy`, CLI `projects policy`). The trash
keeps a post for the installation retention (30 days by default,
`/api/settings/trash`). GET `/api/projects/{projectId}/trash/posts` lists it,
POST `.../posts/{postId}/restore` brings it back unchanged (cancelled channels
stay cancelled), and POST `.../posts/{postId}/purge` deletes it permanently for
project owners only. A post in the trash answers other routes with
`post_in_trash`. Nothing here removes anything from a platform.

## Deleting a published post on its platform

POST
`/api/projects/{projectId}/publications/{publicationId}/remove-remote` (CLI
`publications remove-remote --confirm`, MCP `remove_publication_from_platform`)
deletes a published channel version on Bluesky, Mastodon, X, Discord, Telegram,
LinkedIn, a Facebook Page or Instagram with Facebook Login and content management access. It deletes all recorded thread and album messages.
The post stays in Postdot. It needs `publication:remove_remote`, the same
authority as removing a published post (project owner, or editor under the
project policy) and the person's agreement naming the platform and account.
Pass `expectedExternalId` from the publication you read so a changed one is
refused with `write_conflict`.

Check the Telegram publication's `publishedAt` before asking for confirmation.
Telegram allows bot deletion only within 48 hours of sending. For an older post,
tell the person to delete it in Telegram. The API reports `removal_window_expired`
when the window has closed. Facebook restricts Page post deletion to eligible
apps. If access is unavailable, direct the person to Facebook's Page tools.

The same action returns a DEV article to drafts or sends a configured Custom HTTP
retraction. A successful DEV unpublish is recorded as `removed` and emits
`publication.removed`. Delete posts from direct Instagram Login connections
in Instagram.

`remoteRemoval.state` is `removed` (also when the post was already gone),
`failed` (`requiresReconnect` asks for a reconnect, for example a Bluesky
connection without delete permission) or `ambiguous` (the result is unknown:
ask the person to check the platform before retrying). Retrying is safe and
never deletes a different post. Success emits the `publication.removed`
webhook. Other providers answer `remote_removal_unsupported`. When the channel
is now connected to a different account or server than the one that published
the post, the request is refused with `destination_changed`: the person removes
it on the platform directly.

## Unknown, failed or manual outcomes

In `@postdot/cli` (or `bun run postdot`), `posts compose` saves post text and
channel drafts atomically without promotion. `publications publish` records
completion of a scheduled manual item, before its time too; it does not send an automatic provider request.
Do not use it as a generic publish-now operation. `publications undo-publish`
(MCP `undo_manual_publication`) withdraws a mistaken manual record; the item
becomes due by hand again. `publications retry` applies only to eligible failed
automatic work. Ambiguous effects require inspection/reconciliation, not
unconditional retry. A lost response to post creation may have created drafts;
inspect the list before creating them again. Report unverified delivery honestly.

## Reacting to due manual work

A project owner can subscribe a tool to project events with
a webhook (Studio project settings, `/api/projects/{projectId}/webhooks`, MCP
`create_webhook`; API keys need `webhook:manage`). A `publication.due` event names
a manual publication that reached its time. Read its content with the API, post it,
then record the address at once with `publications publish --external-url` (MCP
`publish_manual_publication`). A second recording is refused, which protects
against two tools handling the same event. Events carry identifiers only, never
post text. Guide: https://postdot.app/docs/webhooks/
