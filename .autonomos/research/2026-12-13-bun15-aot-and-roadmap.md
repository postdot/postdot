<!-- cspell:words bunfs Deepgram groq Groq Hashnode Misskey resvgjs Voxtral zqas -->

# Bun 1.5 canary AOT experiment and roadmap research

- Date: 2026-12-13
- Base: `origin/main` at `82f89206`
- Baseline for comparison: `.autonomos/benchmarks/2026-12-13-baseline-bun-1.4.5.md`
  (Bun 1.4.5, cold start to `/health` 529.03 ms, idle RSS 130.13 MiB, Docker image 216.35 MiB)
- Scope: experiment in `/tmp` only, plus this report. Nothing in `apps/`, `packages/`,
  the `Dockerfile`, or the system Bun installation was modified.

## Verdict in one paragraph

Bun 1.5 canary AOT is real and it works on Postdot's entry point today, with two
blockers before it can ship. A `--compile --aot` binary built from
`apps/api/src/index.ts` booted to `/health` in a median of 288.15 ms at 101.02 MiB
idle RSS, against 576.80 ms and 130.89 MiB for the current stable `dist` build
re-measured on the same machine the same day. That is about 50 percent faster
startup and 23 percent less idle memory. The blockers are the `@resvg/resvg-js`
native addon, which the compiled binary cannot load, and runtime file access for
migrations and web assets, which needs either embedded assets or on-disk
directories beside the binary. `--trim` saved only 0.3 MB and is not worth it.
Recommendation: adopt AOT behind a CI smoke gate after the resvg path is fixed,
and keep 1.4.5 as the production pin until Bun 1.5 ships stable.

## 1. Bun 1.5 canary native and AOT compilation experiment

### Method and safety

- The system Bun stayed at 1.4.5 throughout (`bun --version` before and after).
- Canary was installed only into `/tmp/postdot-bun-canary` with
  `BUN_INSTALL=/tmp/postdot-bun-canary bash install.sh canary`. The plain
  `--canary` argument fails: the install script treats its first argument as a
  release tag, so `--canary` produced a 404 for tag `--canary`. The tag `canary`
  is the correct argument.
- Result: `bun --version` printed `1.5.0` and `bun --revision` printed
  `1.5.0-canary.1+d4fa38671`. Canary is a moving tag, so the revision matters.
- Dependencies were installed with the stable Bun (`bun install --frozen-lockfile`),
  and `apps/api/dist` plus `apps/web/dist` were built with the stable scripts so
  the baseline stayed reproducible.
- Every run used a throwaway SQLite database, a free port, and the same
  environment as `scripts/measure-footprint.ts` (secrets, media directory), plus
  explicit `POSTDOT_MIGRATIONS_DIR` and `POSTDOT_WEB_ASSETS_DIR` pointing at the
  checkout, except for the dedicated no-override probe. Five runs per artifact,
  median reported, idle RSS read from `/proc/<pid>/status` after 1 second.
- Cleanup: `/tmp/postdot-bun-canary` and `/tmp/postdot-bun-canary-out` were
  deleted before this report was committed. No process that this experiment did
  not start was touched.

### What is new in canary flags

Stable 1.4.5 `bun build --help` already has `--compile`, `--bytecode`, `--asset`,
and `--compile-executable-path`, but no `--aot` and no `--trim`. Canary 1.5.0
adds, among others:

| Flag                                                                            | Meaning from `--help`                                                                                |
| ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `--aot`                                                                         | Experimental. Compile JavaScript and TypeScript to machine code at build time. Requires `--compile`. |
| `--trim`                                                                        | Experimental. Remove Bun and Node.js APIs the code never calls. Requires `--compile`.                |
| `--trim-locales=<val>`                                                          | Keep only these locales. Implies `--trim`.                                                           |
| `--explain=<val>`                                                               | With `--aot`, list code that compiled to a slow path, worst first.                                   |
| `--aot-allow-code-from-disk`                                                    | Let `import()`, `require()`, and `new Worker()` load code not in the executable. Larger and slower.  |
| `--obfuscate`, `--aot-harden=<val>`, `--aot-order=<val>`, `--compile-inspector` | AOT extras not needed here.                                                                          |

There is also a top-level `bun compile <entry>` command and a runtime `--aot`
flag for `bun run` and `bun test` in canary. This experiment used `bun build`
only, because that is where `--compile`, `--aot`, `--trim`, and `--asset` live.

