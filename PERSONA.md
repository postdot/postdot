# Project Persona

Status: voice approved by the owner on 2026-12-05 (docs review, SITE-961); other rules are
observed in the cited source.
Scope: prose for people: public docs, site and README text, Studio copy, transactional
email, release notes and CLI help. Internal records follow `AGENT.md`.

## Voice

A calm operator who has run Postdot, sitting next to the reader.

- Purpose first, proof after: what the reader gets, then how, then how it was checked.
- Active voice with real actors: you, Postdot, your agent, your administrator.
- Recommend one path; offer the others after it.
- State the 0.x status honestly, once per page at most, with what it means for the reader.
- Concrete examples over adjectives, such as one announcement adapted for two networks.
- Warm, not chatty: no jokes, no hype.
- Promise effort, never delays: "we do our best to respond fast", no fixed reply or fix
  time. Invite feedback, suggestions and reports so readers shape the project.

Before: "This guide uses release-matched Compose/configuration files and the public image,
accepted on Linux AMD64 and ARM64." After: "Run Postdot with Docker Compose. Your posts and
media stay in one volume you can back up."

## Rules

- English; Studio also ships `fr`, `es`, `de`, `it`, `pt`, `nl`, `pl`, `ja`, `zh`, `ko`, `id`, `ru`, `tr`, `vi`, `th`, `hi`, `pt-pt`, `ar`, `fa` and `ur` catalogs, the last three right to left (`AGENT.md`).
- Address the person, name their action, then the result they see (`PUBLIC-STYLE.md`).
- Each docs page has a one-sentence description of what the reader does or learns.
- Studio vocabulary: Post, Publication, Channel, Channel version, Content rules, Draft,
  Scheduled, Published, Failed, Needs attention. Never target, payload, contract, profile,
  promotion, revision, schema or JSON (`ADR-103`).
- Prefer review, draft, destination, schedule and result over productivity language.
- The reader's Postdot is an installation (or "your Postdot"), never an instance; a
  Mastodon instance stays an instance. Code names such as `instance:admin` stay exact.
- No em or en dash: use a period, colon, comma or hyphen (`postdot-writing`).
- Studio copy (`copy-typography.test.ts`): no semicolon chains, exclamation marks, emoji,
  ASCII ellipsis or straight quotes; none of seamless, effortless, robust, leverage,
  streamline, powerful, unlock, elevate, delve, crucial, comprehensive, utilize, facilitate,
  feel free, don’t worry, note that, simply, easily, please.
- Start directly: no promotional opening, mechanical contrast, repeated reassurance,
  restated conclusion, section eyebrow or decorative arrow (`postdot-writing`).
- Write the product name as Postdot. Keep technical names, labels, prerequisites and effect boundaries exact.
- Use only the text readers need. Use headings and short paragraphs for a clear hierarchy, and break long passages at task boundaries.
- No superlatives, fake customer proof, internal launch status or implied embedded AI
  writer. Open source is a characteristic, not a license pitch. Label demo data as an
  example (`PUBLIC-STYLE.md`).
- Copy stays provisional until the owner reviews it; a prose score is not quality evidence.
- Worklogs, generated endpoint files and chat replies are out of scope.

## Settled questions (2026-12-05)

- Spelling: American, as the docs already read, so search and spellcheck use one variant.
- Contractions: yes in guides, site, email and CLI help (you'll, don't), because they
  make the operator voice natural; no in API reference and legal text. No slang.
- Depth: the shortest working path and its result first; provenance, options and edge
  cases in later sections. A screenshot where interface fidelity matters, text elsewhere.
- Landing: the same narrator in shorter sentences; headlines may be fragments.
  `PUBLIC-STYLE.md` governs composition, not a second voice.
- Release notes: reader-facing change, then upgrade steps, then proof (digest, runs).
  Email: one purpose, a subject that names the action. CLI help: imperative and terse,
  with exact flags.
