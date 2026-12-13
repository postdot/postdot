# Documentation structure

Status: Notebook layout accepted by the owner on 2026-10-15. Content organization
and editorial examples remain open to refinement.

## Navigation

Four root folders produce native Fumadocs layout tabs. Notebook with top navigation
keeps the areas visible; its compact sidebar holds each area's local hierarchy.
This uses the installed Base UI distribution, not a parallel custom navigation.

| Space         | Reader's job                    | Current groups                     |
| ------------- | ------------------------------- | ---------------------------------- |
| Guides        | Use the product                 | Getting started, Studio            |
| Self-hosting  | Install and operate an instance | Deployment, Operations             |
| Development   | Integrate or contribute         | Clients & integrations, Codebase   |
| API reference | Look up HTTP contracts          | Schema entry point, authentication |

Parenthesized content folders organize the tree without changing existing URLs.
For example `(guides)/(studio)/media.mdx` still serves `/docs/media/`. Each area is
marked `root: true`; `pagesIndex` identifies overviews whose filename is not index.
Do not create two index files that resolve to the same public URL.
Getting started links to Installation through a `[text](url)` entry in its `meta.json`;
the page itself stays in Self-hosting. `ThemedProductImage` (MDX) shows a `public/product`
capture in the reader's theme.

Future guides should be added where the reader would look for them, not as another
root item. Split providers into their own folder once individual setup guides are
written. Keep human workflows in Guides, client usage in Development and HTTP
method/schema lookup in API reference. A package inventory is not a promise of
public package distribution.

## Content boundaries

- Authored public guidance is canonical under `content/docs/`, including
  `(self-hosting)/(deployment)/installation.mdx`. Do not maintain a root duplicate
  or overwrite the installation page during generation.
- Operational guides describe supported behavior. Put proposed deployment targets
  and future clients in planning records, not empty public navigation entries.
- No empty Kubernetes, Helm, mobile or MCP guide is added just to fill a category.
- Avoid copying a workflow into multiple areas. Explain it once and link to it.

## Writing and presentation guidance

Use the project [Postdot writing skill](../../.agents/skills/postdot-writing/SKILL.md)
for authored documentation. It coordinates `documentation-writer` and `stop-slop`
and owns the evolving editorial preferences. Its small reference comparison records
observations and open questions; it does not turn AI drafts into accepted style.

Use [Postdot Fumadocs](../../.agents/skills/postdot-fumadocs/SKILL.md) for documentation
mechanics. This document remains the technical source of truth; skills point here
rather than copying the generation/navigation manual. Owner feedback should update
the narrowest relevant guidance, replacing outdated rules instead of accumulating
contradictory instructions.

### Steps in canonical Markdown

The native `remarkSteps` plugin converts numbered headings into visual steps.
The authored installation MDX uses this step presentation directly.
An unnumbered heading at the same level ends the sequence. Preserve existing
major heading anchors and compare command blocks when editing operational prose.
The processed Markdown export retains readable numbered headings.

### Per-agent setup tabs

The MCP and CLI pages name the same server values for each agent in native `Tabs` with
`className="agent-tabs"`, which only sets Postdot's three-pixel corner radius. Every
snippet and menu path comes from that client's current documentation, and the tab states
when a surface cannot use the route at all. Each tab ends with the short prompt a reader
pastes into that agent, pointing at the page's Markdown resource. Verify a client's
commands against its documentation before changing a tab; do not extend a tab from a
guess.

## Layout and theme evaluation

The installed version includes Docs, Notebook, Flux, Glass and Spacious layouts.
Notebook is the accepted layout because visible top-level spaces and a local
sidebar fit several documentation audiences. Default Docs is useful for a single
continuous manual; its dropdown makes the area change less prominent. Spacious
prioritizes breathing room; Flux removes more navigation chrome; Glass adds a
floating translucent treatment. Neither minimal navigation nor decorative glass
solves this project's immediate information-architecture problem.

Color themes and layout are separate choices. Keep the existing neutral preset
and Postdot's accepted font, surfaces and blue links; changing to an unrelated
stock palette would break continuity without improving navigation. Review actual
pages before changing a layout or palette again.

## Generated OpenAPI reference

The workspace uses the official `fumadocs-openapi` integration. Resolve current
versions from package.json and the installed packages before changing its API.
`bun run sync:content` and the build preserve these boundaries:

1. Keep authored installation MDX unchanged; it is not a generated projection.
2. Run `apps/api/src/openapi-export.ts` through Bun. It assembles `createApp` with
   an in-memory migrated database and a temporary local media adapter. It never
   imports `src/index.ts`, starts a listener, starts workers or reads instance
   credentials. Temporary files and the database are closed after extraction.
3. Validate unique operation IDs and tags, and export `.openapi/postdot.json`.
   No deployment URL is embedded. A route without a declared response receives
   an explicit unspecified-response description rather than an invented schema.