### Builds attempted

Exact commands, run from the repository root with the canary binary:

1. No AOT: `bun build --compile --outfile=/tmp/postdot-bun-canary-out/postdot-api-compile apps/api/src/index.ts`
   Result: success in 257 ms bundle plus 77 ms compile, 4,620 modules.
2. AOT: `bun build --compile --aot --outfile=/tmp/postdot-bun-canary-out/postdot-api-aot apps/api/src/index.ts`
   Result: success. Bundle 526 ms, check 1.53 s (641,669 lines, 13 files compiled
   without types), compile 3.16 s, build id `971f8f4c676ecd18d2ec9edde617f837`.
3. AOT plus trim: `bun build --compile --aot --trim --outfile=.../postdot-api-aot-trim apps/api/src/index.ts`
   Result: success, compile 4.58 s, and the build itself reported
   `140.0 MB (0.3 MB trimmed)`. Trim kept the code-generation, dynamic import,
   and native-addon APIs because Postdot and its dependencies call all three:
   `eval()` or `new Function()` appears in `@better-auth/core`, Elysia, and
   TypeBox; dynamic `import()` or `require()` appears in Better Auth and pi-ai;
   a native addon is loaded through `@resvg/resvg-js`.
4. AOT plus embedded assets:
   `bun build --compile --aot --asset=packages/db/migrations --asset=apps/web/dist --outfile=.../postdot-api-aot-assets apps/api/src/index.ts`
   Result: success, and this binary booted with default paths and no
   `POSTDOT_MIGRATIONS_DIR` or `POSTDOT_WEB_ASSETS_DIR` override.
5. From the split bundle: `bun build --compile --outfile=.../postdot-api-from-dist apps/api/dist/index.js`
   Result: the build succeeded (77 modules) but every boot failed. See failures.

### Measured results

Sizes are file bytes. Startup and RSS are medians of 5 runs on this machine.

| Artifact                                                  | Size                                  | Cold start to `/health` | Idle RSS    |
| --------------------------------------------------------- | ------------------------------------- | ----------------------- | ----------- |
| Baseline document, stable 1.4.5 `dist`                    | `index.js` 5.27 MiB, `dist` 17.43 MiB | 529.03 ms               | 130.13 MiB  |
| Same-day re-measure, stable 1.4.5 `dist`                  | `index.js` 5.28 MiB, `dist` 17.44 MiB | 576.80 ms               | 130.89 MiB  |
| Canary 1.5.0 `--compile` from `src/index.ts`              | 177.41 MiB                            | 692.76 ms               | 132.76 MiB  |
| Canary 1.5.0 `--compile --aot` from `src/index.ts`        | 133.84 MiB                            | 288.15 ms               | 101.02 MiB  |
| Canary 1.5.0 `--compile --aot --trim`                     | 133.55 MiB                            | 296.26 ms               | 100.74 MiB  |
| Canary 1.5.0 `--compile --aot --asset` migrations and web | 144.00 MiB                            | 270.32 ms               | 103.28 MiB  |
| Canary 1.5.0 `--compile` from `dist/index.js`             | 163.70 MiB                            | boot failed             | boot failed |

Sample detail, so the medians above can be checked:

- Stable re-measure startup: 568.9, 576.8, 1447.5, 551.1, 628.6 ms.
  RSS: 132.84, 133.00, 130.89, 130.28, 130.89 MiB.
- `--compile` startup: 657.8, 692.8, 646.7, 751.6, 1046.2 ms.
  RSS: 134.52, 132.56, 132.76, 132.85, 132.60 MiB.
- `--compile --aot` startup: 281.4, 288.2, 269.2, 314.1, 499.2 ms.
  RSS: 100.91, 101.31, 101.02, 100.80, 101.15 MiB.
- `--compile --aot --trim` startup: 273.4, 390.6, 296.3, 347.7, 269.5 ms.
  RSS: 100.70, 100.74, 100.95, 100.84, 100.61 MiB.
- `--compile --aot --asset` startup: 448.3, 263.7, 270.3, 267.1, 287.1 ms.
  RSS: 103.84, 104.00, 101.90, 101.82, 103.28 MiB.
- Every successful run also answered `/ready` with 200. `GET /` returned 404 in
  every configuration including stable, so that is parity, not an AOT regression.
  It was not investigated further here.

Reading of the table:

