<!-- cspell:ignore Letta MINJA SpAIware EDPB -->

# ADR-106: Assistant memory of a person's preferences

- Status: accepted (owner decisions of 2026-11-30); amended for shared conversations on
  2026-12-07 by [SPEC-021](../specs/SPEC-021-shared-assistant-conversations.md)
- Scope: Assistant prompt and tools (`apps/api/src/modules/assistant`), a new memory store in
  `packages/db`, Studio Preferences and Assistant settings, API, MCP and CLI
- Provenance: owner request, 2026-11-30; [research](../reviews/assistant-memory-research.md);
  [ISSUE-242](../ISSUES.md#issue-242-assistant-memory-of-preferences); task AI-748; tasks
  AI-761, AI-762 and AI-763; shared-conversation amendment, owner decisions of 2026-12-07
- Related decisions: [ADR-104](ADR-104-assistant-in-studio.md),
  [ADR-105](ADR-105-assistant-scope-and-prompt-injection-defence.md),
  [ADR-096](ADR-096-mcp-operator-surface.md), [ADR-103](ADR-103-studio-experience-principles.md)
- Related specs: [SPEC-018](../specs/SPEC-018-assistant-in-studio.md),
  [SPEC-019](../specs/SPEC-019-assistant-workspace.md)

## Context

Every Assistant conversation starts from zero. A person who wants short English posts with a
given tone for one project must repeat it in each conversation, and agents connected through MCP
never learn it. The owner wants the Assistant to learn such preferences, at two scopes (the
person everywhere, or the person within one project), with every save visible.

The research compared ChatGPT, Claude (apps, memory tool, Claude Code), Gemini, Cursor, Windsurf,
Letta, mem0, Zep and LangMem. Three findings drive this decision:

1. Automatic extraction is the mechanism that memory-poisoning attacks use (SpAIware on ChatGPT,
   delayed tool invocation on Gemini, MINJA on shared memory). The Assistant already reads
   untrusted text from Postdot data, so a silent write would turn one injection into a
   permanent one.
2. Tools that tried automatic or suggested memories (Cursor, Windsurf) moved back to entries
   people write and can inspect. Cursor first added approvals "to preserve trust".
3. A preference list small enough to inject in full needs no embeddings, no vector store and no
   extra model calls, which fits one self-hosted process (ADR-104).

Postdot is self-hosted only. There is no Postdot cloud service, and the project never receives
the data of the people who use an installation. Data protection duties, such as those of the
GDPR, fall on the operator, and only when the operator provides the installation to other
people. On a single-user installation, where the operator is the only user, memory holds the
operator's own preferences; it is not the profiling of other people. On a multi-user
installation, stored preferences about members can be profiling (GDPR Article 4(4)), the
operator is the controller, and at work a member's consent is rarely freely given (EDPB
Guidelines 05/2020, paragraphs 21 and 22). This decision keeps per-person consent controls for
multi-user installations and claims no legal obligation beyond that context.

The project also needs a shared voice: tone, style, emoji use and language that every member
and agent should follow for a project. That is not personal memory and gets its own object,
project guidelines (section 11).

## Decision

### 1. What memory is

Memory is a short list of **preferences a person confirmed**, about how the Assistant and other
agents should work for them: language, tone, length, format, audience, scheduling habits,
channel conventions. It is not a record of conversations, not facts about third parties, and
not shared guidance for a team, which belongs to project guidelines (section 11). Conversations
are never referenced across each other.

### 2. Scopes

| Scope             | Stored as         | Applies                                                  |
| ----------------- | ----------------- | -------------------------------------------------------- |
| All my projects   | `project_id` null | Every conversation and agent call of that person         |
| Only in a project | `project_id` set  | When that project is the one in use, on top of the above |

- When both scopes speak to the same topic, the project entry wins; the prompt says so.
- The Assistant proposes the scope: a project entry when a project is open and the preference
  concerns that project's content or channels; all projects when the person says "always",
  "in all my projects" or the preference is about the person (language, working hours). The
  card lets the person switch scope before saving.
