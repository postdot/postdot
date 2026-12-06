# SPEC-021 Shared Assistant conversations

- Status: proposed for Labs. Owner: Product.
- Provenance: AI-827, owner proposal, 2026-12-06. Conversation search was requested in
  [#198](https://github.com/postdot/postdot/issues/198) and shipped in
  [#206](https://github.com/postdot/postdot/pull/206).
- Builds on [SPEC-018](SPEC-018-assistant-in-studio.md),
  [SPEC-019](SPEC-019-assistant-workspace.md),
  [ADR-104](../decisions/ADR-104-assistant-in-studio.md),
  [ADR-105](../decisions/ADR-105-assistant-scope-and-prompt-injection-defence.md) and
  [ADR-106](../decisions/ADR-106-assistant-memory.md). Acceptance would extend SPEC-019's
  conversation scope for Labs.

## Problem

A team preparing a launch can work in the same project and use the same channels, but each
person has a separate Assistant history. A shared conversation gives the team one place to
see what was asked, answer each other and follow the Assistant's work. A user working through
an API key can take part under the same name and access rules as a user in Studio.

Today, Postdot lists conversations by `(user_id, id)` and stores their durable transcripts
under the user's Assistant directory. Search uses the same user boundary, including the
legacy transcript backfill. Studio submits turns through session routes. The private runtime
uses the user's Assistant credential for tool calls and can inject both personal memory
scopes. The shared runtime needs its own context and authorization. See the
[conversation store](../../packages/db/src/assistant-conversation-store.ts),
[search store](../../packages/db/src/assistant-search-store.ts), and
[Assistant runtime](../../apps/api/src/modules/assistant/runtime.ts).

## Scope and access

Choose the audience when creating the conversation. The default is **Private**. The scope is
fixed for the life of the conversation. Starting a shared conversation creates an empty
history. There is no conversion, transcript import, public link or invitation that grants
access to a conversation.

| Scope | Audience |
| --- | --- |
| Private | The conversation owner, under existing private behavior. |
| Project | Users with live read access to that project. |
| Channel | Users with live read access to the named project and its active attachment to the named channel. |

A channel belongs to a workspace and can have several project attachments. In Labs, the
channel conversation is anchored to one of those projects. Members entering through another
attachment see their own project's conversations. A workspace owner's channel management
access does not by itself grant access to conversations in any attached project. Use the
existing direct and team project grants, channel attachment checks and effective role policy.
Installation administration alone grants no transcript access. See
[ADR-095](../decisions/ADR-095-workspace-channels-and-project-attachments.md) and
[SPEC-009](SPEC-009-shared-channel-workflows.md).

| Shared action | Required live access |
| --- | --- |
| Discover, read all retained history, search, subscribe to live updates | Project viewer or higher, within the conversation's scope. |
| Create, join as a participant, post | Project editor or higher, with an active scope and conversation. The first accepted message also joins the author. |
| Rename, change model, archive or restore | The creator while still an editor, or a project owner. The caller must still have access to the scope. |
| Permanently delete | Project owner with explicit confirmation. Available for archived conversations where the owner can still read the scope. |

Joining registers a participant for display. It confers no permissions and is unnecessary for
reading. A participant can leave the roster without removing their messages or losing access
as a project member. Personal pins, if exposed for shared conversations, belong to the viewer.
A creator's departure leaves the conversation with the project. Account-wide private history
clearing affects private history only.

- A grant added later gives the member access to all retained messages in scope. Revoking the
  last applicable grant or detaching the channel removes the conversation from lists, search,
  badges and notification views. Subsequent reads, message anchors and subscriptions use the
  same hidden-not-found behavior as other inaccessible resources. Previously seen text may
  already have been copied by the reader.
- Recheck access on subscription and before delivering every event or replay batch. On access
  loss, close the stream, discard buffered output and clear Studio's cached transcript and
  search results. The server must enforce this even if Studio misses an invalidation. An
  editor downgraded to viewer can still read, but loses write, stop and approval rights.
- Access loss removes the member from the active roster and cancels their queued turns,
  active run and pending approvals. Committed messages stay attributed in retained
  history. Access restored later gives a fresh read and join path, with no automatic replay.
- Conversation archive keeps history readable under current scope rules and blocks new
  messages and effects. Archive cancels queued and running turns and pending approvals.
  Project, workspace or channel retirement follows the parent resource's read policy and
  stops new work. A channel detachment hides the conversation and archives
  it. Reattaching the channel makes retained history eligible for read again. Restoring a
  conversation takes an explicit action and does not restart canceled work. Permanent project
  or channel deletion removes the conversations owned by that scope. See
  [ADR-094](../decisions/ADR-094-project-and-workspace-lifecycle.md).

## Attribution and participation

At admission, Postdot stamps each message with the authenticated user ID and a display-name
snapshot. The sender supplies the content. Studio, API and search use the stored sender name
for every user-authored message, including the viewer's own. Assistant messages carry the
Assistant identity and the ID of the message they answer. An account rename does not rewrite
history. Two accounts with the same name remain distinct by ID. Deleted accounts follow
Postdot's attribution and erasure policy. Revocation by itself leaves past attribution intact.

An API key authenticates as its owner. Store the credential reference as restricted audit
provenance and for live reauthorization. The key label, key ID and secret are absent from
shared history, participant lists and model input. A user can operate an agent under their
own account or give the agent a normal Postdot account with a useful name. There is one user
model and one roster entry per user, regardless of credential or client.

The Assistant answers each accepted user message in the common transcript. It can address
that author by name and refer to other speakers by their attributed names. Bind replies and
actions to a message ID. A name in message text, a mention or a model-generated choice carries
no identity or authority. Names in the model request are escaped display data.

## Context, memory and effects

Build a shared request from an allowlist. Include Postdot's core Assistant instructions, the
fixed project and optional channel, the authorized shared transcript up to the triggering
message, and bounded, audience-safe Postdot tool results. The transcript includes attributed
user messages and completed Assistant replies for preceding turns. Apply this boundary to
provider requests, summaries, retries, tools, titles, approval cards and typed blocks. Check
server-resolved references and attachments before admitting them. Storage ownership, link or
media access and tool-returned fields must fit the whole audience. If an object has narrower
access, omit it from the request and from shared output even when the author can access it.

- **Project memory.** For Labs, the project guidelines are the durable shared project memory
  under ADR-106 section 11. Use that project's published guidelines, with eligible
  channel-specific rules and the channel's configured Assistant instructions when applicable.
  For a channel conversation, use general project rules plus rules for that channel and omit
  other channel metadata. For a project conversation, apply channel-specific rules only to
  eligible channels relevant to the request. Channel guidance takes precedence for that
  channel's content. Core policy governs tools and effects.
- **Private context.** The shared request path never queries personal memory, including
  personal entries with a project ID. It omits personal settings, the current Studio page,
  summaries from other conversations, and private provider credentials or sessions. A
  provider session or prompt cache belongs to the shared conversation alone. Omit the
  memory tools, private search, personal memory opt-in and guideline-to-personal-memory
  fallback. External clients fetching their user's memory use a separate endpoint. A member
  can intentionally type their own text into a shared message. Postdot never inserts their
  saved preferences for them.
- **Guideline changes.** People with the existing guideline management authority can update
  project guidance in its editor. If a shared turn offers a guideline change, require an
  explicit author request, the author as live guideline manager, a pinned revision and an
  approval from that author. Ground the proposal in the triggering author's message. A
  channel turn can propose a rule for its channel only. Do not retain or expose transcript
  excerpts in the guideline record's public representation. No automatic extraction or
  cross-conversation retrieval.
- **Shared model.** Use a connection and model enabled by the installation administrator.
  Start on the installation default. Shared turns use the fixed conversation settings, and a
  manager confirms a replacement if the configured model is disabled. Advertise the model
  provider to participants using the existing picker or status. Exclude event-started turns,
  browser and web tools from the first Labs scope.

### Authorization at action time

For each operation, intersect the triggering author's **live** permissions, the submitting
credential's remaining project scope and capabilities, the admission ceiling, and the
conversation's scope and lifecycle. The author is the user who sent that turn. Bind the
principal and credential reference to it on admission. Resolve them again at dequeue, tool
read, approval, effect admission and recovery. A session-authored turn uses live user
permissions and a narrow internal credential bound to that author, within the approved
scope. A key-authored turn carries the original key's ceiling even if its owner later signs
in with a session. Postdot resolves current key status and limits from its credential record,
without storing the bearer secret in the turn. An expired or revoked key fails closed. Earlier
messages provide context. Bind the current turn to the triggering message and stamp effects
with its authenticated actor through the normal Postdot action boundary.

For shared turns, impose a stricter scope than ADR-105's private write-scope rule. A project
conversation can read and write allowed objects in its project. A channel conversation can
work only on that project's objects confined to its channel. Filter mixed results before
returning them to the model. Refuse an effect when it would change a shared source or another
channel as a side effect, unless the action itself is provably confined to the named channel
and owning project. Deny out-of-scope reads and writes in Labs. Even an approved cross-project
write would reveal its snapshot or outcome to the shared audience. Studio navigation, @
references and approvals cannot expand that audience. To work elsewhere, start a conversation
in that scope. ADR-105's out-of-project approval rule continues to govern private turns.

Keep the ADR-104 and ADR-105 approvals for delivery, media on existing posts, deletion and
sharing. Confirmations name the author, exact effect, project and affected channel or post.
Only the initiating user can approve or decline through an authenticated Studio session,
including a user whose message came from an API key. The API key can inspect the status of
its approval within its live scope. It cannot grant an Assistant approval. Studio may show
other readers that an answer is waiting, with approval details only where permitted. On
execution, recheck author, original credential, exact target, snapshot revisions and
lifecycle at the normal effect boundary. Expire an approval after a bounded wait. A canceled,
expired or stale approval requires a fresh request. Completed effects keep their receipts.

## Turn order and cancellation

- Assign a server order and stable ID to each accepted message in one durable admission step.
  A client send ID deduplicates retries for that author in the conversation. Repeating the
  same send ID returns its existing result. Reusing the ID with different content conflicts.
- One answer runs at a time per conversation, including time spent waiting for approval.
  Concurrent sends enter a bounded first-in, first-out queue, with at most one waiting
  message per author and five per conversation. If full, return a retryable busy result and
  keep the unsent draft in Studio. Installation Assistant limits still apply. A reply is
  displayed with its triggering message even when other messages arrived during streaming.
  A queued message cannot enter the context of an earlier turn.
- The author can cancel their queued turn or stop their active answer while they retain
  write access. A project owner can stop an active answer or cancel queued turns in scope.
  Readers can disconnect locally without stopping the answer. Canceling keeps the committed
  user message, marks the turn stopped and invalidates unconsumed approvals. Any retained
  partial answer is labeled incomplete and excluded from search and subsequent model input.
- After reconnect, clients resume from a durable cursor and get current authorization and
  turn status. One leader owns execution. On restart, reauthorize queued work and resume
  only from a durable checkpoint that preserves effect identity. If the effect outcome is
  unknown, surface it for review and do not replay automatically. Race stop, disable and
  revocation against the same effect admission fence. Work already admitted follows the
  existing effect finalization rules. Record the outcome and continue the queue only if
  the conversation still admits new work.

## Search and notifications

Extend #198's title and committed-message search to authorized scopes. Apply the viewer's
live scope and key ceiling before ranking, limiting, building snippets or returning counts.
Support a project and optional channel filter. Preserve private owner-only results for
sessions and the current private-key search contract. A project-restricted key can search
shared conversations through a project-qualified route. A search result carries the scope
and stable message anchor. Opening the result rechecks access. Keep the existing priorities
and language handling, and index only visible committed message text. Exclude tool payloads,
reasoning, approval details and partial streams. Delete searchable text with the transcript
and prevent interrupted backfills from restoring deleted rows.

People mentions use a server-resolved user reference alongside the existing Postdot object
mentions. Offer only users eligible to read this conversation. Check sender and recipient
access on submission. A mention neither joins the recipient nor invokes an agent. One
committed message creates at most one in-app notification per mentioned user, excluding the
sender. Use a generic notice and a message link. Check live access and Labs state again for
inbox rows, unread counts, events and link resolution. Revoke stale notifications on access
loss or deletion. Assistant text and tool output send no mention notifications. Defer email,
push, general activity subscriptions and automated replies.

## Storage, migration and clients

- Add shared conversation records owned by a project and optionally bound to its channel
  attachment. Store a stable conversation ID, scope and lifecycle, creator attribution,
  title, model selection, revision and retention timestamps. Use scoped relationships to
  enforce ownership on both database engines. Store participant preferences separately.
- Add durable message and turn records with ordered IDs, attribution and credential
  reference, request deduplication, status and effect identity. Reuse the current durable
  harness behind shared-scope storage keys, isolated from personal directories. If the
  runtime transcript and relational records use separate stores, make admission and recovery
  idempotent by message ID. Publish only committed state. Record deletion intent durably so
  cleanup and search indexing cannot resurrect an erased conversation after interruption.
- Keep existing private rows, transcript locations, model preferences and search indexes.
  Introduce shared search rows and indexes keyed by shared ID, using SQLite FTS5 and
  PostgreSQL full-text search as in #198. Keep shared transcripts out of legacy file readers
  and user-keyed index backfill. The migration only adds tables, relations and indexes and
  runs on SQLite and PostgreSQL. There is no private history backfill into shared storage.
- Apply the installation's Assistant retention policy to shared history from its last
  message. Archive does not extend retention. Include shared durable data in backup and
  restore, including fenced cleanup and replay metadata. Document which data remains during
  rollback and its retention limits. An older binary can operate on private history while
  shared records remain dormant. Disable and drain shared runs before rolling back. Reconcile
  retention and parent deletions before exposing shared data after upgrading again.
- Publish one HTTP contract for list, get and history, create, join and leave, send, status
  and stop, rename and model selection, archive and restore, delete, search and live updates.
  Read and write actions accept sessions or appropriately scoped user API keys. Add explicit
  shared-conversation read, write and manage capabilities so existing restricted keys gain
  no new authority silently. Apply each capability as a ceiling over the live role and
  bound project. Approval decisions follow the session boundary above. Keep operation IDs,
  OpenAPI, client types, MCP tools and `postdot assistant conversation` commands aligned.
  MCP and CLI can fetch status and incremental history using the same stable cursors and
  perform the same key-authorized actions. Studio uses live updates. Standard destructive
  confirmation applies to interactive clients and noninteractive requests.
- Register **Shared Assistant conversations** in Settings > General > Labs. It is an
  installation-level, administrator-controlled runtime switch, off by default. Existing
  Assistant availability still applies. Read the switch on direct requests, subscriptions,
  tool discovery, job admission and deferred execution. An off switch hides shared rows,
  search and notifications, closes streams, cancels queued and running turns, and expires
  pending approvals. Keep the data under ordinary retention and cleanup. Turning it back on
  restores authorized history without replay. Explicit shared entry points use the standard
  Labs-disabled response where it reveals no record. Private Assistant and search keep
  their current behavior. A later owner decision governs stable availability.

## Studio experience

Use the existing Assistant workspace and history. **New conversation** starts private.
Offer **Project** and **Channel** in a compact scope picker before the first send. The channel
choice shows its project. Say who can see the conversation at the point of creation, including
that new project members can read its history. A channel deep link can preselect its scope
and still shows the audience before sending.

The title and a quiet, labeled scope indicator sit together above the transcript. Keep the
scope visible in the split view and at phone width. Use Solar Linear icons and text for the
scope choices. Give participants a single named control that opens the roster of current
participants. Use names and available avatars, with the full roster in the disclosure and no
online-presence claim. Put author names above message groups, including the viewer's own.
Use spacing, type and surface contrast to establish hierarchy without structural borders.
Preserve focus and input affordances.

Show a pending send or active answer near its message. Keep another participant's stream
from moving the reader's scroll or taking focus from the composer. Offer Stop only to an
eligible user. Put rename, model, archive and delete in the title menu. Viewers see a
readable transcript with a short role explanation where the composer would be. Archived,
model-unavailable and access-lost states give a direct return to available conversations.
On narrow screens, keep scope and participants reachable without opening a second panel over
the conversation. Apply [ADR-103](../decisions/ADR-103-studio-experience-principles.md),
[DESIGN.md](../../DESIGN.md) and [SPEC-010](SPEC-010-web-experience-standard.md).

## Risks and owner decisions

Loss of project access can race a response, and an author's private data can enter a prompt
well before a tool executes. Keep shared authorization and prompt isolation in the first
acceptance gate. Shared queues also increase model usage and durable storage. Measure queue
wait, search size and query time against representative histories and Postdot's idle memory
budget before proposing stable availability.

1. **Channel audience.** Should one conversation span all projects attached to a channel?
   Start with one project attachment. A workspace-wide channel transcript would need a
   channel-only data and guidance policy of its own.
2. **Project memory.** Do teams need durable shared facts beyond guidelines? Start with
   the project guidelines and channel rules. Revisit structured shared facts after Labs
   feedback, with explicit editor roles and provenance.
3. **Moderation.** Should editors besides the creator be able to archive conversations?
   Start with the creator while still an editor and project owners. Reserve permanent
   deletion for project owners.
4. **Agent approvals.** Should a key be able to authorize an Assistant effect that requires
   confirmation? Start with the initiating user's Studio session for approval. Keys can
   submit, observe and cancel under their live ceilings.

## Implementation plan

Each step is a separate PR. Keep the feature off throughout development. The last step allows
an administrator to opt in after the preceding contracts pass together.

| PR | Scope | Risk and dependency | Acceptance proof |
| --- | --- | --- | --- |
| 1 | Expand storage and define scope policy, attribution and lifecycle. Register the Labs gate with shared entry points closed. | Foundation. A scope mismatch can expose history or orphan it during retirement. | SQLite and PostgreSQL upgrade and restore with legacy private data. Exercise direct and team grants, workspace and installation administrators, scoped keys, another attachment to the same channel, detach, restore and delete. |
| 2 | Shared transcript and durable turn admission, run ownership, cancellation and scoped subscriptions. | Depends on 1. Duplicate sends, stale visibility and replay can cross a user or process boundary. | Race two writers, key retry, queue saturation, reconnect, role loss, stop versus completion and leader restart. Prove one answer per accepted request and no events after revocation. |
| 3 | Isolated model context, guideline filtering, author-bound tools and approvals. | Depends on 2. A private prompt value or broader tool result can reach the entire audience. | Capture provider requests with different personal settings, memories and transcript markers for two authors. Cover restarts, summaries, disabled model, foreign references, mixed-channel writes, approval drift, live downgrade and key revocation at effect admission. |
| 4 | Scope-aware title and message search, mentions, inbox delivery, API, MCP and CLI parity. | Depends on 2 and 3. Indexes and secondary surfaces can leak presence or details even when transcript reads are denied. | Compare SQLite and PostgreSQL search, private legacy hits, scoped API keys and ranking after exclusion. Exercise revocation, disable, cursor replay and retention. Verify OpenAPI, MCP discovery, CLI and notification behavior on the same fixtures. |
| 5 | Studio scope picker, attribution, roster, queue and approval states, and Labs opt-in. Write the operator and client guides. | Depends on 1 to 4. A mistaken audience selection or misleading status changes what people share. | Two-user Studio journey from creation through mention, response, approval, search and access removal. Verify private defaults, runtime disable and re-enable, localizations, both themes, 1440 and 390 px, keyboard and screen reader behavior. |

The first implementation PR follows owner review of this proposal. Evaluate the Labs workflows
before any stable release decision.