- Plain `--compile` without AOT was slower to start than the stable `dist` run
  (692.76 ms against 576.80 ms) at essentially the same RSS, and its binary is
  177.41 MiB. Compiling to embed JavaScript source buys nothing on this entry
  point. Do not ship that variant.
- `--aot` is the win. Against the baseline document it is 45.5 percent faster
  (288.15 ms against 529.03 ms) and uses 22.4 percent less idle RSS (101.02 MiB
  against 130.13 MiB). Against the same-day stable run it is 50.0 percent faster
  and 22.8 percent lighter. The AOT binary at 133.84 MiB is also smaller than
  the plain compile binary, because machine code replaces embedded source.
- `--trim` changed almost nothing: 133.55 MiB against 133.84 MiB, startup within
  noise. Skip it. The trim report explains why: Postdot's dependency tree uses
  `eval()`, dynamic imports, and a native addon, so the removable surface is tiny.
- Embedding `packages/db/migrations` and `apps/web/dist` added 10.16 MiB
  (144.00 MiB against 133.84 MiB), which matches the web `dist` size of about
  9.81 MiB plus migrations. Startup and RSS stayed in the AOT band.
- Docker image size was not rebuilt in this experiment. The current production
  image is 216.35 MiB and already contains a Bun runtime, `apps/api/dist`,
  `apps/web/dist`, migrations, and the FFmpeg poster binary. A single AOT binary
  replaces the Bun runtime plus both dist trees, so a lean runtime image should
  land below 216.35 MiB, but the exact figure needs a real image build. Treat
  image size as a possible small win, not the reason to adopt AOT. Startup and
  RSS are the measured wins.

### Failures and warnings that matter

1. Compiling from `apps/api/dist/index.js` does not produce a runnable binary.
   Every boot failed with
   `Cannot find module './resvgjs.linux-x64-gnu-7zy3zqas.node' from '/$bunfs/root/postdot-api-from-dist'`.
   The current API build uses `--splitting`, so `dist` is many chunks plus emitted
   `.node` assets. A compiled executable has no files beside it in `$bunfs`.
   Conclusion: compile from `apps/api/src/index.ts`, never from `dist`.
2. The plain AOT binary fails with default paths. With no
   `POSTDOT_MIGRATIONS_DIR` override it died at startup with
   `ENOENT: no such file or directory, scandir '/packages/db/migrations'`
   from `loadPortableMigrations` in `packages/db/src/sql/migrator.ts`, called by
   `runMigrations` from `apps/api/src/index.ts`. The default in
   `apps/api/src/config.ts` is derived from `import.meta.url`, which inside a
   compiled executable points into the virtual `$bunfs` root. Two fixes both
   work and were verified: point the environment variables at real directories
   on disk, or embed the directories with `--asset` so the default `$bunfs`
   paths exist. The asset binary booted with no overrides and answered
   `/health`.
3. `@resvg/resvg-js` is the hard blocker. The AOT build emitted `TS100150`
   warnings that it could not resolve every platform binding, including
   `./resvgjs.linux-x64-gnu.node` and `./resvgjs.linux-x64-musl.node`, because
   `js-binding.js` picks the binding with a computed dynamic require. Postdot
   imports `Resvg` statically in `apps/api/src/modules/identity-images/svg-icon.ts`
   and renders synchronously, so SVG icon rasterization is on the serving path.
   Boot, `/health`, and `/ready` passed in the AOT binary, but the SVG rendering
   path itself was not exercised in this experiment, and the warnings plus the
   from-dist failure say it will throw at runtime. This must be probed and fixed
   before shipping. Options, in preference order: load resvg lazily from an
   external `.node` file shipped beside the binary with an explicit path;
   embed the correct `.node` with `--asset` and materialize it to a temp file
   before requiring it; or replace resvg with a WASM or pure-JavaScript renderer.
   Do not use `--aot-allow-code-from-disk` as the general answer, since it makes
   the executable larger and slower and reintroduces disk code loading.
4. Dynamic code warnings to keep visible: pino's transport uses
   `createRequire(context).resolve(origin)` (`TS100096`), thread-stream starts a
   `Worker` from a computed path (`TS100082`), and pi-ai loads provider modules
   through dynamic `import()` in `apps/api/src/modules/assistant/provider.ts`.
   The bundled AOT binary booted and `/ready` passed, which covers the eager
   paths. Lazy paths (assistant provider calls, pino worker transport if it is
   ever enabled) still need a runtime probe under AOT before release.