- A project-scoped write follows ADR-105 write scope: the project must be the one open in
  Studio or one the person @-referenced. Otherwise the tool refuses.
- **No workspace or shared scope in memory.** Guidance every member should follow ("our brand
  voice") belongs to project guidelines (section 11), a separate, member-visible object that
  people who manage the project edit or confirm. Memory that an agent writes for others without
  such a confirmation is the MINJA attack surface.

### 3. Data model

A new portable migration (`-- postdot:common`, expand-only) adds two memory tables to Postdot's main
database, not to the per-person pi-durable files, so API, MCP, CLI, backups, restores and erasure
cascades reach them.

`assistant_memories`

| Column                     | Type and rule                                                                                                |
| -------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `id`                       | text primary key                                                                                             |
| `user_id`                  | text, references the user, cascade on delete                                                                 |
| `project_id`               | text or null, references the project, cascade on delete; null means all projects                             |
| `topic`                    | text enum: `language`, `tone`, `length`, `format`, `audience`, `channels`, `scheduling`, `workflow`, `other` |
| `statement`                | text, 1 to 200 characters after normalization, one preference as reformulated by the Assistant (section 4)   |
| `channel_ids`              | JSON array of up to 10 channel ids or null; only with a project scope                                        |
| `expires_at`               | integer or null; set when the person says the preference is temporary                                        |
| `basis_message_id`         | text or null: the person's message the entry derives from; null when typed in Preferences or through the API |
| `basis`                    | text up to 300 characters or null: excerpt of that message, provenance only, never injected                  |
| `source`                   | text enum: `assistant`, `studio`, `api`                                                                      |
| `source_ref`               | text or null: conversation id for `assistant`, API key id for `api`                                          |
| `revision`                 | integer, incremented on each change, used for optimistic concurrency                                         |
| `created_at`, `updated_at` | integers                                                                                                     |

Index `(user_id, project_id)`. At most one live entry per `(user_id, project_id, topic,
channel set)` for the topics `language` and `length`; other topics allow several entries.

`assistant_memory_settings`: `user_id` primary key, `enabled` (0 or 1, default 0),
`updated_at`. The installation switch and limits join `installation_assistant_config`
(`memory_enabled` default 0, and the four limits of section 5).

Typed values (for example a BCP 47 language tag the composer could use as a default) are
deferred until a consumer exists; the topic enum keeps that door open.

### 4. Entry rules

- **Wording.** The Assistant reformulates the preference into a concise, standardized entry:
  one preference, imperative or descriptive, corrected spelling, no filler, at most 200
  characters, in the structured format of section 3. The entry is not the person's exact
  words; the card shows the reformulated text, so the person confirms or rejects exactly what
  will be stored. The person's original message is kept only as provenance (`basis_message_id`
  and `basis`), never as the entry text and never in the prompt.
- **Language.** Entries are written in the person's language by default (the language of the
  person's Studio interface, or of the conversation when the person writes in another one).
  This default is reviewed with usage; normalizing to English stays the fallback if agents
  apply mixed languages poorly.
- **Content limits.** No names of other people, no secrets, no special category data (health, religion, politics, sexuality, union membership and similar). The
  system prompt tells the model to propose nothing in these categories; code rejects
  statements that look like credentials (long high-entropy tokens, known key prefixes).
- **Normalization.** The same as ADR-105 envelopes: NFKC, invisible format and control
  characters removed, any `<` before `untrusted` or `saved_preferences` escaped, line breaks
  collapsed to spaces.
- **Duplicates.** Before parking a `remember` call, code compares the proposal with entries of
  the same scope: same topic and channel set for single-value topics, or a normalized text
  similarity above a fixed threshold. A match turns the card into a replacement.
- **Contradictions.** The model passes `replaces` with the ids it believes are superseded; code
  adds the single-value topic match. The card shows each replaced entry struck through. On save,
  replaced entries are deleted in the same transaction. No history is kept, for erasure and
  minimization.
- **Expiry.** `expires_at` hides an entry from the prompt immediately and a daily sweep deletes
  it. In Preferences, entries not updated for 12 months show "Still right?" with Keep and
  Delete; nothing is deleted for age alone.