4. Split the schema into one-operation local fragments. Each retains its inherited
   security and only the relevant path; this prevents preloading the entire API
   into every page. Reference-only fragments use `https://postdot.example` as a
   replaceable sample origin. The downloadable schema has no deployment origin.
5. Generate MDX operation pages grouped by tag below `reference/(generated)`.
   The source loader adds the method badges from the `_openapi` frontmatter.
   That loader plugin lives in `src/lib/openapi-page-tree.ts`: the page tree is
   also built in the browser, and `fumadocs-openapi/server` re-exports the
   Node-only document loader, so importing it for `openapiPlugin()` pulls
   `node:path` into the client graph and breaks every `/docs` page in `vite dev`.
   Metadata is written once per folder: enabling Fumadocs `meta: true` with many
   schema inputs produces duplicate metadata paths and concurrent writes.
   Generation rejects duplicate page paths and verifies operation/page coverage.
6. Build the prerendered static site. Schema fragments are preloaded by a static
   server function: its result is written to `__tsr/staticServerFnCache/*.json`
   while pages are prerendered and the browser reads those files when it
   navigates, so the exported site never fetches a running API.

Generated files and the downloadable schema are ignored, reproducible artifacts.
Do not edit them. Change route definitions, annotations or generation logic.
`sync:openapi` can regenerate just the reference. Cleanup removes only the dedicated
generated directory, never authored introductions or the active instance's data.

The client page uses the official renderer with request playgrounds disabled.
Readers can inspect schemas and copy examples without entering credentials or
sending requests. No proxy or OAuth handler is installed on the static site.

The isolated export test checks repeatability, zero fetch calls, representative
route coverage and the difference between public, session-only and inherited
bearer/session security. It does not prove every API handler works, nor claim a
complete Better Auth or optional metrics reference. The API integration tests
remain responsible for request behavior. Future schema work should improve actual
route annotations and examples rather than hand-editing generated MDX.

## Versions and release dates

`releases.mdx` is the one place that names releases. Each section starts with a
`- Released:` date that `release:pins` fills in, and pins in other pages follow the newest
section. Client pages name the CLI and n8n versions their package manifests declare, which
`release:pins` rewrites as well. Site components read the latest version and date from it
at build time (`src/lib/latest-release.ts`). Other pages name a version only in upgrade
notes and client compatibility notes, never as feature history ("from alpha.10"): readers
run the current release, and the release notes keep the history.

## Static link gate

`bun run build` finishes with `check:links`. The checker parses exported HTML with
Bun's HTMLRewriter, resolves local links against their page, and verifies target
files, HTML fragment IDs and downloadable assets. It never calls a server or
checks third-party URLs. Encoded fragments and relative page links are supported.
A local link that ends with a slash fails: the host drops the slash with a temporary
redirect, so links name the final URL (`/docs/installation`, `/docs/mcp#connect`).
Run `bun run check:links` to inspect an existing export. The focused utility test
uses temporary files and exercises missing-page and missing-anchor failures.

This gate covers actual exported links, not product behavior or the truth of
provider instructions. A successful run is not a live-provider acceptance result.

## Sources checked

- https://www.fumadocs.dev/docs/headless/page-conventions
- https://www.fumadocs.dev/docs/ui/layouts
- https://www.fumadocs.dev/docs/ui/layouts/notebook
- https://www.fumadocs.dev/docs/integrations/openapi
- https://www.fumadocs.dev/docs/integrations/openapi/generate-files

Installed exports and type declarations decide API availability; online examples
can describe a different version.

## Markdown and LLM access

Every documentation page has a build-time Markdown resource at
`/llms.mdx/docs/<page-slugs>/content.md`; the Guides root uses
`/llms.mdx/docs/content.md`. The page exposes an alternate Markdown link and the
`DocsPageActions` group under its title: Copy Markdown, View Markdown, Open in Claude
and Open in ChatGPT. No private GitHub source link is offered. Copy and View read the
exported resource. The two chats receive its absolute URL in a short prompt, so the
group needs `POSTDOT_SITE_URL` at build time to name a real host. Both assistants
accept a prefilled prompt through `?q=`; Anthropic documents the parameter for the
desktop `claude://` scheme only, so the prompt stays short and carries the page URL,
never a key or a private detail. Opening an external chat is an explicit reader
action; its service must be able to reach the site URL, which is not possible for a
local preview from a remote service.

Code blocks keep the native Fumadocs copy button; do not add a second one.

`/llms.txt` follows the native page tree and links directly to these resources.
`/llms-full.txt` includes all documentation. Both are prerendered server routes with an explicit output path; there
is no server runtime, request negotiation, proxy or host-specific rewrite dependency.
The resources use the official processed-Markdown pipeline. Steps wrappers are
removed while keeping headings and content; other MDX components retain their
readable JSX and props, including callout titles.