5. Built-in mutation warnings: core-js and reflect-metadata assign to built-in
   objects, which the AOT build flags as `TS100014` because built-ins are
   read-only in a compiled executable. This is a correctness risk to soak-test,
   not a reason to reject AOT outright. `--explain` on a future build is the
   tool for ranking these.
6. Smaller notes from the AOT build log: 12 regular expressions in zod, 8 in
   TypeBox, and a handful in other packages compile at run time instead of build
   time. One non-constant pattern sits in
   `packages/mastodon/src/thread-reader.ts`. None of these blocked boot.
   `bun:sqlite` needed no changes: migrations ran and `/ready` returned 200 in
   every successful AOT run.

### Concrete changes needed to ship a Bun 1.5 AOT binary

Nothing below was implemented in this experiment. It is the checklist a follow-up
task should price and execute.

1. Builder pin. Add one builder stage on a pinned canary image or a digest-pinned
   `oven/bun:canary` stage, recording revision `1.5.0-canary.1+d4fa38671` or its
   successor. Keep the other stages on 1.4.5 until 1.5 is stable. Canary is a
   moving tag, so pin by digest and bump deliberately. `apps/api/package.json`
   already allows `bun >=1.4.5`; `@types/bun` can stay at 1.4.5 for types.
2. Build command. Replace the `dist` copy step for the server with a compile from
   source, for example:
   `bun build --compile --aot --asset=packages/db/migrations --asset=apps/web/dist --outfile=postdot-api apps/api/src/index.ts`.
   Never compile from `apps/api/dist/index.js` while the build uses `--splitting`.
   Decide whether `apps/web/dist` should be embedded (verified working, plus
   10.16 MiB) or shipped as `/app/public` as today. Embedding makes the binary
   self-contained except for resvg; on-disk keeps current operations unchanged.
3. Runtime stage. The compiled binary embeds its own runtime, so the final stage
   no longer needs `oven/bun:1.4.5-slim` for the server. It still needs the
   FFmpeg poster binary, CA certificates, licenses, a `/data` volume, and the
   non-root `bun` user or an equivalent. A scratch or distroless Debian base plus
   the binary is the target shape. This needs a real image build to price; do not
   quote a savings figure before that.
4. Entrypoint and healthcheck. `ENTRYPOINT ["bun", "/app/postdot.js"]` becomes the
   binary path. The current `HEALTHCHECK` runs `bun -e` with a fetch, which will
   not exist in a Bun-less runtime stage. Add a tiny self-probe mode to the binary
   (for example `postdot-api --healthcheck` reading `PORT`) or ship a static probe
   binary. Keep `STOPSIGNAL SIGTERM`, `EXPOSE 3000`, and the `/data` volume.
5. Resvg fix (release blocker). Implement one of the options in failure 3 above,
   then add a test that rasterizes an SVG icon through the compiled binary. Until
   then the AOT image must not replace the current image.
6. Lazy-path probes (release blocker). Boot the compiled binary in CI and exercise:
   `/health`, `/ready`, one assistant provider catalog load (dynamic `import()` path
   in `provider.ts`), one SVG icon render, and a fresh-database migration run with
   default paths. Fail the build on new `TS100150`, `TS100096`, or `TS100082`
   warnings for code Postdot owns.
7. Keep the fallback. Keep producing `apps/api/dist` in the builder until the AOT
   image has soaked, so rollback is a stage change, not a rebuild of the world.
   The Dockerfile already copies `dist`, `migrations`, and `public` as separate
   trees, so the fallback layout is retained by construction.
8. Release metadata. The current image writes `/app/release.json` with a `bun -e`
   one-liner in the final stage. Move that into the builder before compiling, or
   embed it with `--asset`. License files under `licenses/` still ship as today.
9. Skip `--trim` and `--aot-allow-code-from-disk` for the first ship. Measured
   trim gain was 0.3 MB at equal startup, and allow-from-disk defeats the point of
   a standalone binary. Revisit `--explain` output during the follow-up, not now.
10. Version policy. Re-run this exact experiment on the first 1.5 stable release
    before promoting the pin: same commands, same five-run median method, plus the
    resvg and lazy-import probes. AOT is labelled experimental in canary help text,
    so the production default should follow stable, not canary excitement.

## 2. Assistant OAuth and connectors audit

### How LLM connections authenticate today