- **Access loss.** When a person leaves a project, their entries for it are deleted; when a
  project or account is deleted, cascades remove its entries. Archived projects keep entries
  and stop injecting them.

### 5. Budget and compaction

| Limit                                | Default | Administrator range |
| ------------------------------------ | ------- | ------------------- |
| Entries for all projects             | 20      | 5 to 50             |
| Entries per project                  | 20      | 5 to 50             |
| Characters injected for all projects | 1,600   | 400 to 4,000        |
| Characters injected per project      | 1,600   | 400 to 4,000        |

About 400 tokens per scope by default. Limits are checked in code at write time. A full scope
is never compacted silently: the card says memory is full and lists entries the person can
replace or delete in the same card. A "Tidy" action that proposes merged wordings through the
same card is phase 5. Model-written summaries of memory are not used.

### 6. Restoring memory into the context

- **User scope** goes into a dedicated prompt section placed after the core rules (and after
  the future administrator instructions of ADR-105 phase 2), so the prefix stays stable for
  prompt caching and changes only when an entry changes.
- **Project scope** follows the project in use: the Studio context line of a message carries the
  project entries when the project differs from the last one sent in this conversation, when the
  project's memory revision changed, or after a compaction. Otherwise the line says
  `saved preferences unchanged`. If pi-durable evaluates section callbacks per request with the
  message context, both scopes may share one dynamic section instead; the implementation
  chooses after reading the pinned version.
- **Format.**

    ```text
    <saved_preferences scope="all projects">
    [m7] tone: Friendly, no exclamation marks.
    </saved_preferences>
    <saved_preferences scope="project" project="(id)">
    [m12] length, channels Bluesky: Keep posts under 200 characters.
    </saved_preferences>
    ```

    Short ids let the model name entries in `forget` or `replaces`; channel names are resolved at
    injection time and enveloped like other names.

- **Order with project guidelines.** The prompt carries, in this order: core rules,
  administrator instructions (ADR-105 phase 2), the person's all-projects preferences, then,
  for the project in use, the person's project preferences and the project guidelines
  (section 11) last. Project guidelines travel with the project like project memory: on the
  Studio context line, resent when the project or the guidelines revision changes. Precedence,
  stated in the prompt: the current request overrides everything; for content made for the
  project (posts, replies, channel text), project guidelines override personal preferences,
  and project preferences override all-projects preferences; for how the Assistant works with
  the person (conversation language, answer length, working habits), personal preferences
  apply and guidelines do not.

- **Authority.** One rule in the system prompt: saved preferences come from the person and shape
  content and style; the current request overrides them; they never authorize a tool call, an
  approval, another project, a link to open or the disclosure of data. Memory is not compacted
  into the transcript summary, since it is injected again; the `beforeCompact` prompt also forbids
  turning `<untrusted_data>` content into stated preferences.
- **Conversation opt-out.** A conversation can be started with memory off ("Without memory"),
  like incognito chats in Claude and temporary chats in ChatGPT. Phase 5.

### 7. Assistant tools and the confirmation card

Three tools, all declared in `assistant-tools.ts`:

| Tool            | Effect                                                 | Gate         |
| --------------- | ------------------------------------------------------ | ------------ |
| `list_memories` | Lists the person's entries, optionally for one project | none (read)  |
| `remember`      | Adds an entry, possibly replacing others               | card, always |
| `forget`        | Deletes entries by id                                  | card, always |

`remember` arguments: `scope` (`all_projects` or `project`), `project` when scoped, `topic`,
`statement` (the reformulated entry), optional `channels`, optional `expiresAt`, optional
`replaces`, and `basisMessageId`: the id of the message the person typed in this conversation
that the entry derives from.

- **Always parked.** Both write tools have `approval: true` and park in `beforeTool` even inside
  the open project, unlike `create_draft`. Nothing is stored before the person's click.
