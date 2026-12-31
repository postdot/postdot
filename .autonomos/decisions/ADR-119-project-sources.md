# ADR-119: Project knowledge sources and optional read-only source shell

- Status: accepted
- Scope: `packages/core/src/project-sources.ts`, `packages/core/src/source-address.ts`, `packages/db/migrations/0118_project_sources.sql`, `packages/db/migrations/0119_source_screens.sql`, `packages/db/src/project-source-store.ts`, `apps/api/src/modules/sources/`, Assistant and bot tools
- Related decisions: [ADR-104](ADR-104-assistant-in-studio.md), [ADR-105](ADR-105-assistant-scope-and-prompt-injection-defence.md), [ADR-110](ADR-110-assistant-web-search.md), [ADR-118](ADR-118-dot-life.md)

## Context

People do not want to paste facts about a project fragment by fragment. A project already has a website, documentation, a public repository, or reference files. Giving Postdot those addresses once lets both the Assistant and every bot of the project look up factual answers themselves, while keeping the default self-hosted installation light.

## Decision

### 1. What is copied and why

A project may attach five source kinds: `site`, `page`, `repository` (public GitHub or GitLab), `file` (plain text, Markdown, CSV, or PDF from the media library), and `note` (text written by a person). Postdot keeps Markdown reading copies only, with each document's title, path, and canonical address, indexed in both SQLite FTS5 and PostgreSQL GIN so search works without embeddings or an external search server.

- Sites respect `robots.txt` (`Postdot-Sources` / `*`), discover pages via `llms.txt`, `sitemap.xml`, or bounded same-origin links, and convert HTML to Markdown via `htmlToMarkdown` without running a browser.
- Public repositories download `.tar.gz` archives through the same protected HTTP client (never `git`), stream them in memory, prioritize documentation and text files before code, and index recent releases and open issue titles.
- Refreshes run on the leader only with conditional requests (`If-None-Match` / `If-Modified-Since`), survive restarts, and remove pages that return `404`/`410`.
- A nullable `credential_id` column is reserved for future OAuth/MCP private connections; no credential flow is built yet.
- A file is sent with the request that adds it. Its text is kept and the file is not: the media library only takes pictures and videos.
- Removing a source, project, or account cascades and erases all reading copies. Project archive exports include the list of sources (`collections/sources.json`), never the reading copies.

### 2. Ceilings and partial reads

All per-source and per-project ceilings live in one place (`projectSourceLimits`): 25 sources and 1,000 documents (5,000,000 chars) per project; 200 documents (40,000 chars/doc, 1,500,000 chars) per source; 25 MiB compressed / 50 MiB uncompressed / 10,000 entries / 2 MiB per entry for repository archives; 10 MiB for media files; 100,000 chars for notes; 5 redirects, 15 s per request, 90 s per refresh.

Exceeding archive entry, size, document, or character limits stops reading and keeps what was already extracted (documentation first), marking the source `partly_read` with a plain reason. A site above the ceilings, or whose reading ran out of time, says so too, and keeps the pages it could not look at again. Only an unsafe archive path (`..`, leading `/`, backslash, NUL) or a corrupt archive refuses the whole source.

### 3. What sources may not do

- **Outbound policy**: every remote request and every redirect hop goes through `@postdot/custom-http` with `privateDestinations: []`, HTTPS-only on port 443, no URL credentials, and refuses the installation's own origins.
- **Untrusted content and `readsOutside`**: every tool result (`search_sources`, `read_source`, `explore_sources`) is wrapped in `<untrusted_data>` and listed in `readsOutside()`. In bots, reading a project source keeps the caution of `web_fetch`, with the one exception of section 5: it is never an instruction, and never proof of what the person said.
- **Project isolation**: bots can only access sources of projects open to that bot (`companion.openProjects()`), never other projects owned by the same person. Tools and prompt text are only offered when at least one open project has a source.

### 4. Optional read-only shell (`explore_sources`)

Behind the off-by-default Labs switch `assistant-source-shell`, `explore_sources` runs `just-bash` (3.6.5, Apache-2.0) in a separate short-lived Bun worker process (`/app/source-shell/worker.js` in the container image, never bundled into the main API binary) with a read-only virtual filesystem of `/sources`.

- **What protects it**: separate OS process killed after each call; stripped environment (no server secrets or database URLs); empty temporary working directory; no inherited file descriptors beyond stdin/stdout/stderr; lower CPU scheduling priority (`nice +10`); no network, Python, or JavaScript in `just-bash`; 10 s wall-clock kill timer; Linux `/proc/<pid>/status` RSS watchdog (256 MiB); 12,000-character output cap.
- **What does not protect it**: the worker runs under the same OS user (`bun`) as the API server inside the container. If `just-bash` or the Bun runtime itself had a sandbox-escape vulnerability, the worker process could read container disk files accessible to `bun` (such as the SQLite database file). For that reason the feature stays off by default behind an explicit administrator Labs toggle.

### 5. "It is ours"

With leave to act alone, a bot can publish and reply after reading outside
([ADR-123](ADR-123-bot-approvals.md)). For actions where outside reading still matters, a
person can say that the project writes everything in a source. Reading it then counts as
reading the project's own words in that project.

- **It gives nothing else.** The bot needs its leave as before, and the text stays data. It does not concern the Assistant, nor another project of the bot.
- **It is off until somebody says it**, source by source: an editor of the project, signed in, or an API key with `automation:write`. The key of the Assistant and of the bots does not have that right, and the route refuses it by name too. A bot can say why it asks; the person answers on the card.
- **The issues of a repository are never covered**: anybody may write one. They are apart from the rest of the repository, and a search leaves them out unless the question is about them.
- **The state counts when the bot acts, not when it read.** A turn keeps references to what it read (source, page, place, and whether it was an issue), never the words. Taken back, the caution is there at once, for what was read before too.
- **What was read stays what it was.** Each reference keeps the place it came from: the address, and where it really led. It counts as theirs only while the source is still that place. What was read before a change of address, or before a site moved, keeps the caution, even once somebody says that the new place is theirs. A reference without a place does too.
- **An article of a followed site is a read of a source** when the feed and the link of the article are both on the host of a site source of that project, over HTTPS. A feed kept elsewhere, or a link that leads elsewhere, is not. When several things wake a bot at once, each counts for itself.
- **Anything else from outside keeps the caution**: a page, a lent tab, a comment, any other article, another source, and what the optional shell read. So does a conversation from before these references, or a source that is gone.
- **It goes away when the place changes**: another address, a site that answers from another host, or a repository that moved to another owner or name.

### 6. What the screens rely on

- **One rule reads an address** (`readSourceAddress`): a repository, a site, or one page of it. Studio, the phone, the API, MCP and the CLI use it.
- **A problem has a code** (`problem`), and a screen says it in the language of the person. `failureReason` stays for the API.
- **Removing takes one gesture.** The source is unreadable at once, can be taken back for fifteen seconds, then is erased by the server that leads, whichever it is by then.
- **The pages under an answer** are looked up when they are shown, with the access of the person at that moment. A source that was removed, or a page that changed, leaves no copy behind. What was opened counts, and what the answer names. The sentence shown is the one that shares the rarest words of the page with the answer; none is shown when nothing does.
- **A site or a page takes its own name** until somebody chooses one. That name is somebody else's text: the prompt does not repeat it.
