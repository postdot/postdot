<!-- cspell:ignore alternativeto Qwant -->

# Docs first-visit review (SITE-961, 2026-12-05)

Scope: the public site in `apps/docs` (landing, docs, API reference, search, footer) as a
first-time visitor arriving from an article or an alternatives listing. Method: production
build of `main` at `c5fa05e9` (alpha.16 pins) served with `bun run preview`, rendered with
Playwright at 1440 and 390 px in light and dark, plus `curl` against postdot.app for redirects
and the sitemap. Screenshots were kept in the session scratchpad; the PR description carries
the ones for the implemented changes. Performance was not measured with Lighthouse; that gap
is listed below rather than guessed.

Traffic for the last 30 days (Umami, November 5 to December 5): 277 visitors, 307 visits,
440 pageviews, 1.43 views per visit, 86.3% bounce (76.9% the month before), 23 s average visit
(45 s before). Top pages: `/` 72, `/docs/installation` 15, `/docs/providers/provider-capabilities`
14, `/alternatives` 9, `/docs` 7, `/docs/providers/instagram` 7, `/features` 6,
`/alternatives/postiz` 5. Referrers: github.com 23, google.com 18, youtube.com 3, then
DuckDuckGo, t.co, alternativeto.net and Qwant. Visitors decide on the home page and the
installation page, and most leave after one page. The ranking below follows that: what makes a
visitor take a second step (see it, try it, install it) from `/`, `/docs/installation`, the
provider pages and the comparison pages comes first.

The landing page itself is strong: the hero says what Postdot is in one line, real Studio
captures follow, and installation is one click away. The weaknesses start on the click after it.

## Findings ranked by impact on retention

### 1. The installation page puts provenance before the first command

The opening paragraph is release engineering: "release-matched Compose/configuration files",
"accepted on Linux AMD64 and ARM64", "Upgrade from 0.1.0-alpha.14 and restoration of its
pre-update backup have been validated on both platforms". The reader then generates three
secrets and pastes them by hand into `.env`. Time to a running Studio is longer than it looks
and the page never says how long it takes.

Fix: open with what the reader gets and needs, then a copy-paste block that fills the secrets
for them (for example a `sed` line per key, or a small `init` helper in the image later).
Move digest, source revision and acceptance into a "Verify this release" section at the end.
Measure the real time on a clean machine and state it. Effort: M for the page, M to L for a
helper command.

### 2. The consent panel hides the first mobile screen

At 390 px the privacy panel covers the lower half of the viewport on every first visit,
including the hero and the installation page. Its buttons are uppercase (DESIGN.md prohibits
the uppercase treatment), **Accept all** is the heaviest control, and **Customize** is a
bordered box. Anonymous audience counts need no consent, so the panel only gates replay and
heatmaps, yet it is the first thing a mobile visitor reads.

Fix: a compact bottom bar (one sentence, **Allow** and **Decline** with equal weight,
**Choose** as a text link), sentence case, at most a quarter of the viewport; consider showing
it after the first scroll or the second page view. Effort: S to M (`cookie-consent.tsx/.css`).

### 3. "Explore the docs" leads to a page that assumes Postdot is installed

`/docs` opens **Guides**, whose first sentence is "If your installation is not ready, start
with self-hosting." Getting started contains only **Your first publication**. Installation
lives under the **Self-hosting** tab, third level down. The page has no picture of the product
and no sentence that says what Postdot is. A visitor who skipped the landing page (most search
and listing traffic) cannot tell what they are looking at or how to try it.

Fix: turn `/docs` into an overview: two sentences on what Postdot is, one Studio capture,
then three paths as cards: **Install with Docker** (quickstart), **Connect your agent** (MCP),
**Already running? Publish your first post**. Add Installation (or a short Quickstart that
links to it) to the Getting started group so the sidebar answers "how do I start" too.
Effort: M (one authored page, navigation metadata, one capture reused from `public/product`).

### 4. Provider capabilities answers "is my network supported?" like an audit