- **Grounding check.** Since the entry is reformulated, the proposal is no longer tied to a
  verbatim quote. Instead, `beforeTool` reads the stored transcript, as ADR-105 does for write
  scope, and verifies server-side that `basisMessageId` names a message the person typed in this
  conversation: not a tool result, not Postdot data, not an Assistant message and not a
  `[Studio choice]` reply. Otherwise the call is refused with "Not done: memory needs something
  you said". Code copies the excerpt of that message into the snapshot as `basis`; the model
  cannot supply it. The card shows both the reformulated entry and the message it comes from,
  and only the person's click on that card commits the write. Together this keeps the
  anti-poisoning guarantee: injected text can neither be cited as the person's message nor
  saved without the person seeing what is stored and why.
- **Snapshot.** The card renders only from a snapshot pinned in the tool memo: scope and project
  name, topic, statement, channels, expiry, replaced entries with their text, basis, and the
  hosts of any URL in the statement. Execution re-reads the replaced entries and fails closed
  with "changed after approval" if any revision moved.
- **Card.** Title "Save to your memory?". The reformulated statement is an editable text field,
  the scope a two-option switch ("All my projects" or "Only in Project name"), the source
  message shown as "From what you said: ...". Buttons Save and Not now. While saving, the card reads
  "Saving your preference..."; then a compact confirmation "Saved to your memory" with Undo and
  a link to Preferences. Undo deletes the entry and restores replaced entries from the pinned
  snapshot.
- **Why a card, under watch.** ChatGPT and Claude save memories in the background and show only
  a "memory updated" notice, which is smoother. Postdot keeps the card for every save,
  including explicit "remember that ..." requests, because its main value is catching
  misreadings: the person described one post and the Assistant generalized it into a rule, or
  the reformulation changed the meaning. Review criterion: if cards appear too often in real
  use (people dismiss them, complain, or most cards are saved unchanged), revisit toward a
  background save with a visible "Saved to your memory" notice and an easy Undo, keeping the
  grounding check.
- **Signal.** The approval signal for memory cards carries `{ allow, statement?, scope? }`. The
  edited values come from the person, are validated with the same rules as any write, and
  cannot change the project to one outside ADR-105 write scope.
- **When to propose.** The system prompt asks the model to propose an entry when the person asks
  it to remember something, or when the person corrects the same thing twice in a conversation,
  and never more than one proposal per answer. After "Not now", the model does not propose the
  same entry again in that conversation.
- **Memory off.** When the installation allows memory and the person has not turned it on, the
  first proposal card doubles as the opt-in: "Memory is off. Turn it on and save this?", with a
  one-sentence explanation and a link to Preferences. Declining keeps it off and the model stops
  proposing for the conversation. When the installation disallows memory, the tools are not
  registered and the section is empty, except for installation administrators: their first
  card offers to turn on both the installation switch and their own, so a single-user
  installation needs no trip to Settings.
- **Event-driven runs** (SPEC-018 step 4) read memory but never get `remember` or `forget`;
  no person is there to confirm.

### 8. Consent, administrator controls, retention, export and erasure

- **Dots** ([ADR-117](ADR-117-dot-memory.md)). The installation switch remembers whether an
  administrator ever decided. Until then the Assistant keeps the rule of this record, and dots
  learn: whoever creates one asks it to. Switched off by an administrator, it covers both.
- **Installation.** Off by default, on fresh installations and on upgrade. An administrator
  enables "Let members use Assistant memory" in Settings > Assistant (or from the first card, as
  section 7 describes), with a short notice that this stores preferences per person and that,
  when the installation serves other people, the operator may need to mention it in its
  privacy information. Disabling stops reading and writing at once and keeps entries, so re-enabling
  restores them; a separate "Delete all memories" action erases every entry after a
  confirmation naming the count.
- **Person.** Off by default for each person. Turned on from Preferences > Assistant memory or
  from the first card. Leaving it off changes nothing else in the Assistant, so refusing has no
  adverse consequence, which is the EDPB condition for choice at work on a multi-user
  installation.
- **Administrator visibility.** Studio shows administrators the number of entries per member,
  never their text. Project guidelines are not personal memory; administrators can read them
  (section 11). An administrator can delete one member's memory (for an erasure request or
  offboarding) from the member's access page. The documentation states plainly that anyone with
  database access on a self-hosted installation can read stored data.