Generated API pages contain renderer code rather than the operation's prose, so
their Markdown includes the corresponding isolated OpenAPI operation fragment.
This retains parameter, response and authentication contracts without exporting
an executable MDX wrapper. Do not replace it with a title-only API export.

`check:llms` runs after the build and checks page coverage, index membership,
readable lesson content and API JSON. Check actual exported output when changing
processing: a successful compiler run alone does not prove useful Markdown.

## Social preview images

`bun run generate:og` (satori and resvg, run by the build) writes `public/og/`. The homepage has `/og/home.png`. Each documentation page exports its own
`/og/docs/<page-slugs>/image.png`, including API operation pages. Open Graph and
Twitter metadata reference the same 1200 by 630 PNG with an alternate description.
The shared template uses Postdot's logo, Host Grotesk and a fixed blue material
field derived from the public site's flowing pigment. The homepage has a stronger
material field and bundled logos for five supported networks; documentation keeps
the quieter title-focused composition. No runtime screenshot,
remote font fetch or image-generation service is required.

`sync:content` generates `.og/material.png` deterministically. The image response
loads that asset and static Host Grotesk weights from the build-only Fontsource
package. The application's variable font remains unchanged; the OG renderer
requires these static font files. Generated material and exported images are
reproducible build output, not authored assets to edit manually.

Set `POSTDOT_SITE_URL` to the site's public origin when building for a real host.
Local builds default to `http://127.0.0.1:5174` when no public origin is set.
Generating images does not deploy the site or change its access/indexing settings.
The images are fetched by sharing clients when needed; they are not loaded into
every documentation page as displayed content.

`check:og` runs after the export. It verifies homepage/documentation coverage,
distinct image paths, PNG dimensions, alternate text and matching OG/Twitter
metadata. Review representative raster output after template changes, including
a long API title. These checks do not simulate third-party social cache behavior.

## Workspace documentation and OpenAPI summary

Documentation is organized with native Fumadocs root folders and grouped content
folders. Read `DOCUMENTATION.md` before adding navigation, changing layouts or
integrating OpenAPI. Parenthesized groups preserve existing public URLs; do not
create colliding slugs. Keep authored guidance separate from generated reference.

OpenAPI pages, operation fragments and the downloadable schema are generated by
`sync:content`; do not edit them. The exporter uses an in-memory isolated app,
never the production entry point or live instance. Keep the static reference's
request playground disabled unless its target and execution UX are explicitly
redesigned. See `DOCUMENTATION.md` for generation and validation boundaries.

## Blog, comparisons and feature pages

These public editorial surfaces share the site's header, footer and theme, with a
reading layout separate from the Notebook documentation. Author Markdown/MDX under
`content/blog/`, `content/alternatives/` or `content/features/`. Each collection uses flat,
descriptive filenames: `content/alternatives/postiz.mdx` serves `/alternatives/postiz`.

The collections use Fumadocs' async macro API in `src/lib/editorial.ts`; article
bodies load on demand. Frontmatter supplies `title` and `description`. Blog posts
also supply an ISO date and author. A comparison's optional date identifies its
source review. Keep dated investigations in the blog, and refer to those experiments
from maintained product comparisons. Do not add empty future pages to navigation.

`collectEditorialPages` supplies prerender and social-image coverage from the same
files. Each page has a canonical URL, a distinct social card and a processed Markdown
resource at `<page-url>.md`. Both LLM indexes include editorial content. The blog
exports `/blog/rss.xml`; index pages link to their actual published content. The
article layout emits BlogPosting data, with author and date, while the other pages
use WebPage data. All three kinds expose breadcrumb structured data.

The docs build checks editorial HTML, Markdown, LLM membership, sitemap entries,
structured data and RSS through `scripts/check-editorial.ts`. Blog and feature content
is discovered from the collection files. Unknown slugs retain the site's not-found behavior.

`/alternatives` is the comparison portal, separate from blog listings and RSS. Each
detail page combines its MDX analysis with the shared capability matrix and fit summary
in `src/lib/alternatives.ts`. Keep Postdot facts there once; add sourced values and
edition columns for each competitor. Shared categories keep the pages comparable while
the MDX explains the actual trade-offs. The same data is included in the page's processed
Markdown and LLM exports. The editorial gate checks row coverage and those text exports.
Unknown capabilities remain explicitly unconfirmed rather than invented absence claims.
Build-generated redirects preserve `/compare` and `/compare/:slug` as 301 aliases.

Measurement data and reproduction files live under a dated `public/research/`
directory. Keep raw samples unchanged, include the measured configuration and image
digests, redact generated secrets and retain upstream licenses. The source ZIP must
match its individual files. Public pages link to that evidence, not private working
notes or communication repositories.