The assistant supports five connection kinds, defined in
`apps/api/src/modules/assistant/settings.ts` as `assistantProviderKinds`:
`openai`, `anthropic`, `google`, `openrouter`, and `openai-compatible`.
Every kind is configured the same way: an administrator saves a connection with
an optional label, an optional base URL (required only for openai-compatible),
a list of enabled models, and an API key typed into Studio, the API, MCP, or the
CLI. There is no sign-in button, no redirect flow, and no token refresh anywhere
in the assistant settings surface.

The runtime confirms this is deliberate, not an oversight. In
`apps/api/src/modules/assistant/provider.ts`:

- `createModelAccess` builds an in-memory credential store and writes a single
  `{ type: 'api_key', key }` credential when a key is saved.
- The auth context is closed: environment variables and files never resolve a
  key. The module comment states that only the key saved in settings is used.
- Catalog providers (openai, anthropic, google, openrouter) load through pi-ai
  provider factories imported dynamically, then receive the stored API key.
- The openai-compatible path builds a custom provider whose `apiKey.resolve`
  returns the saved key, or the literal string `none` for keyless local servers.
- `testConnection` already exists and sends one short request to verify that
  provider, key, and model work together, with the key scrubbed from errors.

So Postdot today uses exactly one of pi-ai's two credential types. The stored
credential shape itself (`AssistantConnectionRecord` in `@postdot/db`, key kept
only when provider and server origin stay identical) has no field for an OAuth
access token, refresh token, or expiry.

Two adjacent auth designs already exist and should not be confused with provider
auth. First, the assistant acts for each person through their own Postdot API key
(`apps/api/src/modules/assistant/credentials.ts`, key name "Studio assistant"),
so tool calls carry the person's permissions, never a shared admin secret.
Second, publisher channels connect through provider OAuth in
`packages/oauth/` and the per-publisher packages. That OAuth connects channels
and never signs people in, per the authentication boundary in `AGENT.md`.

### Transcription today

Dictation lives in `apps/api/src/modules/assistant/transcription.ts`, not in a
separate transcription module. It supports two providers only: `openai` and
`openai-compatible`, both sent as multipart `POST /audio/transcriptions` with a
Bearer API key. Once an administrator enables it and picks a model, audio from the
composer stays in memory for one request and the returned text lands in the
composer. There is
a connection test (`testTranscription`, one second of silence) mirroring the LLM
test. Provider reality against that shape:

- OpenAI Whisper and any OpenAI-compatible server (Speaches, LocalAI, a gateway)
  work today.
- Groq's Whisper endpoint is OpenAI-compatible in shape, so it is reachable today
  as an openai-compatible connection with Groq's base URL and key, but nothing in
  Studio says so. No preset, no deep link, no model hint.
- Deepgram is not reachable: its API is not the OpenAI audio shape, and there is
  no Deepgram kind, client, or preset.
- Mistral (Voxtral) is likewise absent as a kind and would need its own client or
  a compatible-endpoint check before anyone claims support.
- No transcription provider here offers user OAuth that fits this flow. All of
  them are API-key products for server-side use. OAuth would add nothing.

### Which providers actually support user OAuth

The installed pi-ai version (1.10.0, `@earendil-works/pi-ai`) already ships OAuth
for several providers through `lazyOAuth` wrappers in its provider factories.
Postdot simply never calls the login side. Verified in the installed package:

| Provider   | Postdot today                                                   | pi-ai OAuth in installed version                                                                  | Nature of that OAuth                                                                                                                                |
| ---------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| OpenAI     | Catalog kind, API key only                                      | Yes: "Sign in with ChatGPT"                                                                       | ChatGPT subscription token flow (public client, PKCE, loopback callback on port 1455, refresh with expiry margin). Not an API billing key.          |
| Anthropic  | Catalog kind, API key only                                      | Yes: "Anthropic (Claude Pro/Max)"                                                                 | Claude subscription flow (PKCE, loopback callback on port 53692 or manual code paste). Not an API billing key.                                      |
| Google     | Catalog kind `google`, API key only                             | The `google` provider has API key only. A separate `google-ai-ultra` provider in pi-ai has OAuth. | Gemini API itself is key-based for servers. The Ultra OAuth is a consumer subscription product, a different provider id that Postdot does not list. |
| OpenRouter | Catalog kind, API key only                                      | Yes: "Sign in with OpenRouter"                                                                    | OAuth that provisions an API key. Closest fit to a server product.                                                                                  |
| Deepgram   | Not supported                                                   | No pi-ai provider                                                                                 | API key only. Would need a new transcription client.                                                                                                |
| Groq       | LLM via openai-compatible only; Whisper via compatible base URL | pi-ai has a `groq` provider (API key), Postdot does not list it                                   | API key only.                                                                                                                                       |
| Mistral    | Not listed; pi-ai has a `mistral` provider                      | No OAuth in that provider                                                                         | API key only.                                                                                                                                       |