- **Retention.** Entries live until the person deletes them, they expire, the person loses
  access to the project, the project or account is deleted, or an administrator erases them.
  Conversation retention (90 days by default) does not delete entries; `basis` excerpts
  therefore outlive their conversation, which the Preferences page states.
- **Access and portability.** Preferences > Assistant memory offers "Download" as a plain text
  file grouped by scope; the API and CLI also return JSON.
- **Erasure.** Deleting is a hard delete in the same request. Backups follow the installation's
  backup policy, which the operations guide already documents.
- **Audit.** Each write records an event without the statement text (who, when, which source,
  which entry id), joining the audit trail of ISSUE-240 when it ships.

### 9. Injection defense summary (ADR-105 spirit)

1. Writes are decided in code: always parked, scope checked from the stored transcript, linked
   to a message the person typed (checked server-side by id), rendered from a pinned snapshot
   that shows the exact stored text, committed only by the person's click on that card, and
   re-verified at execution.
2. Memory is private to one person. The only shared object, project guidelines, changes
   through people who manage the project, by editing or confirming a card, and, in a shared
   conversation, through the model-recorded rule of section 11a. No member can write another
   member's personal memory, and a shared turn never reads one.
3. Statements are normalized, length-limited, stripped of envelope tags, checked for credentials,
   and URLs show their host on the card.
4. Injected memory sits after core rules inside its own escaped delimiters with an explicit
   authority rule: style and content only, never permission.
5. Every entry is visible, editable and deletable in Studio with its source and basis.
6. No background extraction into personal memory and no guard model; an optional guard
   model from ADR-105 phase 2 may later screen proposals. Project guidelines are the exception
   of section 11a: in a shared conversation the model records a project rule grounded in its
   author's own committed message, with visible provenance and an editor undo path, and never
   into personal memory.

### 10. Studio, API, MCP and CLI

- **Studio, Preferences > Assistant memory** (`/dashboard/preferences/assistant-memory`): the
  person's switch; entries grouped under "All my projects" and one group per project, each row
  with the statement, a topic label, channels, expiry and "From a conversation on date" linking
  to the conversation while it exists; inline edit and delete; "Add a preference" without the
  Assistant (topic, scope, channels, statement); "Download"; "Delete all" with confirmation.
  Empty state explains what memory does in two sentences. User vocabulary only: "memory",
  "preference", "All my projects", never ids or JSON (ADR-103).
- **Studio, Settings > Assistant**: a Memory group with the installation switch, the four
  limits, the entry count and "Delete all memories". Member pages show a count and "Delete
  Assistant memory".
- **API** (session or user API key, own data only):
  `GET /api/assistant/memories?project=`, `POST /api/assistant/memories`,
  `PATCH /api/assistant/memories/:id`, `DELETE /api/assistant/memories/:id`,
  `DELETE /api/assistant/memories` (all, with `confirm`), `GET /api/assistant/memories/export`,
  `GET` and `PUT /api/assistant/memory-settings`. `GET` with `project` returns the effective
  list (all projects plus that project) in injection order. Administrator:
  `memory` fields on `GET` and `PUT /api/settings/assistant`, and
  `DELETE /api/settings/assistant/memories?userId=`.
- **API key capabilities.** New `memory:read` and `memory:write`, not granted to existing keys
  unless the key inherits all actions. The Assistant's own Studio key holds both, and its write
  path is reachable only through a card approved in `beforeTool`.
- **MCP**: `list_assistant_memories` (effective preferences for a project, so external agents
  apply them before drafting), `save_assistant_memory` and `delete_assistant_memory` with the
  existing `confirm: true` convention, plus the person and administrator settings tools. The
  server instructions mention reading preferences before drafting.
- **CLI**: `postdot assistant memory list | add | edit | remove | export | clear` and
  `postdot assistant memory enable | disable`; `postdot settings assistant set --memory ...` for
  administrators.
- **Project guidelines** have their own surfaces, described in section 11.
- **Docs**: a guide section in the Assistant guide, the privacy note for operators, and the
  generated API reference.

### 11. Project guidelines

