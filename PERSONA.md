# Project Persona

Status: draft, seeded 2026-12-05 from existing repository files. Not yet a reviewed
voice contract; a documentation voice review refines it.
Scope: prose written for people, meaning public documentation under
`apps/docs/content/docs/`, public site and README text, Studio copy, transactional
email and release notes. Internal protocol records keep the rules in `AGENT.md`.
Provenance: every rule below is observed in the named source; none is a new
preference.

## Observed rules

- Reader-facing prose is English (`AGENT.md`). Studio copy also exists in `fr`,
  `es` and `de` through translation catalogs.
- Address the person, name their action, then the result they should see
  (`apps/docs/PUBLIC-STYLE.md`; `first-publication.mdx`, `concepts.mdx`).
- Give each page a one-sentence description of what the reader does or
  understands (`apps/docs/content/docs/**/*.mdx` frontmatter).
- Use concrete scenes and worked examples, such as one collection announcement
  adapted for Bluesky and LinkedIn, instead of adjectives (`concepts.mdx`).
- Keep Studio vocabulary: Post, Publication, Channel, Channel version, Content
  rules, Draft, Scheduled, Published, Failed, Needs attention. Never target,
  payload, contract, profile, promotion, revision or schema, and never JSON
  (`ADR-103`, `DESIGN.md`).
- Prefer review, draft, destination, schedule and result over vague productivity
  language (`apps/docs/PUBLIC-STYLE.md`).
- No em dash or en dash: use a period, colon, comma or hyphen
  (`.agents/skills/postdot-writing/SKILL.md`; enforced for Studio catalogs by
  `apps/web/src/lib/copy-typography.test.ts`).
- Studio copy also avoids semicolon chains, exclamation marks, emoji, ASCII
  ellipsis and straight quotes, and denies inflated terms (seamless, effortless,
  robust, leverage, streamline, powerful, unlock, elevate, delve, crucial,
  comprehensive, utilize, facilitate) and filler (feel free, don’t worry, note
  that, simply, easily, please) (`copy-typography.test.ts`).
- Start directly. No promotional opening, mechanical contrast, repeated
  reassurance, restated conclusion, section eyebrows or decorative arrows
  (`postdot-writing`).
- Keep technical names, field labels, prerequisites and effect boundaries exact
  where a general prose heuristic would shorten them (`postdot-writing`).
- Match length to the task instead of giving every page one outline
  (`postdot-writing`).
- No superlatives, fake customer proof, internal launch status, or claims that
  imply an embedded content-generating AI (`apps/docs/PUBLIC-STYLE.md`).
- Open source is a product characteristic, not a license sales pitch, and demo
  data is labelled as an example (`apps/docs/PUBLIC-STYLE.md`).
- Proposed copy stays provisional until the owner reviews it. A prose score is
  not evidence of quality (`postdot-writing`, `apps/docs/DOCUMENTATION.md`).
- Worklogs, generated endpoint files and ordinary chat replies are outside this
  contract (`postdot-writing`).

## Observed usage, not yet a rule

- The 48 public documentation pages use American forms (organization, initialize,
  license) and no contractions. `DESIGN.md` writes colour when naming the palette.

## Open questions

- Spelling variant: the pages read American, but no file states the choice and
  `cspell.json` sets only `en`.
- Degree of informality, and whether guides should accept contractions.
- How much explanation a first-time reader needs, and the balance of screenshots
  and text.
- Whether landing and marketing copy keeps its own voice: `PUBLIC-STYLE.md` is an
  owner-approved narrative candidate whose exact words stay candidates, and
  landing decisions remain open in `DESIGN.md`.
- Release notes, transactional email and CLI help have no accepted voice example.
