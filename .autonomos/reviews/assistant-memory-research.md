<!-- cspell:ignore Graphiti LangMem Letta MemGPT Rehberger SpAIware MINJA AgentPoison Windsurf Codeium Zep Chhikara Rasmussen embracethered EDPB pgvector exfiltrated NeurIPS Computerworld Maginative Bluehost archcore -->

# Long-term memory for the Assistant: research

Date: 2026-11-30. Task: AI-748. Scope: how the Studio Assistant could learn a person's
preferences and apply them in later conversations and in other agents, at two scopes (the
person across all projects, and the person within one project). Outcome:
[ADR-106](../decisions/ADR-106-assistant-memory.md) (proposed). Builds on
[ADR-104](../decisions/ADR-104-assistant-in-studio.md),
[ADR-105](../decisions/ADR-105-assistant-scope-and-prompt-injection-defence.md),
[SPEC-018](../specs/SPEC-018-assistant-in-studio.md) and
[SPEC-019](../specs/SPEC-019-assistant-workspace.md).

Sources were read on 2026-11-30. Vendor products change their memory features often; where only
third-party write-ups were available, the text says so.

## 1. The owner's need, restated

- The Assistant learns preferences such as "for this project, keep posts short, in English, with
  this tone", and later conversations and other agents apply them.
- Two scopes: the person everywhere, or the (person, project) pair. The agent proposes the scope.
- Saving is always visible. Nothing is remembered silently.
- Constraints: consent (memory is profiling, and the person is often not the administrator),
  self-hosting, a structured format, a strict size budget, rules for wording, duplicates,
  contradictions and expiry, review and editing by the person, and a defined way to restore
  memory into the context.

## 2. What exists

### 2.1 ChatGPT

- Two mechanisms since April 2025: **saved memories** (discrete facts, either asked for or saved
  by the model) and **reference chat history** (insights derived from past conversations, not
  listed one by one). Each can be turned off separately.
- Since September 2024 a "Memory updated" notice appears in the conversation, with a link to
  manage memories. This notice is the main visibility mechanism for automatic saves.
- Controls: Settings > Personalization > Memory lists, deletes and clears memories; temporary
  chats neither use nor create memories; deleting a chat does not delete memories created from it.
- Capacity: saved memories used to stop at "memory full". Since 15 October 2025 ChatGPT ranks
  memories automatically, moves less relevant ones "to the background", lets people search, sort,
  re-prioritize and restore earlier versions.
- Organization controls: Enterprise owners can disable memory for the whole workspace; regulated
  workspaces have the newer memory off by default and can limit memory to one project.
- OpenAI says it steers the model away from proactively remembering sensitive information such
  as health details unless asked, and may keep logs of deleted memories for up to 30 days.

Lesson: two layers (explicit facts and implicit history) confuse people about what is
remembered; automatic saves rely on a notice after the fact, which is precisely what memory
poisoning exploits (section 3).

### 2.2 Claude (apps, memory tool, Claude Code)

- **Claude apps.** Memory launched for Team and Enterprise on 11 September 2025 and reached Pro
  and Max on 23 October 2025. It is optional and enabled in Settings. Each Claude project has its
  own memory, separate from other projects and from chats outside projects. Memory was first one
  editable summary ("view and edit memory"); people can also ask Claude in chat to change it.
  Incognito chats do not save to memory. Enterprise administrators can disable memory for the
  organization. Anthropic reported safety testing on wellbeing topics, over-accommodation and
  safeguard bypass before the wider rollout. Third-party sources report that the summary later
  became a list of separate topic entries, each readable, editable and deletable; this was not
  verified on an Anthropic page.
- **Memory tool (API).** A client-side tool (`memory_20250818`) with `view`, `create`,
  `str_replace`, `insert`, `delete` and `rename` on a virtual `/memories` directory that the
  application maps to its own storage. The API adds a system instruction telling the model to
  view memory before anything else. Anthropic's security guidance: strip sensitive data before
  writing, cap file sizes and the characters `view` returns, expire files not accessed for a long
  time, and reject path traversal. It pairs with context editing and compaction, so memory keeps
  what must survive summarization.