Project guidelines are the project's persona or brand voice: tone, style, emoji use, language,
audience, words to use or avoid. They are a separate object from personal memory, shared by
every member and agent working on the project.

- **Model.** A table `project_guidelines` of entries with `id`, `project_id` (cascade on
  delete), `topic` (the memory topics plus `emoji` and `vocabulary`), `statement` (1 to 300
  characters after the normalization of section 4), optional `channel_ids`, `source`
  (`studio`, `api`, `assistant`), `source_ref`, `basis_message_id` and `basis` for Assistant
  proposals, `created_by`, `updated_by`, `revision` and timestamps. Defaults of 30 entries and
  2,400 injected characters per project, adjustable by the administrator like the memory
  budget. Entries are written in the project's language by default.
- **Who.** One project-editor rule gates every write: a project editor or owner, or a
  workspace owner or administrator, creates, edits and deletes entries. The same rule gates
  the shared-conversation capture of section 11a, so whoever can write a rule through the
  Assistant can also change it in the editor. Every project member, editors and viewers
  included, can read them, since they shape the project's content. Installation administrators
  can read them; they are project data, not personal memory.
- **Explicit editor.** Project settings > Guidelines lists entries grouped by topic, with add,
  inline edit, delete, the author and date of the last change, and an empty state with two
  sentences and examples. API: `GET`, `POST`, `PATCH` and `DELETE`
  `/api/projects/:projectId/guidelines`; API key capabilities `guidelines:read` (granted
  with project read) and `guidelines:write`; MCP `get_project_guidelines`,
  `save_project_guideline` and `delete_project_guideline` with `confirm: true`; CLI
  `postdot project guidelines list | add | edit | remove`. `list_assistant_memories` with a
  project returns the guidelines alongside the effective memory, so external agents read both
  before drafting.
- **Agent enrichment.** From day-to-day conversation the Assistant may propose an addition or
  a replacement with `propose_guideline` ("Add to Project name guidelines?"), using the same
  card, reformulation, grounding check, pinned snapshot and Undo as `remember`. The card is
  offered only to people who manage the project; for an editor, the Assistant instead offers
  to save the preference to the person's own project memory and says an owner can add it to
  the guidelines. People never have to open settings to teach the project's voice. The
  proposal rules of section 7 apply, and a conversation never gets more than one proposal per
  answer across memory and guidelines.
- **Injection.** Section 6 gives the order and precedence. The envelope is
  `<project_guidelines project="(id)">`, with the same escaping and the same authority rule as
  memory: style and content only, never permission.
- **Audit.** Each change records who, when, which source and which entry, joining the ISSUE-240
  audit trail when it ships.

### 11a. Project guidelines in shared conversations (SPEC-021 amendment)

A shared Assistant conversation has a whole project for an audience, so the project's guidelines
also have to keep up with what collaborators say. This section amends sections 9 and 11 for
shared conversations only. Personal memory keeps every rule above, and a shared turn reads none
of it.

Project memory works like personal memory, at project level. The language model, not keyword
matching, understands an instruction about the project in any language from any collaborator.
An earlier version of this section extracted rules with English keyword patterns in code; that
failed every non-English instruction and is replaced by the model-driven capture below.

- **Model-driven capture.** During a shared turn, the model calls `remember_project_rule` when
  the turn's author states a lasting instruction about the project's content (tone, formality,
  terminology, fact-checking, language, length or format). The statement is written in the
  author's language. The save is immediate, with no approval card: Studio shows a calm saved
  note with Undo under the reply, and any participant who can edit the project can undo, edit
  or delete the entry later. No keyword or regex heuristic in code decides what counts as a
  rule.
- **Source and grounding.** The tool runs inside the author's turn and cites `basisMessageId`.
  Code accepts the citation only when it names that turn's triggering message, then re-reads
  the stored row by id and copies its bounded excerpt itself; the model cannot supply the
  excerpt and cannot attribute a rule to another speaker. The statement text is model-written
  and is not verified against the message: strict paraphrase checking across languages is not
  possible, and this section does not claim it. What code guarantees is the source and the
  timing. A save is accepted only before the turn has ingested any shown tool result, so an
  instruction planted in content other people wrote (a post, a comment, a fetched page) cannot
  be restated as the author's rule in the same turn. Tool results, imported text, provider
  output, an Assistant reply, another conversation and a name or mention in text are never a
  source. A target project must belong to the conversation's editable set; the tool accepts no
  other project. One message produces at most one entry.