Three cautions before anyone promises "sign in with your subscription" in Studio:

1. Subscription OAuth is not API OAuth. OpenAI and Anthropic subscription tokens
   are issued for their consumer products, with their own scopes, expiry, and
   refresh rules, and pi-ai filters models differently for OAuth credentials
   (for example OpenAI OAuth excludes classifier models). Billing, rate limits,
   and terms follow the subscription, not the API account. Postdot would need a
   clear product decision and honest labeling, not a silent swap of key for token.
2. The pi-ai login flows are CLI-shaped. The Anthropic and OpenAI modules start a
   loopback HTTP callback server, with a manual-code fallback for Anthropic. A
   self-hosted Postdot server cannot assume the administrator's browser can reach
   a loopback port on the server. A web flow needs a browser-return endpoint on
   the Postdot origin, state and PKCE storage across the redirect, and a paste
   fallback for installations where that return path is blocked. That is new
   server-side flow work, not a library flag flip.
3. Credential storage must change. Postdot connections store one API key string.
   OAuth needs access token, refresh token, expiry, and scope, refresh under lock
   (pi-ai already implements locked refresh inside its credential store), and a
   re-auth prompt when refresh fails. None of that fits the current
   keep-key-only-when-origin-matches rule without a schema decision.

### Where auth UX can meaningfully improve, ranked

1. Provider presets with deep links (small, immediate). In Studio assistant and
   transcription settings, link each provider to its key page (OpenAI, Anthropic,
   Google AI Studio, OpenRouter, Groq), prefill base URLs for Groq Whisper and
   common compatible servers, and suggest known model IDs. Today nothing links
   out, and Groq Whisper is supported only by accident of compatibility.
2. Catalog kinds for Groq and Mistral LLM connections (small). pi-ai already
   ships both providers. Adding them to `assistantProviderKinds` and the catalog
   loader is cheaper than openai-compatible hand configuration and gives model
   suggestions and reasoning levels for free.
3. Transcription presets, then Deepgram only with intent (small to medium).
   Presets for OpenAI, Groq, and a local Speaches server first. A Deepgram client
   is a new provider module; do it only if dictation usage shows demand, because
   it breaks the current single-shape `/audio/transcriptions` design.
4. OpenRouter OAuth key provisioning (medium). This is the one OAuth flow whose
   result is an ordinary API key, so it fits server storage and billing. It still
   needs a browser return path on the Postdot origin.
5. Subscription sign-in for OpenAI and Anthropic (large, product decision first).
   Only after items 1 to 4, and only with explicit labeling that the credential is
   a personal subscription, plus the storage and refresh work above. Do not market
   it as API access.

### Postdot's own OAuth authorization server: what works today

Postdot is not only an OAuth client. Since SPEC-023 and ADR-111 it runs its own
OAuth 2.1 authorization server for MCP clients and the CLI, implemented in
`apps/api/src/modules/oauth/routes.ts` with consent in
`apps/api/src/modules/oauth/consent-routes.ts` and scope mapping in `scopes.ts`.
Verified surface:

- Discovery: `GET /.well-known/oauth-authorization-server` returns issuer,
  authorization, token, revocation, registration, and device endpoints, `code`
  as the only response type, S256 as the only PKCE method, and the capability
  scopes. `GET /.well-known/oauth-protected-resource/mcp` (and the bare
  protected-resource path) returns the resource URL `<issuer>/mcp` with the same scopes.
- Dynamic client registration: `POST /oauth/register` (RFC 7591) with rate
  limiting, redirect URI validation (HTTPS, or HTTP on loopback, no fragment, no
  credentials), public clients with `none` auth or confidential clients with a
  secret, and a registration access token. `DELETE /oauth/register/:clientId`
  removes a client when the registration token matches.