- **Claude Code.** Two layers. `CLAUDE.md` files are written by people: managed policy
  (organization), user (`~/.claude/CLAUDE.md`), project (checked in) and local
  (`CLAUDE.local.md`, git-ignored); all are concatenated, with the closest file read last; the
  guidance is under 200 lines per file. **Auto memory** is written by the agent into
  `~/.claude/projects/<project>/memory/`, as one Markdown file per memory with a `type`
  (`user`, `feedback`, `project`, `reference`) and a `MEMORY.md` index; only the first 200 lines
  or 25 KB of the index load at session start, topic files are read on demand. It skips what the
  code or `CLAUDE.md` already say. Auto memory is on by default locally and off by default in
  self-hosted environments; it can be disabled per project or by environment variable.

Lessons: per-project memory with an optional account layer is the shape the owner describes;
an index loaded at start plus details on demand keeps the budget bounded; Anthropic's own
guidance names the same rules the owner asks for (sensitivity, size caps, expiry).

### 2.3 Gemini

- Google has renamed the controls several times. Current labels group a Memory setting (learning
  from past chats, launched on 13 August 2025 as "personal context", on by default in the
  launch markets), **Instructions for Gemini** (formerly "Saved info", explicit facts the person
  writes or asks Gemini to save) and Connected Apps.
- Turning Memory off stops the use of past chats but does not delete them; deleting a detail
  means deleting the chats from Activity. Saved info is deleted separately. Gemini shows a notice
  when it updates memory. Most of these details come from third-party write-ups; no official
  Google help page was retrieved.

Lesson: Gemini kept the explicit list (Saved info) separate from implicit learning, and its
explicit list is the part people can actually audit.

### 2.4 Cursor and Windsurf

- **Cursor.** Memories shipped as a beta in 1.0 (June 2025): a sidecar model watched the chat and
  suggested memories, stored per project. Version 1.2 (July 2025) made it generally available and
  "introduced user approvals for background-generated memories to preserve trust". Staff on the
  Cursor forum stated in November 2025 that the feature "was intentionally removed starting from
  version 2.1.x", with an "Export memories" command to move entries into Rules; later staff
  replies contradicted each other, and no reason was published. Rules remain: Team Rules, Project
  Rules (`.cursor/rules/*.mdc`, `AGENTS.md`) and User Rules, applied in that order.
- **Windsurf (now Devin Desktop).** Cascade generated memories automatically, stored locally per
  workspace (`~/.codeium/windsurf/memories/`), never committed, free of credits, and could be
  asked to "create a memory of ...". Rules are global (one file, about 6,000 characters) or per
  workspace (about 12,000 characters per file), with activation modes `always_on`, `glob`,
  `model_decision` and `manual`. Third-party sources report the current docs describe memories as
  legacy and offer a migration of memories into skills; the current official page no longer
  documents memories.

Lesson: two well-funded tools that built automatic or semi-automatic memory have moved back to
person-written, inspectable rules. Confirmation was added by Cursor "to preserve trust" before
the feature was dropped.

### 2.5 Letta (MemGPT)

- Three tiers: **core memory** blocks always in context, **recall memory** (the searchable
  message history) and **archival memory** (an embedding-searchable store in PostgreSQL with
  pgvector).
- A block has a `label`, a `description` that tells the agent how to read and write it, a `value`
  and a character `limit`; blocks can be `read_only` and can be shared between agents. Blocks are
  prepended to the prompt in an XML-like `<memory_blocks>` element. The agent edits blocks with
  tools (`core_memory_append`, `core_memory_replace`, newer `memory_replace`); near the limit the
  system asks it to summarize or move content to archival memory.

Lesson: labelled, size-limited blocks with a purpose description are a good structured format;
read-only shared blocks are the right shape for organization guidance; self-editing by the agent
is exactly the write path that needs a gate.

### 2.6 mem0, Zep/Graphiti, LangMem