It is the second most visited docs page (14 views, plus 7 on the Instagram guide). Its summary
reads "Compare implemented content and engagement surfaces without assuming universal provider
parity", the first paragraph ends with "it is not proof of live acceptance for every format,
account entitlement or permission grant", and the matrix is a wide text table that needs
horizontal scrolling at 390 px. A visitor checking whether Postdot covers their networks gets
no quick yes or no.

Fix: open with an at-a-glance list of networks (connected, manual, planned) with Solar marks
and one line each, then the detailed table; move the limits into one plain sentence ("Each
platform decides what its API allows; the guide for each network lists the account it needs").
Effort: M.

### 5. Comparison pages earn trust but offer no next step until the end

`/alternatives` and `/alternatives/postiz` are where alternative-software listings land. The
content is honest and useful ("Choose Postiz for" a wider network catalog and a managed Cloud),
which builds trust. But after the fit section there is no capture of Studio and no "try it"
block until the last section; the only other action is **Install** in the header.

Fix: after "Which tool fits", add one Studio capture and a two-line block: "Try Postdot on your
machine in a few minutes" with **Install** and **See the provider list**. Reuse it on every
comparison page from the shared data. Effort: S.

### 6. Version facts are stale on several pages

- Installation says the upgrade from alpha.14 was validated; the alpha.16 release record
  says acceptance ran from alpha.15.
- CLI reference says the latest package is `@postdot/cli@0.1.0-alpha.11`; npm `latest` is
  `0.1.0-alpha.12`.
- The landing FAQ narrates history: "From alpha.10, an administrator can enable Assistant
  ... from several providers since alpha.12."

A wrong version number is the fastest way to make a visitor doubt everything else.

Fix: keep current release facts (server, CLI, n8n package, digest, upgrade source) in one
module and render them in MDX through a small component; add the check to the release skill.
Remove version history from marketing copy. Effort: M.

### 7. Trust signals exist but are hidden

- The releases page has no dates. The cadence is a real asset (alpha.7 to alpha.16 between
  November 11 and December 5) and is invisible.
- The releases page opens with "Separate Studio assets", an archival note about alpha.8,
  before the latest release.
- No page explains what alpha means here: what is stable, whether data survives upgrades,
  how breaking changes are announced, how to report a security issue.
- Docs pages have no footer, so license, security policy and community links are absent from
  the pages that get the most traffic. Before this PR the docs had no GitHub link at all.

Fix: date each release and open the page with a short "Latest release" summary; move the
Studio archive note under the alpha.8 entry. Add a "Project status" page (alpha meaning,
upgrade promise backed by the acceptance runs, backup advice, security contact, license).
Add a slim docs footer with license, security, releases, GitHub and the configured social
profiles. Effort: S (dates, order), M (status page, footer).

### 8. 233 internal links go through a temporary redirect

The host drops trailing slashes (`html_handling: drop-trailing-slash`) and answers with
**307**. Content, header, footer and README link to `/docs/installation/` style URLs, so each
first load costs a redirect hop, and the canonical page is reached through a temporary
redirect, which weakens search signals. Measured: `https://postdot.app/docs/installation/`
returns 307 to `/docs/installation`.

Fix: rewrite the links without the trailing slash and make `check:links` reject a local
`/docs/.../` href; optionally make the Cloudflare rule permanent. Effort: S.

### 9. The narrator sounds like a release auditor

Many pages read as evidence logs: "where persistent credential storage has not been
qualified", "Live runtime testing covered node version 0.1.0-alpha.4 on n8n 2.45.6",
"The released-container acceptance harness checks CLI alpha.11 against server alpha.15".
Precise, honest, and tiring for a newcomer. See the voice proposal below. Effort: M for a
sweep of the ten most visited pages.

### 10. No visible way to get help or follow the project (GitHub is the top referrer)

The first external issue arrived, yet the docs have no "Get help" entry (Discussions,
issues, security), no follow links and no star prompt. This PR adds the star button and the
social links; a short "Get help" page and the footer from finding 7 complete it. GitHub
sends the most visitors (23): the README should link the overview page and Installation
first. Effort: S.

### Lower impact

- Brand drifts between the site and the docs. The site uses the lowercase split-weight `postdot`
  wordmark; the docs header shows a bold "Postdot" title. Docs chrome draws border lines under
  the header and the tab row, and the landing network strip uses vertical separators: both are
  structural borders the owner does not want. Fix: reuse `PublicWordmark` in the docs header (or
  decide the mark once), replace those lines with a surface change. Effort: S.
- Guides turn into reference dumps. The MCP guide's assistant and memory sections are paragraphs
  of inline tool names (more than twenty `code` spans in a few lines). Fix: a compact table
  grouped by job (connections, settings, dictation, memories) or a generated MCP tool reference
  linked from the guide. Effort: M.
- SEO basics are in place: unique titles and descriptions, canonical URLs, per-page OG
  images, `robots.txt` and a 380-entry sitemap. Titles are short and generic ("Installation |
  Postdot", "Guides | Postdot"); task titles such as "Install Postdot with Docker Compose"
  would match searches better. Effort: S.
- Performance: static prerender, preloaded font, about 100 KB landing HTML. No Lighthouse or
  Web Vitals run exists for the public site; add one to CI before claiming anything. Effort: S.
- Search works and ranks Installation first for "install docker"; results show long raw
  paragraphs. Acceptable for now.
- The calendar capture shows March 2035. Fictional data is fine; a near date reads as real
  use. Effort: S with the next capture refresh.

## Voice proposal

### Diagnosis

Postdot's narrator is precise, careful and honest, which is the hard part. The problem is
register: it writes for an auditor. Provenance comes before purpose, the passive voice hides
who acts ("have been validated", "has not been qualified"), and words like "accepted",
"ordinary" and "respectively" come from release records, not from someone helping. It is not
too casual: there are no jokes or hype. The owner-calibrated pages (Your first publication,
Posts and destinations) already sound right: concrete example first, the reader as actor.

### What good docs voices do

- Stripe: "Create an account and learn how to build on Stripe." Card lines are verb-first
  outcomes: "Get your API keys and learn about authentication." Every line says what you get.
- Tailwind CSS: "Start by creating a new Vite project if you don't have one set up already."
  and "(your framework might handle this for you)". It anticipates the reader's situation in
  passing, without a warning box.
- Astro: "The create astro CLI command is the fastest way to start a new Astro project from
  scratch." then "Prefer to try Astro in your browser?" One confident recommendation, the
  alternative offered as a question.
- Linear: "This guide helps you move quickly from new workspace to getting work done." The
  page states its promise in one sentence.
- Supabase: "Self-hosting is a good fit if you need full control over your data, have
  compliance requirements..." It helps the reader decide whether the path fits them.

### The voice Postdot should have

A calm operator who has run Postdot for a while and is sitting next to you.

1. Purpose first, proof after. Say what the reader gets, then how, then how we checked it.
2. Active voice with real actors: you, Postdot, your agent, your administrator.
3. Recommend one path; offer the others after it.
4. Honest about alpha in plain words, once per page at most, with what it means for the reader.
5. Concrete examples over abstractions (the collection announcement, not "content").
6. Warm, not chatty: no jokes, no exclamation marks, no "simply", no "powerful" or
   "seamless", no em dashes.
7. Keep precision: exact field names, permissions and effects stay, because who acts and
   what gets published must never be blurred.

### Do and don't, rewritten from real pages

Installation, opening:

- Don't: "This guide uses release-matched Compose/configuration files and the public
  `ghcr.io/postdot/postdot:0.1.0-alpha.16` image, accepted on Linux AMD64 and ARM64. Upgrade
  from `0.1.0-alpha.14` and restoration of its pre-update backup have been validated on both
  platforms."
- Do: "Run Postdot on your own machine or server with Docker. Everything runs in one
  container, and your posts and media live in one folder you can back up. You need Docker
  with Compose, curl and OpenSSL." (Release provenance moves to "Verify this release".)

Installation, secrets:

- Don't: "Paste the three generated values into the empty `BETTER_AUTH_SECRET`,
  `POSTDOT_MEDIA_PUBLIC_URL_SECRET` and `POSTDOT_PUBLISHER_ENCRYPTION_KEY` entries,
  respectively. ... replacing it is not an ordinary configuration update."
- Do: "Paste one value into each empty entry. Keep a copy of `.env` somewhere safe: if you
  lose `POSTDOT_PUBLISHER_ENCRYPTION_KEY`, Postdot can no longer read your saved channel
  connections." (Check the exact consequence before publishing.)

CLI reference:

- Don't: "Use `POSTDOT_API_KEY` for unattended use or on Windows, where persistent credential
  storage has not been qualified."
- Do: "In scripts, CI or on Windows, set `POSTDOT_API_KEY` instead. Saved logins are not
  tested on Windows yet."

n8n:

- Don't: "It builds against `n8n-workflow` 2.49.6. Live runtime testing covered node version
  `0.1.0-alpha.4` on n8n 2.45.6."
- Do: "Tested on n8n 2.45. If it misbehaves on your version, open an issue with the version
  number."

Landing FAQ, "Can I use Postdot without an agent?":

- Don't: "From alpha.10, an administrator can enable Assistant in Studio with hosted or local
  models, from several providers since alpha.12."
- Do: "Yes. Studio covers writing, review and scheduling on its own. If you want help with
  drafts, an administrator can turn on Assistant with a hosted or local model, or you can
  connect your own agent."

Releases, opening:

- Don't: open with "The updated manual publication workflow attaches a versioned Studio
  archive to new releases..."
- Do: "Postdot ships a new alpha about once a week. Each release lists what changed, how to
  upgrade and the exact image to pin. Back up before you upgrade."

This proposal is input for the project's PERSONA.md; it is not adopted until the owner
reviews it.

## What ships in this PR

- A GitHub star button with the count read at build time (no request from readers'
  browsers, no token in the output, no count when GitHub is unreachable). Docs header from
  1024 px, docs navigation drawer below; site header on desktop, site menu on mobile.
- X (`https://x.com/postdotapp`), YouTube (`https://www.youtube.com/@postdotapp`) and LinkedIn
  as one entry each in `src/lib/project-links.ts`; an empty entry renders nothing, so the
  disabled LinkedIn placeholder in the footer is gone until a URL exists. The links appear
  in the site footer, as icons in the docs header and in the docs navigation drawer, in the
  README, in `twitter:site` and in JSON-LD `sameAs` (software and publisher organization).
- Known limit: the count is as fresh as the last docs deploy, which only runs when docs
  change on `main`. If a live count matters, a same-origin Worker route with a one-hour cache
  keeps readers' addresses away from GitHub.

## Proposed batches

Batch 1 shipped in SITE-962, plus a daily docs deploy that refreshes the star count.
Batch 2 shipped in SITE-963, with the 0.x stability promise and GitHub issue forms.

1. First 5 minutes (ship first): rewrite the top of Installation (purpose, needs, copy-paste
   quickstart, provenance at the end), compact consent bar, docs overview page with capture
   and three paths, Installation in Getting started, at-a-glance network list on Provider
   capabilities, "try it" block on comparison pages, trailing-slash links. One to two days.
2. Trust: dated releases with a latest summary, Project status page, docs footer, Get help
   page, release facts from one module. About one to two days.
3. Voice sweep: apply the voice to the rest of Installation, CLI reference, n8n, MCP,
   Releases, provider guides and the landing FAQ; restructure the MCP tool lists. About one
   day.
4. Polish: wordmark and borderless chrome in docs, task-oriented titles, Lighthouse in CI,
   capture refresh. About half a day.