- Authorization: `GET /oauth/authorize` validates client and redirect URI before
  ever redirecting, requires S256 PKCE, then sends the browser to the Studio
  consent page. Consent and device approval are session-authenticated Studio APIs
  under `/api/oauth/authorize/:requestId` (approve and deny), so scope and project
  choices never ride in the browser unchecked.
- Tokens: `POST /oauth/token` supports `authorization_code`, `refresh_token`,
  and the device code grant. Access tokens live 60 minutes, refresh tokens 30
  days. `POST /oauth/revoke` revokes a token and its grant. Scopes map onto the
  existing API key capability model, narrowed by the projects the person approves.
- MCP resource: `POST /mcp` accepts OAuth tokens through the same authenticator
  as API keys, and an unauthenticated call returns 401 with
  `WWW-Authenticate: Bearer resource_metadata="<issuer>/.well-known/oauth-protected-resource/mcp"`,
  which is the pointer hosted MCP clients use to discover the issuer.
- Device flow: `POST /oauth/device/code` plus polling serves the CLI
  (`postdot-cli` built-in public client, `packages/cli/src/oauth-login.ts`).

What this means in practice today: a person with a publicly reachable Postdot
installation can connect a hosted MCP connector that supports dynamic
registration and browser OAuth (the ChatGPT and Claude class of clients named in
SPEC-023), approve named projects and a capability ceiling on a calm consent
screen, and the client refreshes its own short-lived tokens. API keys keep
working unchanged for clients that can send headers. That part is done and
tested (`oauth.test.ts`, `e2e/oauth-consent.spec.ts`).

### What prevents a central public directory listing without a cloud relay

The authorization server above is necessary for hosted connectors. It is not
sufficient for a central, public directory of Postdot connectors, for reasons
that are structural rather than bugs:

1. There is no central Postdot to list. Each installation is its own issuer at
   its own origin. A directory entry is therefore per-person and per-installation,
   not one canonical "Postdot" connector. ChatGPT and Claude connector
   directories are vendor-controlled listings; a self-hosted issuer cannot list
   itself, and entries are reviewed and maintained by the vendor. Postiz solves
   the attention problem with a hosted MCP server and official vendor
   connectors; that is a cloud product, which Postdot's self-hosted design
   deliberately does not ship.
2. The issuer must be publicly reachable over HTTPS from the vendor's network.
   Discovery, token, and refresh calls happen server-to-server between the
   vendor client and the installation. A Postdot behind a LAN, VPN, or reverse
   proxy without a public name and valid TLS is unreachable, no relay, no
   connector. The consent step additionally needs the person's browser to reach
   Studio on the issuer origin while already signed in.
3. Dynamic registration means every person creates their own client record on
   their own installation. Directories prefer stable, pre-registered client IDs.
   DCR is the right protocol choice for self-hosting, but directory review flows
   that expect a fixed vendor client will not map cleanly onto it.
4. Revocation and consent are local by design. A directory cannot vouch for, or
   revoke, grants on an installation it does not operate. Any listing would be a
   signpost to instructions, not a managed connection. That is acceptable, but it
   caps how "one click" the experience can ever be without a relay that holds
   tokens or proxies calls, which would contradict the credential boundary in
   SPEC-023 and ADR-105.
5. Reserved-name and abuse guards stay local too. Registration is rate-limited
   per installation and client names that impersonate Postdot itself are refused.
   A public directory amplifies discovery of installations that accept DCR from
   the internet, so the listing decision and the rate-limit posture belong
   together.

Recommendation: document the working path honestly (public issuer, DCR-capable
client, browser consent) and improve it with a guided "connect your agent"
flow that already exists for API keys, extended to OAuth. Do not promise a
central directory entry. If directory presence becomes a goal, the unit of work
is vendor listing applications plus a hosted discovery page that deep-links to
per-installation setup, never a token-holding relay.

## 3. Competitor feature gap: top 5 non-gadget wins

Postdot already covers the core most schedulers sell: multi-channel composing
and scheduling across Bluesky, Mastodon, X, LinkedIn, Facebook, Instagram,
YouTube, Discord, Telegram, and Dev.to, plus custom HTTP channels, media
handling, analytics and comment readers per connected channel, team projects
with API key capabilities, an MCP surface, and an assistant with approval
boundaries. The gaps below are ranked by user value against implementation
effort, grounded in what the named competitors foreground and what Postdot's
code does not have today (no recurrence or evergreen recycling, no external
review links, no Hashnode, WordPress, Misskey, or Nostr channel).