- **mem0** ([Chhikara et al., 2025](https://arxiv.org/abs/2504.19413)): an LLM extracts candidate
  facts from each exchange, retrieves similar stored memories, then chooses ADD, UPDATE, DELETE or
  NOOP per fact through function calls. A graph variant stores entity triples. DELETE is a hard
  delete, and the paper does not address poisoning or tenant isolation. A third-party source
  reports the open-source SDK moved to ADD-only extraction in 2026, with graph memory kept for
  the paid platform.
- **Zep / Graphiti** ([Rasmussen et al., 2025](https://arxiv.org/abs/2501.13956)): a temporal
  knowledge graph. Facts are edges with validity times; a contradicting fact invalidates the old
  edge instead of deleting it, so history and "what was true when" survive. Reported gains on the
  DMR and LongMemEval benchmarks.
- **LangMem** (LangChain): semantic (facts, profile or collection), episodic (successful
  interactions as examples) and procedural (rewritten system instructions) memory. Two write
  paths: in the **hot path**, the agent calls a manage-memory tool, transparent but slower; in the
  **background**, a memory manager extracts and consolidates after the conversation, debounced.

Lessons: the ADD/UPDATE/DELETE/NOOP decision is a useful vocabulary for deduplication and
contradiction, but it is an extra model call per exchange and an unsupervised write. Zep's
"invalidate, don't delete" is useful for audit but conflicts with erasure and minimization when
the data is personal. All three are services or libraries with their own stores (vector
databases, Neo4j, LangGraph stores), which ADR-104 and SPEC-018 rule out for one Postdot process.

### 2.7 The owner's Autonomos protocol

Repository-versioned memory with strict budgets (`AGENT.md` 8,000 bytes, task entry 300
characters), the narrowest home for each fact, consolidation before growth, and archiving
instead of deleting conclusions. The parts that transfer: a hard byte budget checked by code,
one fact per entry, the narrowest scope wins, and "consolidate, never silently drop". The part
that does not: version control as the review mechanism; Studio people need a settings page, not
a diff.

## 3. Memory poisoning and prompt injection

- **SpAIware** (Johann Rehberger, September 2024): indirect prompt injection from a web page or
  document planted instructions in ChatGPT's long-term memory, which then exfiltrated every later
  conversation from the macOS app. Memory turns a one-time injection into a persistent one.
  [Embrace The Red](https://embracethered.com/blog/posts/2024/chatgpt-macos-app-persistent-data-exfiltration/).
- **Gemini delayed tool invocation** (Rehberger, February 2025): Gemini refused to call the
  memory tool while processing untrusted data, but the injected document told it to save false
  memories when the person next typed an ordinary word such as "yes". Google rated the risk low
  because of the user interaction and the "memory updated" notice. The researcher's recommended
  fix: once untrusted data is in context, require confirmation for sensitive tool calls.
  [Embrace The Red](https://embracethered.com/blog/posts/2025/gemini-memory-persistence-prompt-injection/).
- **AgentPoison** (Chen et al., NeurIPS 2024): poisoning under 0.1 % of a memory or knowledge base
  with optimized triggers achieved over 80 % attack success with under 1 % benign degradation.
  It assumes direct write access to the store. [arXiv 2407.12784](https://arxiv.org/abs/2407.12784).
- **MINJA** (Dong et al., 2025): an attacker with only ordinary queries makes a shared-memory
  agent store malicious records that later users retrieve, with over 95 % injection success in the
  paper's setting. Follow-up work found lower success when the memory already holds many
  legitimate records. [arXiv 2503.03704](https://arxiv.org/abs/2503.03704).
- A 2026 systematic study reports that existing prompt-injection defenses cover memory poisoning
  only partially. [arXiv 2606.04329](https://arxiv.org/abs/2606.04329).
- **OWASP Top 10 for Agentic Applications 2026, ASI06 Memory and Context Poisoning**: persistent
  corruption of stored context that propagates across sessions. Recommended mitigations: validate
  memory writes, segment memory, track provenance of every write, prefer ephemeral context, make
  memory inspectable, expire suspicious entries.
  [OWASP](https://genai.owasp.org/resource/owasp-top-10-for-agentic-applications-for-2026/).

What this means for Postdot: the Assistant already reads untrusted text (other members' posts,
channel names, analytics, image text) inside `<untrusted_data>` envelopes (ADR-105). A memory
write tool would let a single injected instruction outlive the conversation and the 90-day
retention. The defenses that hold without a guard model are the ones ADR-105 already uses:
decide in code, pin what the person approves, show provenance, and keep each person's memory
private to that person so one member cannot poison another's Assistant.

## 4. GDPR and self-hosting

- **Profiling.** Article 4(4) defines profiling as automated processing of personal data to
  evaluate personal aspects, including preferences. Remembering "this person prefers short English
  posts" is profiling in that sense. It produces no decision with legal or similarly significant
  effects, so Article 22 does not apply, but transparency (Articles 13 and 14) and the right to
  object (Article 21) do. [GDPR text](https://eur-lex.europa.eu/eli/reg/2016/679/oj).
- **Who is the controller.** On a self-hosted installation, the organization running Postdot is
  the controller; Postdot's authors are not. Postdot must give the controller the switches and
  the controller documents its lawful basis. Model providers configured by the administrator
  receive memory content with every request, as they already receive conversations.
- **Consent at work.** EDPB Guidelines 05/2020 (paragraphs 21 and 22): employers can rarely rely on
  employees' consent because refusal may carry real or feared detriment; consent is valid only
  when refusing has no adverse consequence at all.
  [EDPB](https://www.edpb.europa.eu/system/files/documents/files/file1/edpb_guidelines_202005_consent_en.pdf).
  Product consequence: the administrator enables the capability (controller decision), each
  person turns it on for themselves, and the Assistant works fully without it, so refusing
  costs nothing.
- **Rights.** Access and portability (Articles 15 and 20): the person sees and downloads their
  memories. Rectification (Article 16): the person edits them. Erasure (Article 17): deleting an
  entry deletes it, not a soft flag kept indefinitely. Minimization and storage limitation
  (Article 5(1)(c) and (e)): only preferences useful for Postdot work, with a size cap and an
  expiry. Special categories (Article 9): health, religion, politics and similar data must never
  be proposed for saving. Data protection by design and by default (Article 25): off by default.
- **Self-hosting.** No vector database, no graph store, no extra memory service and no extra
  background model calls; the store lives in Postdot's own database (SQLite or PostgreSQL), is
  included in backups and restores, and is erased by the same cascades as accounts and projects.

## 5. Three save models compared

| Criterion                         | Explicit only ("remember that ...")           | Agent proposes, person confirms                          | Automatic extraction                                          |
| --------------------------------- | --------------------------------------------- | -------------------------------------------------------- | ------------------------------------------------------------- |
| Examples                          | Early ChatGPT, Gemini Saved info, `CLAUDE.md` | Cursor 1.2 approvals, LangMem hot path with a gate       | ChatGPT chat history, Claude Code auto memory, mem0, Windsurf |
| Learns without being told         | No                                            | Yes, when the Assistant notices a repeated correction    | Yes                                                           |
| Visibility of each save           | Full                                          | Full: nothing is stored before a click                   | After the fact (notice), or none                              |
| Poisoning resistance              | High, but the model can still claim a request | High: the person reads the exact entry and its source    | Low: SpAIware, Gemini delayed invocation, MINJA               |
| Consent and GDPR fit              | Good                                          | Good: each entry is a deliberate act by the person       | Weak: continuous profiling, hard to explain                   |
| Friction                          | People must know the phrasing                 | One click per entry; entries are rare                    | None                                                          |
| Quality with free or small models | Good                                          | Good: the person corrects the wording before saving      | Poor: extraction quality drops sharply on small models        |
| Cost                              | None                                          | None beyond the conversation                             | An extra model call per exchange or batch                     |
| Duplicates and contradictions     | Person's job                                  | Code detects candidates; the card shows what is replaced | Model decides (ADD/UPDATE/DELETE/NOOP), unsupervised          |
| Market direction                  | Kept everywhere as a baseline                 | Cursor added it, then removed memories altogether        | ChatGPT and Gemini keep it; Cursor and Windsurf retreated     |

Recommendation: **agent-proposed with confirmation, which includes explicit requests**. A
request such as "remember that" produces the same card, so there is one path, one UI and one
audit trail. Automatic extraction is rejected for Postdot: it conflicts with the owner's "never
hidden" rule, it is the exact mechanism memory-poisoning attacks use, and it costs model calls on
installations that often run free or small models.

## 6. Design conclusions carried into ADR-106

1. **Structured entries, not one summary.** One preference per entry with a topic, a scope, an
   optional channel filter and an optional expiry date, plus a short statement in the person's
   words. Letta's labelled blocks and Claude Code's typed files show the value of structure; one
   free summary (early Claude) cannot be deduplicated or partly deleted.
2. **Two personal scopes only.** Person (all projects) and person within a project, as in Claude
   projects and Claude Code's user and project layers. Shared project or workspace guidance is a
   different object, written by people with authority over the project (Cursor Team Rules, Letta
   read-only shared blocks); it should not be agent-written memory, because shared memory is the
   MINJA attack surface.
3. **Inject everything, retrieve nothing.** With a budget of a few hundred tokens per scope, all
   entries fit in the prompt; embeddings and retrieval add a store, a model and failure modes for
   no gain at this size.
4. **Hard budgets in code.** Entry and character caps per scope, as Autonomos and Anthropic's
   memory-tool guidance recommend. A full memory asks the person which entry to replace; no
   silent "move to background".
5. **Contradiction replaces, explicitly.** Same scope and topic, or overlapping text, produces a
   card that shows the entry being replaced. The replaced entry is deleted, not kept as history,
   for erasure and minimization.
6. **Writes gated in code, provenance kept.** The ADR-105 approval pattern (park in `beforeTool`,
   pin a snapshot, render the card from it) applies to every memory write; each entry records
   where it came from and the person's own words that justified it.
7. **Off by default at both levels**, with no penalty for leaving it off, and full parity across
   Studio, API, MCP and CLI so external agents can read the same preferences.

## Sources

- OpenAI, [Memory FAQ](https://help.openai.com/en/articles/8590148-memory-faq);
  [Memory and new controls for ChatGPT](https://openai.com/index/memory-and-new-controls-for-chatgpt/);
  [ChatGPT release notes](https://help.openai.com/en/articles/6825453-chatgpt-release-notes) (15 October 2025 entry).
- Anthropic, [Bringing memory to teams](https://claude.com/blog/memory);
  [Memory tool](https://platform.claude.com/docs/en/agents-and-tools/tool-use/memory-tool);
  [How Claude remembers your project](https://code.claude.com/docs/en/memory);
  [Computerworld, 12 September 2025](https://www.computerworld.com/article/4056366/anthropic-adds-memory-to-claude-for-team-and-enterprise-plan-users.html);
  [Maginative, 23 October 2025](https://www.maginative.com/article/anthropic-brings-project-based-memory-to-paid-claude-users/).
- Google Gemini (third-party): [past.dev on Gemini memory](https://past.dev/blog/gemini-memory);
  [Bluehost on Gemini memory](https://www.bluehost.com/blog/google-gemini-memory-feature/).
- Cursor: [forum, "Are my memories gone?"](https://forum.cursor.com/t/are-my-memories-gone/144057);
  [forum, "Can't clear memories"](https://forum.cursor.com/t/cant-clear-memories/148254);
  [archcore.ai summary](https://archcore.ai/blog/cursor-memories-removed/) (third-party).
- Windsurf / Devin Desktop: [Memories and Rules](https://docs.devin.ai/desktop/cascade/memories);
  [past.dev on Windsurf memory](https://past.dev/blog/deepseek-windsurf-memory) (third-party).
- Letta: [Memory blocks](https://docs.letta.com/guides/agents/memory-blocks);
  [MemGPT paper](https://arxiv.org/abs/2310.08560).
- mem0: [arXiv 2504.19413](https://arxiv.org/abs/2504.19413). Zep: [arXiv 2501.13956](https://arxiv.org/abs/2501.13956),
  [Graphiti](https://github.com/getzep/graphiti). LangMem:
  [conceptual guide](https://github.com/langchain-ai/langmem/blob/main/docs/docs/concepts/conceptual_guide.md).
- Security: [SpAIware](https://embracethered.com/blog/posts/2024/chatgpt-macos-app-persistent-data-exfiltration/);
  [Gemini memory and delayed tool invocation](https://embracethered.com/blog/posts/2025/gemini-memory-persistence-prompt-injection/);
  [AgentPoison](https://arxiv.org/abs/2407.12784); [MINJA](https://arxiv.org/abs/2503.03704);
  [memory poisoning study](https://arxiv.org/abs/2606.04329);
  [OWASP Agentic Top 10 2026](https://genai.owasp.org/resource/owasp-top-10-for-agentic-applications-for-2026/);
  [Spotlighting](https://arxiv.org/abs/2403.14720).
- Law: [GDPR](https://eur-lex.europa.eu/eli/reg/2016/679/oj);
  [EDPB Guidelines 05/2020 on consent](https://www.edpb.europa.eu/system/files/documents/files/file1/edpb_guidelines_202005_consent_en.pdf).