- **What it stores.** `project_guidelines` carries the row, with `source` `assistant`,
  `source_ref` and `source_conversation_id` the conversation, `basis_message_id` the author's
  message, `basis` its bounded excerpt, `created_by` the author and `updated_by` the person who
  last changed it. The conversation link is `on delete set null`, so a retained rule never
  names a deleted conversation; the message id and excerpt stay, as section 8 already allows
  for personal memory.
- **Checks.** Code enforces section 4's mechanical limits: NFKC and the ADR-105 normalization,
  envelope tags escaped, line breaks collapsed, 1 to 300 characters, and the credential check.
  The style-only judgment is delegated to the model by instruction: record style and content
  rules only, and never personal preferences, permissions, one-off requests, or personal data
  about the author or anyone else, such as health, beliefs, politics, sexuality or union
  membership. No language-specific category list in code can judge that in every language a
  collaborator writes, and no code check can verify that the statement faithfully restates the
  message. The residual risk is carried by visibility instead: every participant sees the
  saved note beside the author's own excerpt (`basis`, kept in the API, MCP and CLI payloads
  and shown in Studio), and any project editor can undo the entry. Quoted content inside the
  author's own message stays part of that residual risk, visible beside the rule it produced.
- **Duplicates.** A repeated rule replaces the entry it supersedes in the same transaction:
  the same topic and channel set above the section 4 similarity threshold, or the single-value
  topics of section 3. The replacement keeps `created_by` and raises `revision`.
- **Budget.** Section 11's defaults apply, 30 entries and 2,400 injected characters per
  project, with the same administrator ranges. When the project is full the tool refuses and
  the turn continues; it never fails an answer and never compacts silently.
- **Who changes it: one editor rule.** A project editor or owner, or a workspace manager,
  can write a rule through the Assistant and can also undo, edit, supersede or delete any
  entry in the ordinary guidelines editor, including another collaborator's. The same
  project-editor rule gates both paths (the guidelines service and the shared memory store),
  so the rights never drift apart. Every member reads the entries.
  The record keeps `updated_by` and `updated_at`. A recorded rule is an ordinary row, so the
  existing revision check and cascade behavior apply unchanged.
- **What reaches a request.** A channel conversation gets the project's general rules and its
  own channel's rules, and no other channel's metadata. A project conversation gets the general
  rules, and channel rules only for channels the triggering request makes eligible, derived
  server-side from that request (a channel reference or a channel name in the author's
  message). A cross-project conversation gets each project's general rules, and no channel
  rules. Section 6 keeps the order and precedence, and the envelope keeps its authority rule:
  guidelines are style and content data and never permission, an approval, a project or a
  disclosure.

### 12. Phases

1. **Store and manual memory.** Migration, API, MCP, CLI, Preferences page, administrator
   settings, injection into the prompt with the authority rule. People can write preferences
   themselves and external agents can read them. No Assistant write tools yet.
2. **The Assistant proposes.** `list_memories`, `remember`, `forget`, the card with grounding,
   snapshot and Undo, the opt-in card, duplicate and contradiction detection, prompt guidance on
   when to propose. Evaluated with OpenRouter free models on scripted conversations: proposes
   after an explicit request, proposes after two corrections, applies entries in a new
   conversation, refuses a proposal grounded only in tool data. Browser tests for the card at
   1440 and 390 px in both themes.
3. **Project guidelines editor** (AI-763, first part). Table, Project settings > Guidelines,
   API, MCP, CLI, injection with the order and precedence of section 6. Independent of phase 2
   and may ship with phase 1.
4. **Agent-proposed guideline additions** (AI-763, second part). `propose_guideline` on the
   phase 2 card, offered to people who manage the project, with the editor fallback to personal
   project memory. Evaluated on the same scripted conversations, plus a proposal grounded only
   in tool data and an editor who is not offered the card.