| Rank | Feature                                                                 | Value  | Effort             | Why it wins                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ---- | ----------------------------------------------------------------------- | ------ | ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | External review and approval links                                      | High   | Medium             | Agencies and solo operators both stall on "send it to the client" today. A signed, expiring link showing the exact per-channel preview, with approve and comment and no account required, is the feature Postiz (preview links without an account) and Mixpost Pro (approval flows) build their team story around. Postdot has internal people and assistant approvals, but no external reviewer path at all. Reuse the existing publication preview rendering and capability model; keep approval scoped to that one publication by a signed link, never a shared secret or an account. |
| 2    | Evergreen recycling and queue refill                                    | High   | Medium             | Top posts decaying in an archive is the daily waste schedulers like Postiz (repeated posts) and Buffer-class tools monetize. Postdot has scheduling and a queue view but no recurrence: a published post cannot re-enter the queue on a cadence. Implementation is a recycle rule on publication plus scheduler pickup, with per-channel opt-out. Watch duplicates and analytics attribution on re-posts.                                                                                                                                                                                |
| 3    | Easy-win channels: Hashnode and WordPress first, then Misskey and Nostr | High   | Low to medium each | Postdot's channel list skews social. Hashnode and WordPress are API-key or app-password blog channels that fit the existing publisher shape and serve the publication audience Postdot already targets. Misskey follows the Mastodon pattern closely. Nostr is cheap to post to (signed events, no approval queue) but needs key custody decisions. Each is a contained publisher package. Ranked below review links only because channel breadth loses to workflow blockers.                                                                                                            |
| 4    | RSS or feed to draft intake                                             | Medium | Low                | Feed-to-draft turns outside writing into schedulable Postdot drafts with source attribution, instead of copy-paste. It complements the custom HTTP and reader infrastructure already present and feeds directly into review links and scheduling. It is intake, not auto-publishing: drafts land for a person to edit, which matches Postdot's approval posture.                                                                                                                                                                                                                         |
| 5    | Provider presets plus Groq and Mistral catalog kinds                    | Medium | Low                | Cheapest item on this list and it removes real setup pain: deep links to provider key pages, prefilled Groq Whisper and compatible-server bases, and pi-ai's existing Groq and Mistral providers as first-class catalog kinds. Not a headline feature, but it is days of work against a recurring support question. Subscription OAuth is explicitly not in this item; see section 2.                                                                                                                                                                                                    |

Deliberately not in the top 5: a unified engagement inbox (Postdot already has
per-channel comment readers, so the gap is polish, not absence), AI image and
video generation (gadget risk, high cost, Postdot's assistant with approval is
the honest version of this), and TikTok or Threads channels (high value but
partner-approval timelines measured in weeks make effort unpredictable; revisit
when review links and recycling land).

## Method note and reproducible commands

- Baseline artifacts: `bun run --cwd apps/api build` and
  `bun run --cwd apps/web build` with stable Bun 1.4.5, then the five-run probe
  described in section 1 (throwaway database per run, `/health` polling at 5 ms,
  idle RSS from `/proc/<pid>/status`).
- Canary install (isolated, deleted afterwards):
  `BUN_INSTALL=/tmp/postdot-bun-canary bash bun-install.sh canary`, giving
  `1.5.0` and revision `1.5.0-canary.1+d4fa38671`. System Bun remained 1.4.5.
- Compile commands are listed verbatim in section 1. Sizes are exact file bytes
  converted at 1 MiB = 1,048,576 bytes.
- Assistant and OAuth findings come from reading
  `apps/api/src/modules/assistant/provider.ts`, `settings.ts`, `transcription.ts`,
  installed `@earendil-works/pi-ai` provider and OAuth modules,
  `apps/api/src/modules/oauth/routes.ts`, `consent-routes.ts`,
  `apps/api/src/modules/mcp/routes.ts`, and SPEC-023.
- Competitor claims come from public Postiz and Mixpost feature descriptions
  checked during this research (preview approval links, repeated posts,
  approval flows in Mixpost Pro, channel counts). Vendor pages change; treat
  competitor specifics as dated 2026-12-13 observations, not contracts.

Recommended next task: fix the resvg native-addon path for compiled binaries and
add the CI boot probe from section 1, so the Bun 1.5 stable re-run is a measurement
exercise instead of a fresh investigation. No other task was identified in this
research pass beyond the ranked items in sections 2 and 3.
