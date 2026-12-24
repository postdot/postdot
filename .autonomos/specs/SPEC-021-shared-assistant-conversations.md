# SPEC-021 Shared Assistant conversations

- Status: proposed for Labs. Owner: Product.
- Provenance: AI-827, owner proposal, 2026-12-06; owner decisions of 2026-12-07 on conversation
  scope, shared project memory, history management and key approvals. Conversation search was
  requested in [#198](https://github.com/postdot/postdot/issues/198) and shipped in
  [#206](https://github.com/postdot/postdot/pull/206).
- Builds on [SPEC-018](SPEC-018-assistant-in-studio.md),
  [SPEC-019](SPEC-019-assistant-workspace.md),
  [ADR-104](../decisions/ADR-104-assistant-in-studio.md),
  [ADR-105](../decisions/ADR-105-assistant-scope-and-prompt-injection-defence.md) and
  [ADR-106](../decisions/ADR-106-assistant-memory.md). Acceptance would extend SPEC-019's
  conversation scope for Labs. Extracted project memory amends ADR-106 sections 9 and 11 for
  shared conversations.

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

Nothing in the current model records an audience or a project set for a conversation, so a
shared conversation needs its own records, audience resolution and permission checks. The scope
also has to support a conversation that spans several projects, without a later migration
rewriting the model.

## Scope and access

Choose the audience when you create the conversation. **Private** is the default, and the
existing conversations keep it. A shared conversation can change to another shared scope later,
or narrow to private. A private conversation never becomes shared. Starting a shared
conversation creates an empty history, and there is no transcript import, public link or
invitation that grants access to a conversation.

| Scope         | Audience                                                                                         |
| ------------- | ------------------------------------------------------------------------------------------------ |
| Private       | The conversation owner, under existing private behavior.                                         |
| Project       | Users with live read access to that project.                                                     |
| Channel       | Users with live read access to the named project and its active attachment to the named channel. |
| Cross-project | Users with live read access to every project in the conversation's project set.                  |

A cross-project conversation records its projects as a set when someone creates it, from the
projects that person can read, up to `sharedAssistantMaxProjects` (50), the one constant the
API, Studio and this specification share. The set belongs to the conversation, so a later change to
workspace access does not change the audience by itself. A conversation is visible as a whole
or not at all: Postdot never renders part of a transcript to a reader who satisfies only some
of its scopes, because one message can quote another project.

### The audience only shrinks

Every scope the conversation has used stays in its scope history, and read access requires
satisfying all of them with live access. The audience is therefore the intersection of those
audiences, which only shrinks: changing scope adds a requirement and never adds a reader. Text
written for a wide audience cannot reach someone outside it after the scope narrows.

- A private conversation never becomes shared. Its turns were built with personal memory,
  personal settings and a private provider session, so sharing them would disclose private
  context. Start a shared conversation instead. A shared conversation can become private, which
  only narrows the audience and keeps its history.
- Changing scope is a manage action, covered by the table below, and the person sees the
  resulting audience before it applies. The change applies to retained history and to new turns.
- Removing a project from the set never widens access. The requirement for that project stays
  recorded while any message from it is retained. Permanent deletion of a project in the set
  retires the conversation with the project, under the parent read policy.

A channel belongs to a workspace and can have several project attachments. In Labs, the
channel conversation is anchored to one of those projects. Members entering through another
attachment see their own project's conversations. A workspace owner's channel management
access does not by itself grant access to conversations in any attached project. Use the
existing direct and team project grants, channel attachment checks and effective role policy.
Installation administration alone grants no transcript access. See
[ADR-095](../decisions/ADR-095-workspace-channels-and-project-attachments.md) and
[SPEC-009](SPEC-009-shared-channel-workflows.md).

| Shared action                                                          | Required live access                                                                                                                                                                                                                       |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Discover, read all retained history, search, subscribe to live updates | Project viewer or higher in every scope of the conversation's history.                                                                                                                                                                     |
| Create, join as a participant, post                                    | Project editor or higher in at least one project of the conversation, and live read access to the whole conversation. An effect stays inside the projects where the author is an editor. The first accepted message also joins the author. |
| Rename, change model, change scope, archive or restore                 | Project editor or higher in every project of the set, and the caller must still read the conversation.                                                                                                                                     |
| Permanently delete                                                     | Project owner in every project of the set, with explicit confirmation. Available for archived conversations where the owner can still read the scope.                                                                                      |

Project roles govern shared history, and the creator holds no extra right. A creator who loses
the required project access loses the conversation like any other member, and a creator's
departure leaves the conversation with the project. Private conversations keep their existing
read, rename and delete behavior.

Joining registers a participant for display. It confers no permissions and is unnecessary for
reading. A participant can leave the roster without removing their messages or losing access
as a project member. Personal pins, if exposed for shared conversations, belong to the viewer.
Account-wide private history clearing affects private history only.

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
  or channel deletion removes the conversations owned by that scope, and a project in a
  cross-project set retires that conversation. See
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
conversation's projects and optional channel, the authorized shared transcript up to the
triggering message, and bounded, audience-safe Postdot tool results. The transcript includes
attributed user messages and completed Assistant replies for preceding turns. Apply this
boundary to provider requests, summaries, retries, tools, titles, approval cards and typed
blocks. Check server-resolved references and attachments before admitting them. Storage
ownership, link or media access and tool-returned fields must fit the whole audience. If an
object has narrower access, omit it from the request and from shared output even when the
author can access it.

- **Project memory.** Project memory is the project's guidelines object under ADR-106 section
  11: the tone, formality, terminology and fact-checking rules for everything published from
  that project. Every member reads it, and it applies to every shared turn in that project. A
  channel conversation uses the project's general rules plus the rules for that channel, and
  omits other channel metadata. A project conversation applies channel-specific rules only to
  eligible channels relevant to the request, and channel guidance takes precedence for that
  channel's content. Core policy governs tools and effects. The Assistant maintains the object
  as collaborators work:
    - The model records a durable rule with the `remember_project_rule` tool when the author's
      own message states one for the project's content, in any language, and stamps the entry
      with the author, conversation, source message and time. A repeated rule replaces the entry
      it supersedes instead of adding a near duplicate.
    - It reads only that author's message. Tool results, imported text, provider output, another
      conversation and names or mentions in text never become a rule, and no message produces
      more than one entry within the project's guideline budget.
    - Capture is model-driven, like personal memory: the model understands an instruction in any
      participant's language and calls the tool during that author's turn. Code grounds the call
      in the triggering message (the cited basis message must be that message, re-read by stored
      id), and the statement passes the same code checks before any write. No keyword matching in
      code decides what counts as a rule.
    - The save is immediate, with no approval card. The transcript shows a calm saved note with
      Undo. An entry uses the normalization, length limit and credential check of ADR-106 section
      4, and stays in the author's language. The style-only judgment and the refusal of personal
      or special-category data are the model's, per ADR-106 section 11a; code checks length and
      credentials.
    - One rights rule covers both paths: a project editor or owner, or a workspace manager, can
      write a rule through the Assistant and can also undo, edit, supersede or delete any entry,
      including another collaborator's, in the ordinary guidelines editor. Project membership grants reading, as it does for every guideline. The change
      records who changed it and when, and the entry links to its conversation while that
      conversation exists. In a cross-project conversation the model names the target project,
      and the tool accepts only a project in the conversation's editable set.
    - Guidelines carry style and content only, never permission. A stored rule cannot authorize a
      tool call, a project, a disclosure or an approval, and the prompt says so.
- **Private context.** The shared request path never queries personal memory, including
  personal entries with a project ID. It omits personal settings, the current Studio page,
  summaries from other conversations, and private provider credentials or sessions. A
  provider session or prompt cache belongs to the shared conversation alone. Omit the
  memory tools, private search, personal memory opt-in and guideline-to-personal-memory
  fallback. External clients fetching their user's memory use a separate endpoint. A member
  can intentionally type their own text into a shared message. Postdot never inserts their
  saved preferences for them.
- **Explicit guideline changes.** People with the existing guideline management authority can
  update project guidance in its editor. A shared turn can offer a correction to an existing
  entry as a card, which requires an explicit request, a live guideline manager's approval, a
  pinned revision and grounding in the triggering author's message. A channel turn proposes
  rules for its channel only. Do not retain or expose transcript excerpts in the guideline
  record's public representation. Recording a new rule above needs no card because it only adds
  a style or content rule with visible provenance, and any project editor can undo it in place.
- **Shared model.** Use a connection and model enabled by the installation administrator.
  Start on the installation default. Shared turns use the fixed conversation settings, and a
  manager confirms a replacement if the configured model is disabled. Advertise the model
  provider to participants using the existing picker or status. A cross-project conversation
  sends the transcript of every project in its set, which every reader can already read.
  Exclude event-started turns, browser and web tools from the first Labs scope.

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

For shared turns, impose a stricter scope than ADR-105's private write-scope rule. A
conversation can read and write allowed objects in the projects of its set: the single project
of a project conversation, the projects a cross-project conversation covers, and, for a channel
conversation, that project's objects confined to its channel. Every reader can already read
every project in the set, so an effect inside the set discloses nothing new. Filter mixed
results before returning them to the model. Refuse an effect when it would change a shared
source or another channel as a side effect, unless the action itself is provably confined to
the named channel and owning project. Deny reads and writes outside the set in Labs. Even an
approved out-of-set write would reveal its snapshot or outcome to the shared audience. Studio
navigation, @ references and approvals cannot expand that audience. To work elsewhere, start a
conversation in that scope. ADR-105's out-of-project approval rule continues to govern private
turns.

Keep the ADR-104 and ADR-105 approvals for delivery, media on existing posts, deletion and
sharing. Confirmations name the author, exact effect, project and affected channel or post. The
turn's author decides, through an authenticated Studio session or through an API key that holds
the approval capability. A key approves only inside its live project scope, capability ceiling
and the conversation's scope, and the approval records the key reference. No principal approves
another person's effect. Studio may show other readers that an answer is waiting, with approval
details only where permitted, and the card names the key's owner rather than the key. On
execution, recheck author, original credential, exact target, snapshot revisions and lifecycle
at the normal effect boundary. Expire an approval after a bounded wait. A canceled, expired or
stale approval requires a fresh request. Completed effects keep their receipts.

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
  write access. Anyone with project owner rights in the conversation's projects can stop an
  active answer or cancel queued turns in scope. Readers can disconnect locally without
  stopping the answer. Canceling keeps the committed user message, marks the turn stopped and
  invalidates unconsumed approvals. Any retained partial answer is labeled incomplete and
  excluded from search and subsequent model input.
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
Support a project and optional channel filter. A cross-project conversation matches only for a
viewer who satisfies every scope in its history, and a title hit never names a project the
viewer cannot read. Preserve private owner-only results for sessions and the current
private-key search contract. A project-restricted key can search shared conversations through a
project-qualified route. A search result carries the scope and stable message anchor. Opening
the result rechecks access. Keep the existing priorities and language handling, and index only
visible committed message text. Exclude tool payloads, reasoning, approval details and partial
streams. Delete searchable text with the transcript and prevent interrupted backfills from
restoring deleted rows.

People mentions use a server-resolved user reference alongside the existing Postdot object
mentions. Offer only users eligible to read this conversation. Check sender and recipient
access on submission. A mention neither joins the recipient nor invokes an agent. One
committed message creates at most one in-app notification per mentioned user, excluding the
sender. Use a generic notice and a message link. Check live access and Labs state again for
inbox rows, unread counts, events and link resolution. Revoke stale notifications on access
loss or deletion. Assistant text and tool output send no mention notifications. Defer email,
push, general activity subscriptions and automated replies.

## Storage, migration and clients

- Add shared conversation records with a scope kind (`project`, `channel` or `cross_project`),
  an optional channel attachment, a project set and an ordered scope history. Store a stable
  conversation ID, lifecycle, creator attribution, title, model selection, revision and
  retention timestamps. Resolve the audience from the scope history rather than from one
  column, so a later scope change cannot widen access. Use scoped relationships to enforce
  ownership on both database engines. Store participant preferences separately. Private
  conversations stay in the existing user-keyed records, and the scope kind carries the shared
  cases without a second model for them.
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
  runs on SQLite and PostgreSQL. There is no private history backfill into shared storage, and
  existing private rows gain no audience.
- Apply the installation's Assistant retention policy to shared history from its last
  message. Archive does not extend retention. Include shared durable data in backup and
  restore, including fenced cleanup and replay metadata. Document which data remains during
  rollback and its retention limits. An older binary can operate on private history while
  shared records remain dormant. Disable and drain shared runs before rolling back. Reconcile
  retention and parent deletions before exposing shared data after upgrading again.
- Publish one HTTP contract for list, get and history, create, join and leave, send, status
  and stop, rename, model and scope selection, archive and restore, delete, search and live
  updates. Read and write actions accept sessions or appropriately scoped user API keys. Add
  explicit `conversation:write`, `conversation:manage` and `conversation:approve` capabilities
  next to the existing `conversation:read`, so existing restricted keys gain no new authority
  silently. A key with an explicit action list holds only what it names, so approval is opt-in:
  `conversation:write` or `conversation:manage` never implies it. A key that inherits all
  actions holds `conversation:approve` like the rest. Apply each capability as a ceiling over
  the live role and the conversation's projects, and a key approves only while its live status,
  project scope and ceiling allow it.
  Keep operation IDs, OpenAPI, client types, MCP tools and `postdot assistant conversation`
  commands aligned. MCP and CLI can fetch status and incremental history using the same stable
  cursors and perform the same key-authorized actions. Studio uses live updates. Standard
  destructive confirmation applies to interactive clients and noninteractive requests.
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
Offer **Project**, **Channel** and **Cross-project** in a compact scope picker before the first
send. The channel choice shows its project. The cross-project choice lists the projects it
covers, from the ones the person can read. The picker preselects the person's last confirmed
scope for those projects, and never a broader one. Say who can see the conversation at the
point of creation, including that new project members can read its history and that changing
the scope later only narrows who can read it, never opening the history to someone outside an
earlier scope. A private conversation says plainly that it cannot become shared and offers a
new shared conversation instead. A channel deep link can preselect its scope and still shows
the audience before sending.

The title and a quiet, labeled scope indicator sit together above the transcript. Keep the
scope visible in the split view and at phone width. A cross-project indicator shows the project
count and lists the projects in its disclosure. Use Solar Linear icons and text for the scope
choices. Give participants a single named control that opens the roster of current
participants. Use names and available avatars, with the full roster in the disclosure and no
online-presence claim. Put author names above message groups, including the viewer's own.
Use spacing, type and surface contrast to establish hierarchy without structural borders.
Preserve focus and input affordances.

Show a pending send or active answer near its message. Keep another participant's stream
from moving the reader's scroll or taking focus from the composer. Offer Stop only to an
eligible user. Put rename, model, scope, archive and delete in the title menu. A scope change
names the resulting audience and the projects it leaves behind before it applies. A card that
awaits a key approval names the key's owner. Viewers see a readable transcript with a short
role explanation where the composer would be. Archived, model-unavailable and access-lost
states give a direct return to available conversations. On narrow screens, keep scope and
participants reachable without opening a second panel over the conversation. Apply
[ADR-103](../decisions/ADR-103-studio-experience-principles.md),
[DESIGN.md](../../DESIGN.md) and [SPEC-010](SPEC-010-web-experience-standard.md).

## Risks and open questions

Loss of project access can race a response, and an author's private data can enter a prompt
well before a tool executes. Keep shared authorization and prompt isolation in the first
acceptance gate. Shared queues also increase model usage and durable storage. Measure queue
wait, search size and query time against representative histories and Postdot's idle memory
budget before proposing stable availability. Model-recorded project memory adds a write path
that runs without a card, so its provenance, budget and revert path are review criteria: the
Labs evaluation counts how often an editor undoes an entry, and a high rate turns recording
into a card.

One question stays open for a later decision:

1. **Channel audience.** Should one conversation span all projects attached to a channel?
   Start with one project attachment. A workspace-wide channel transcript would need a
   channel-only data and guidance policy of its own.

## Owner decisions (2026-12-07)

The owner resolved four questions, and the decision text above reflects each answer.

1. **Conversation scope.** Scope is adjustable and can span projects: private, one project, a
   channel, or a cross-project set. Records carry the scope kind, the project set and the scope
   history from the first migration, so later phases need no rewrite. The audience can only
   shrink, so cross-project content never reaches someone outside the audience it was written
   for.
2. **Shared project memory.** Project memory works like personal memory but belongs to the
   project. The model records a rule from any authorized collaborator's own message, in that
   collaborator's language, and records the author and time. Collaborators who can edit the
   project can undo, edit, supersede or delete them, through the Assistant path and the
   guidelines editor alike. Personal preferences stay personal and never enter a shared
   request. This amends ADR-106 sections 9 and 11 for shared conversations, and the
   implementation PR updates that record.
3. **History management.** Project roles govern shared history, not the creator. Editors rename,
   choose the model, change the scope, archive and restore. Owners delete permanently, under the
   existing destructive confirmation.
4. **Key approvals.** A key may drive and approve Assistant actions inside the capabilities,
   project scope and ceilings granted to it. Approval is opt-in and never inherited silently,
   and it cannot exceed the author's live rights.

## Implementation plan

Each step is a separate PR. Keep the feature off throughout development. The last step allows
an administrator to opt in after the preceding contracts pass together.

| PR  | Scope                                                                                                                                                                | Risk and dependency                                                                                                                        | Acceptance proof                                                                                                                                                                                                                                                                                                                                                                                                                  |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Shared storage with scope kind, project set, scope history and audience resolution; project roles for shared actions; the Labs gate with shared entry points closed. | Foundation. A wrong intersection exposes history or hides it from every member, and a scope change that ignores the history widens access. | SQLite and PostgreSQL upgrade and restore with legacy private data. Exercise direct and team grants, cross-project intersection, narrowing, the private-to-shared refusal, workspace and installation administrators, scoped keys, another attachment to the same channel, detach, restore and delete.                                                                                                                            |
| 2   | Shared transcript and durable turn admission, run ownership, cancellation and scoped subscriptions.                                                                  | Depends on 1. Duplicate sends, stale visibility and replay can cross a user or process boundary.                                           | Race two writers, key retry, queue saturation, reconnect, role loss, stop versus completion and leader restart. Prove one answer per accepted request and no events after revocation.                                                                                                                                                                                                                                             |
| 3   | Isolated model context, extracted project memory with provenance, guideline filtering, author-bound tools and approvals from a session or an enabled key.            | Depends on 2. A private prompt value, a broader tool result or an extracted rule can reach the entire audience.                            | Capture provider requests with different personal settings, memories and transcript markers for two authors. Extract rules from two collaborators, revert one as a manager, and confirm a poisoned tool result writes nothing. Cover restarts, summaries, disabled model, foreign references, mixed-channel writes, approval drift, a key without the approval capability, live downgrade and key revocation at effect admission. |
| 4   | Scope-aware title and message search, mentions, inbox delivery, API, MCP and CLI parity with the new capabilities.                                                   | Depends on 2 and 3. Indexes and secondary surfaces can leak presence or details even when transcript reads are denied.                     | Compare SQLite and PostgreSQL search, private legacy hits, scoped API keys and ranking after exclusion. Exercise revocation, disable, cursor replay and retention. Verify OpenAPI, MCP discovery, CLI and notification behavior on the same fixtures.                                                                                                                                                                             |
| 5   | Studio scope picker and scope change, attribution, roster, queue and approval states, guideline provenance, and Labs opt-in. Write the operator and client guides.   | Depends on 1 to 4. A mistaken audience selection or misleading status changes what people share.                                           | Two-user Studio journey from creation through scope change, mention, response, extraction, approval, search and access removal. Verify private defaults, runtime disable and re-enable, localizations, both themes, 1440 and 390 px, keyboard and screen reader behavior.                                                                                                                                                         |

The owner resolved the questions above on 2026-12-07, so the proposal is ready for its first
PR. Evaluate the Labs workflows before any stable release decision.