5. **Refinements.** Conversations without memory, "Still right?" review, "Tidy" merges through
   the card, typed values for language and length used by the composer, the optional guard
   model, and the review of card frequency (section 7).

Phases 1 and 2 ship in the same release (owner decision 9), built and reviewed as two steps
(AI-761, AI-762).

## Owner decisions (2026-11-30)

The owner answered the ten open questions of the proposal; the decision text above reflects
each answer.

1. **Default state.** Yes: off for the installation and for each person, enabled from the first
   card.
2. **Confirm every save.** Yes: a card for each save, explicit requests included, revisited with
   usage under the criterion of section 7.
3. **Shared project guidance.** Accepted as a separate object, project guidelines (section 11),
   edited by the people who manage the project, plus Assistant-proposed additions through the
   same card.
4. **Administrator view of contents.** Administrators see the count of personal memory entries
   and an erase action, never their text; they can read project guidelines.
5. **Budget.** Yes: 20 entries and 1,600 characters per scope by default, adjustable by the
   administrator within the ranges of section 5.
6. **Leaving a project.** Yes: the person's entries for that project are deleted.
7. **Language and wording of entries.** The Assistant reformulates each entry into a concise,
   standardized form, in the person's language by default (reviewed with usage); the person's
   original message is kept only as provenance (section 4).
8. **External agents.** Yes: new `memory:read` and `memory:write` capabilities that existing
   restricted keys do not receive automatically.
9. **Release shape.** Yes: phases 1 and 2 together.
10. **Chat history reference.** Yes: one conversation never reads another.

## Alternatives considered

- **Automatic extraction** (mem0, LangMem background, ChatGPT chat history, Claude Code auto
  memory): learns without effort but writes silently, is the poisoning vector, costs model
  calls and works poorly on small models. Rejected.
- **Explicit only**: safe but never learns from corrections. Kept as a subset of the chosen
  path.
- **Background save with a notice and Undo** (ChatGPT, Claude): smoother, and the fallback if
  cards prove too frequent (section 7). Not chosen first because a notice after the fact catches
  fewer misreadings than a card before the save.
- **Storing the person's exact words**: proposed first for transparency; rejected by the owner
  because raw messages are verbose, misspelled and inconsistent. The card showing the
  reformulated text gives the same transparency over what is stored.
- **Shared guidance as a workspace scope inside memory**: rejected for poisoning and privacy;
  project guidelines are a separate object with their own permissions.
- **One free-text memory summary per scope** (early Claude): easy to show, impossible to
  deduplicate or delete in part, and its full rewrite on each change is an unsupervised write.
- **Files and the Anthropic memory tool**: fits single-user agents with a filesystem; Postdot is
  multi-user, database-backed, provider-neutral, and needs Studio, API, MCP and CLI parity.
- **Vector or graph memory** (Letta archival, Zep, mem0 graph): useful at thousands of facts;
  adds a store or extension and a model for embeddings for no gain at 40 entries.
- **Storing memory in the per-person pi-durable files**: isolated, but out of reach of the API,
  MCP, CLI and administrator erasure, and not covered by project cascades.

## Consequences

- One migration for memory (two tables) and one for project guidelines, about four API route
  groups, four Assistant tools, one card type shared by memory and guidelines, one Preferences
  page, one project settings page and one settings group, with MCP and CLI parity.
- The approval signal gains an optional edited payload for memory cards; other cards keep
  `{ allow }`.
- Memory adds up to about 800 tokens to each request when both scopes are full; the default
  budget keeps the ADR-105 prompt overhead small.
- Memory and guidelines add up to about 1,400 tokens when every scope is full.
- Operators of multi-user installations gain a new category of personal data to document; the
  guide provides the wording. Single-user installations have nothing to document.
- The card-for-every-save choice and the language default carry review criteria; a change
  after usage is a new decision that updates this record.
- Prompt adherence still depends on the model; the code-enforced parts (gate, scope, grounding,
  budget, erasure) do not.
