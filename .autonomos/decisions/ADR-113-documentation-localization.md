# ADR-113: Documentation localization keeps English canonical

- Status: accepted (owner, 2026-12-13)
- Scope: `apps/docs`, its Fumadocs source configuration, routes, search index,
  LLM exports and localized content files
- Provenance: French translation pass for the core documentation guides,
  followed by adversarial review of the fallback, search and SEO behavior
- Related decisions: [ADR-112](ADR-112-mobile-companion-architecture.md),
  [ADR-086](ADR-086-agpl-only-distribution.md)
- Related specs: [SPEC-005](../specs/SPEC-005-continuous-product-scope.md)

## Context

The documentation site is a static TanStack Start export built on Fumadocs. It
serves English at `/docs/...` and carries machine-readable contracts that
depend on the page set: `/llms.txt` and `/llms-full.txt`, per-page Markdown
under `/llms.mdx/docs/...`, Open Graph images, a sitemap and a static search
index at `/api/search`. Any localization must keep those contracts intact for
English while adding French readers a first-class path.

Studio already ships French (`fr`) and other locales, so documentation French
follows the Studio catalogs: same vocabulary for Post, Publication, Channel,
Content rules, Draft, Scheduled and Published, and the same UI labels where a
guide names a control.

Only a small core is translated first: the getting-started guides, the Studio
guides, the self-hosting entry points, installation, upgrade and the MCP
client guide. The generated OpenAPI reference and the remaining guides stay
English for now. A design that needs a file per page per language before
anything ships would block the core guides on hundreds of generated pages.

## Decision

1. **Fumadocs i18n with `hideLocale: 'default-locale'`.** The source loader in
   `apps/docs/src/lib/source.ts` runs with `languages: ['en', 'fr']`,
   `defaultLanguage: 'en'`, `hideLocale: 'default-locale'` and
   `fallbackLanguage: 'en'`. English keeps its historical URLs (`/docs/...`,
   no prefix). French lives under `/fr/docs/...`. The language switcher is the
   native Fumadocs one, fed by `defineI18nUI` with a French UI catalog.

2. **Dot-parser files.** A French page is `page.fr.mdx` beside `page.mdx`, and
   a French sidebar title is `meta.fr.json` beside `meta.json`. Internal links
   in French files point at `/fr/docs/...`; code blocks, CLI flags, environment
   variables and brand names stay byte-identical to the English source.

3. **Fallback pages are English pages at French URLs, and they say so.**
   `fallbackLanguage: 'en'` fills the French tree with English content where
   no French file exists, so navigation never breaks. Because that content is
   English, a fallback page must not claim to be the French original:
   - its canonical link points at the English URL (`/docs/<slug>`),
   - it carries `robots: noindex, follow`,
   - the article announces `lang="en"` to assistive technology,
   - `og:locale` is `en_US`.
   Only a real French file gets a French canonical, `og:locale` `fr_FR` and a
   French Open Graph image.

4. **Hreflang only for real pairs.** A page with a French file emits
   `hreflang="en"`, `hreflang="fr"` and `hreflang="x-default"` (the English
   URL) on both variants. Fallback pages emit no hreflang: there is no French
   document to point at, and the canonical already names the English original.

5. **Search indexes translations only, per locale.** `/api/search` exports one
   index per locale through Fumadocs `localeMap` (`en` → english tokenizer,
   `fr` → french tokenizer). The French bucket contains only pages with a
   French file. Indexing every fallback page again would double the export
   with duplicate English text and return English results for French queries.
   French pages without a translation are still reachable from navigation;
   they are simply not indexed as French.

6. **English machine-readable exports stay English.** `/llms.txt`,
   `/llms-full.txt`, the `/llms.mdx/docs/...` Markdown tree, the English Open
   Graph set and the link/LLM/OG build gates keep their existing coverage and
   assertions. French Markdown exists only for translated pages, under
   `/llms.mdx/fr/docs/...`. The sitemap lists English pages plus the real
   French translations, never the fallbacks.

7. **Locale files are catalogs for the spell checker.** `*.fr.mdx`,
   `meta.fr.json` and the French UI string catalog sit beside the existing
   Studio message catalogs in `cspell.json` ignore paths. The English
   spellcheck gate stays green without pretending to spell French.

## Alternatives considered

| Option | What it would cost | Outcome |
| --- | --- | --- |
| `hideLocale: 'always'` (no prefix ever, cookie or header negotiation) | English-looking URLs would depend on request state the static export cannot reproduce per page; canonicals and static rendering would fight the negotiation | Rejected |
| `hideLocale: 'never'` (English moves to `/en/docs/...`) | Every existing English URL changes; bookmarks, external links and the LLM contracts break for no reader benefit | Rejected |
| No fallback language (`fallbackLanguage: null`) | The French sidebar would shrink to translated pages only, and links from translated pages to untranslated ones would break or need per-link rewriting | Rejected |
| Translate everything before shipping French | The generated API reference alone is hundreds of pages; the core guides would wait on generated content that changes with every release | Rejected |
| One multilingual search index | French text tokenized with English stemming, and fallback pages indexed twice under both locales | Rejected in favor of per-locale indexes filtered to translations |

## Consequences

French readers get the core guides in French at stable `/fr/docs/...` URLs,
with a working language switcher, French search over the translated set and
French UI strings. English readers, existing links and the static export
contracts see no change. The cost is a second full prerender of the docs tree
(fallback pages render English text under French URLs), plus the discipline
that a fallback page is a convenience for navigation, never a French document:
its canonical, robots meta and `lang` all point back to English.

Adding a locale later means adding `*.<locale>.mdx` files and a UI catalog;
adding a translated page means adding one file and removing nothing. Removing
`fr` from `languages` would delete the French tree without touching English.

Revisit when the translation covers most of the authored guides (the fallback
rules then protect a shrinking tail), when generated API pages get localized
summaries, or when a locale needs right-to-left layout.
