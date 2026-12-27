# SPEC-022 The Assistant browser panel

<!-- cspell:ignore Lightpanda Browserbase Browserless Kasm KasmVNC noVNC OpenCode neko screencast screencasts xvfb favicon favicons headful HeadlessChrome llvmpipe Multitab Streamlit muxed exfiltration webdriver -->

- Status: proposed for Labs. Owner: Product.
- Amendments: orchestrator decisions of 2026-12-10 on the access default, frames for API
  keys, shared viewing, a panel-sized viewport, the pointer detail and the automatic opening.
- Provenance: owner review of 0.4.0 on 2026-12-10. The owner used the shipped browser and
  rejected the experience: it opens as a small dialog, has almost no browser interface, the
  agent opens it rather than the person, and it is driven by named session commands. The
  direction below is the owner's own, restated and made buildable.
- Builds on [SPEC-018](SPEC-018-assistant-in-studio.md),
  [SPEC-019](SPEC-019-assistant-workspace.md),
  [SPEC-021](SPEC-021-shared-assistant-conversations.md),
  [ADR-103](../decisions/ADR-103-studio-experience-principles.md),
  [ADR-104](../decisions/ADR-104-assistant-in-studio.md) and
  [ADR-105](../decisions/ADR-105-assistant-scope-and-prompt-injection-defence.md). Acceptance
  replaces the live view of `assistant-browser` without changing its Labs gate, and amends
  the browser section of
  [the publishing study](../reviews/2026-12-05-agent-browser-study.md), which asked for a
  panel only if demand appeared. Demand appeared.

## Problem

The Labs browser works. It reads pages, clicks, types, submits behind an approval, keeps
saved sessions, and anchors a recorded publication to the page it reached. What fails is the
surface. A person cannot use it as a browser, cannot open it, cannot see the tab they were in
yesterday, and cannot tell whether the Assistant is doing something or waiting.

Today `assistant-browser` renders as a modal `Dialog` from the conversation header. The page
is a JPEG polled once per second and shown in an `<img>`. There is no tab strip, no address
bar unless the person holds control, no back, forward or reload, no resize, no maximize and
no close that returns to the conversation. Pointer clicks map image coordinates to a page,
keys are captured one at a time on a focused button that ignores Tab, Escape and every
modifier combination, scrolling is a wheel handler, and pasting text is the only comfortable
input. The person must type a session name such as `my-blog` in a hidden form to change
profiles. The Assistant decides when the surface appears, because the panel opens from a
browser tool result.

Sessions persist per user and profile name (`assistant_browser_profiles.user_id`), not per
project, so two projects share one cookie jar and two people never share one. Tabs do not
exist: the sidecar tracks the most recently used page and the client never sees the list.
Control is a ten minute lease with a thirty second heartbeat and three states, which is sound
plumbing with no interface worth using.

## What the owner asked for

1. A real browser, comparable to the browser panes in T3 Code, OpenCode, Claude desktop and
   ChatGPT desktop. Not a copy of a browser, a browser.
2. A side panel that splits the available space with the conversation when the width allows,
   with sensible layouts on tablet and phone.
3. Address bar, back, forward, reload, tabs. Resizable width, maximize that fills the app area
   rather than the operating system screen, restore and close, all as clear controls.
4. The person opens the browser themselves at any time, including before talking to the
   Assistant.
5. Visible agent activity: a pointer highlight and action captions. Take over at any time,
   hand back at any time.
6. Cookies and logins persist per project. A new conversation in project A is still signed in
   to Gmail tomorrow. Two projects never see each other's sessions.
7. Tabs persist per conversation. Returning to a conversation after days restores its tabs.

## What exists today

| Area        | Current behavior                                                                                                                                                                                                                                       |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Engine      | Debian `chromium` in `containers/postdot-browser`, its window drawn in memory at `--window-size=1280,800` on a 1366x900 screen, driven by `playwright-core` over `connectOverCDP`. No X server since 2026-12-26.                                       |
| Streaming   | `POST /command` with `action: screenshot` returns one base64 JPEG at quality 65. Studio polls it every second and renders it in an image.                                                                                                              |
| Input       | Coordinates as JSON over `POST /api/assistant/browser`: click, type, press, scroll, upload. Studio actions lose `selector`, so a person cannot target a locator.                                                                                       |
| Control     | `take`, `heartbeat`, `release` and `resume` with a 10 minute lease, a 30 second heartbeat, `clientId` and a lease token. States are `assistant`, `taken` and `paused`, plus a conversation lock.                                                       |
| Storage     | One persistent context per profile. The data directory is a `tar.gz` streamed through AES-256-GCM into `<archiveId>.aes`, capped at 200 MB, checkpointed every 60 s, closed after 5 idle minutes.                                                      |
| Keys        | The archive data key is wrapped by the rotatable secret cipher and keyed by `(user_id, profile_name)`.                                                                                                                                                 |
| Limits      | 4 live slots, 2 per user, 16 queued per profile, 32 in total, 60 s per command, 27 s per API call, 10 MB uploads, downloads denied.                                                                                                                    |
| Agent tools | `browser_open`, `browser_read`, `browser_click`, `browser_type`, `browser_press`, `browser_submit`, `browser_upload`, `browser_screenshot`, `browser_wait`, with a confirm-mode submit probe, an idempotency key per effect and a recorded URL anchor. |
| Entry point | A `Dialog` opened from a browser tool result or a conversation menu: status strip, origin bar, an address form shown only in control, and the image.                                                                                                   |

The container is the strongest part of the current work and it stays: a non-root browser user
with its own UID, a user-namespace sandbox by default, an AppArmor profile, seccomp, an
iptables egress policy, a filtering proxy on loopback, and a control server reachable only on
an internal network. Downloads are denied. Uploads are bounded and audited by metadata.

The plumbing is worth keeping: token isolation, egress filtering, archive encryption, the
lease, the idempotency key and the submit anchor all survive this specification. The surface,
the transport and the storage scope do not.

## Prior art

Documented behavior, read on 2026-12-10. Products change; treat the transport column as the
state of their public documentation, not a permanent property.

| Product                                         | What a person sees                                                                                                                                                                                | Stream and input                                                                                                                                                                                                                                                               | Session model                                                                                                                                                                                         |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T3 Code (built-in preview browser)              | A right panel in the thread with a `Browser` choice. Tabs open from the thread's server list, agent tabs float over chat by default. `Take control` and release.                                  | On desktop, tabs for a local environment run natively. On web, mobile and remote environments, tabs stream from the host's headless Chromium. Frames travel over a WebSocket with a frame-size cap and a reconnect on panel growth. Read-only viewers cannot control the page. | Separate cookie and storage profiles with a default profile, and a one-time import of the person's Chrome or Safari cookies on desktop. Agent browser access is a setting per environment or project. |
| OpenCode Desktop                                | The app opens in a browser beside the agent, each session in its own tab, with tabs restored when the app reopens.                                                                                | Not documented. The pane attaches to the session's server, and the agent lists browser tools only while a desktop holds that session's pane.                                                                                                                                   | Tabs belong to the session. Closing a project closes its tabs.                                                                                                                                        |
| Steel (self-hosted, open source)                | A live view URL with a viewer token, embeddable in an `iframe` at a fixed size. A person can click and type during a session.                                                                     | A headful session streams as WebRTC video in H.264 at 20 fps. A headless session falls back to screen captures. `interactive: false` makes every viewer read-only.                                                                                                             | Sessions are API objects; viewer tokens are derived from the session and expire with it.                                                                                                              |
| Browserbase live view                           | A per-tab debugger URL (`debuggerFullscreenUrl`) shown in a tab or embedded in an `iframe`, with real-time watch, click, type and scroll, for human-in-the-loop sign-in, iframe work and uploads. | Hosted viewer. The transport is not documented on the page read. Multitab means one live view URL per page.                                                                                                                                                                    | Cloud sessions with contexts for cookies, and a separate live view link per tab.                                                                                                                      |
| Browser Use (open source) and the Modal example | A noVNC desktop embedded in a web UI to watch the agent drive Chromium, or a Gradio UI from the library.                                                                                          | VNC over WebSocket.                                                                                                                                                                                                                                                            | One browser per task; the demo does not persist a person-scoped profile.                                                                                                                              |
| Anthropic computer use demo                     | A Streamlit app showing screenshots, plus a VNC desktop. The model receives screenshots and returns mouse and keyboard actions.                                                                   | X11 with VNC for the human, screenshots for the model. A step costs a model round trip.                                                                                                                                                                                        | One container per session, no persistence.                                                                                                                                                            |
| neko (open source)                              | A virtual browser in Docker, embedded in a web app, with rooms and shared control.                                                                                                                | WebRTC, documented as under 300 ms latency.                                                                                                                                                                                                                                    | One desktop per room, ephemeral by default.                                                                                                                                                           |
| Kasm Workspaces                                 | Isolated containerized browsers streamed to any browser, used for browser isolation.                                                                                                              | KasmVNC, its WebSocket-based VNC fork. Kasm does not stream RDP, VNC or SSH directly to the browser.                                                                                                                                                                           | Per-user containers.                                                                                                                                                                                  |
| noVNC (open source)                             | A VNC client in the browser.                                                                                                                                                                      | RFB over a WebSocket.                                                                                                                                                                                                                                                          | A VNC server decides persistence.                                                                                                                                                                     |

What this says about Postdot's case:

- Products that run a browser on a server use either a websocket of encoded frames (T3 Code),
  WebRTC video (Steel, neko) or VNC (Kasm, noVNC, the computer use demo). Products that run
  the browser on the person's own machine avoid the problem entirely and inherit their real
  profile.
- WebRTC is the right answer for motion and the wrong answer for a self-hosted server behind
  NAT: every installation would need a reachable TURN path for the media, and every session
  would need a video encoder.
- VNC gives an operating system desktop, not a browser. It leaks the shell, needs a second
  daemon and a WebSocket bridge, and shows text artifacts at usable bandwidth.
- Screenshot polling is what we ship and what the owner rejected. It costs more bytes than a
  damage-driven stream because it sends a full frame even when nothing moved, and a click can
  wait a full second.
- Agent activity is shown as a pointer and a caption in every product that expects a person
  to watch. None of them relies on the person inferring activity from the page.

## Decision: one screencast, one websocket

Stream the active tab with the Chrome DevTools Protocol `Page.startScreencast` and carry the
frames, the input and the control messages on one authenticated same-origin WebSocket.

Why this technique:

- Chrome sends `Page.screencastFrame` only when the page produces a new composited frame, so
  a static page costs nothing and scrolling costs frames. That is cheaper than the current
  1 fps poll on every real page.
- Acks give flow control for free. `maxFramesInFlight: 1` plus one
  `Page.screencastFrameAck` per delivered frame means a slow link gets fewer frames instead
  of a backlog. No queue, no memory growth, no timestamp drift.
- The frame is produced by the same compositor that paints the page, at a size we choose. Text
  stays legible because the viewport itself follows the panel, from 800 to 1600 px wide on
  desktop and tablet, rather than shrinking a 1280x800 screen into a 420 px pane.
- It needs no new daemon, no encoder and no TURN server. The sidecar already speaks CDP
  through Playwright's `CDPSession`; the same connection provides input
  (`Input.dispatchMouseEvent`, `Input.dispatchKeyEvent`, `Input.insertText`) and history
  (`Page.getNavigationHistory`, `Page.navigateToHistoryEntry`), so pointer, keyboard and
  toolbar cost no extra round trip beyond the sidecar hop.
- A WebSocket carries transport credits and control events on one connection, which gives the
  takeover protocol a single ordering point. Frames, `caption` events and `take` or `release`
  cannot arrive out of order relative to each other.

The cost, stated plainly:

| Item                        | Estimate on a 2 vCPU VPS                                                                           | How it is controlled                                                                     |
| --------------------------- | -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| JPEG encode                 | 8 to 20 ms per panel-sized frame at quality 62, 800 to 1600 px wide, so 0.08 to 0.2 vCPU at 10 fps | Quality 62 while moving, `everyNthFrame` raises under load, one encoder per session      |
| Bandwidth while interacting | 40 to 160 KB per frame, so 0.4 to 1.6 MB/s at 10 fps over a local network, zero when still         | Frame size follows the panel, quality adapts, acks drop frames rather than queueing them |
| Settled frame               | One 150 to 250 KB JPEG after 350 ms without a frame, so text is crisp while reading                | At most one per settle, never on a static page that already has one                      |
| Memory                      | A frame is under 250 KB, three viewers share one buffer                                            | Fan out one encoded frame, never re-encode per viewer                                    |
| Chromium                    | 250 to 450 MB RSS per live session with one page                                                   | Existing 4 slots and the 2 GB container cap; measured in phase 1                         |

Rejected alternatives, with the reason:

| Alternative                                           | Why not here                                                                                                                                                                                                           |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Keep screenshot polling, raise it to 8 fps            | Sends full frames when nothing changed, still adds a poll interval to every click, and leaves the toy feeling that caused the rejection. Kept only as a degraded mode.                                                 |
| WebRTC video (Steel, neko)                            | Needs a reachable ICE path or a TURN relay in every self-hosted deployment, adds an encoder per session, and buys smoothness we do not need for forms and text.                                                        |
| VNC or KasmVNC through noVNC                          | Adds a desktop daemon and a WebSocket bridge, exposes more than the page, and produces text artifacts at bandwidths a small VPS can serve.                                                                             |
| CDP in the person's browser (extension or local app)  | Would give a perfect browser and a real profile, but Postdot is self-hosted server software and scheduled publishing runs while nobody is at a desk. It can be added later as an alternative host, not as the default. |
| Server-side `H.264` over WebSocket, muxed in the page | Same NAT and encoder cost as WebRTC with a hand-rolled player. No.                                                                                                                                                     |

`Page.startScreencast` and its siblings are marked experimental in the protocol, and the
Debian `chromium` package moves with every image rebuild. The sidecar image pins its chromium
and a contract test covers the frame shape, the ack handshake and a resize, so an upgrade
fails in CI rather than in a conversation.

Degraded mode: when a proxy refuses the upgrade, or the browser cannot decode the frames fast
enough, the panel falls back to the existing still-frame command at 1 fps with a clear
`Reconnecting` state. The command stays in the sidecar for the tests and for that mode.

## Architecture

### Sidecar protocol

The sidecar keeps the token, the profile archives and the Chromium process, and grows a
session-scoped surface:

| Call                                                                     | Purpose                                                                                                                                                             |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /session/ensure`                                                   | Resolve or start `(project, name)` and return the slot state.                                                                                                       |
| `POST /session/clear`                                                    | Delete the archive and restart the session signed out.                                                                                                              |
| `GET /tabs`, `POST /tabs`, `DELETE /tabs/:id`, `POST /tabs/:id/activate` | Tab list and active tab. A tab is materialized on activation.                                                                                                       |
| `POST /stream` (upgrade)                                                 | The viewer connection: `attach`, `ack`, `pointer`, `key`, `wheel`, `insert-text`, `navigate`, `history`, `tab`, `take`, `release`, `heartbeat`, `resume`, `resize`. |
| `POST /frame`                                                            | One still JPEG for degraded mode and for tests.                                                                                                                     |
| `POST /command`                                                          | Unchanged agent command surface: `open`, `read`, `click`, `type`, `press`, `submit`, `upload`, `screenshot`, `wait`, `probeSubmit`, `delete`.                       |

The WebSocket carries text control messages and binary frames. A binary frame is a four byte
little-endian sequence number followed by one JPEG. The viewer acknowledges every frame on
receipt, before decoding, so transport credit never waits on paint; decoding is latest-only
(a newer arrival replaces the queued frame undecoded while a decode runs, and stale paints are
dropped by sequence). The sidecar still acks CDP per frame (`maxFramesInFlight` is one) and the
API gateway holds one credit per viewer, resending the last frame if a viewer never acks.

A frame of the stream has the size the page believes it has; the settled still has the panel's
density. While a still is shown, a page that changes now and then (a caret, a letter typed) is
shown by another still and never by a coarser frame: going back and forth between the two made
all the text of the page flicker, most visibly on a phone. More than three changes in 300 ms, or a
scroll, is motion and goes out as the stream. A caret that only blinks is left standing after its
first pictures and sends nothing more. The still is captured without a clip: a clip counts from the
top of the document, so a scrolled page came back displaced, and it moves the page while it lasts.

A resize sends `resize` with the panel's CSS box, device pixel ratio, and surface. On desktop
and tablet the sidecar applies the box to the Chromium viewport with
`Emulation.setDeviceMetricsOverride`, bounded to 800 to 1600 px wide and 600 to 1000 px high,
and sets `maxWidth` and `maxHeight` to the same box times the server scale, capped at
1600x1200. On the phone surface the viewport follows the screen like a real mobile browser
(the pane CSS size at the device pixel ratio, capped at 1200x1600 when it is held upright), with mobile
emulation, touch events, and a mobile user agent, so pages render their mobile layout at
native scale. The change is debounced by 150 ms and bumps the epoch on every surface, so an
agent action after a resize needs a fresh read. Restarting is cheaper than scaling a large
frame down in the client, and it matches how T3 Code handles a growing panel.

### Streaming through the API

The API process owns the sidecar connection and fans out to viewers. One screencast per
session, at most 3 watching clients and 1 controller. Every viewer gets the same JPEG buffer
and its own credit, so a slow viewer loses frames rather than slowing the session.

- The stream route authenticates the human session cookie, then the Labs gate, then the
  live project role, then the conversation's privacy. API keys, MCP and CLI never open it.
- `cache-control: no-store`, no compression on WebSocket, no frame in any log, no frame in
  any audit entry.
- A WebSocket upgrade needs the reverse proxy to forward `Upgrade`. The installation guide
  gains the two nginx and Caddy lines, and the diagnostics page reports a failed upgrade as
  `Live view unavailable, still frames active` instead of a blank panel.
- Multi-process deployments: every API container can reach the sidecar on `browser-control`,
  so any process can attach. The sidecar's lease, not the process, decides who controls. The
  existing assistant leader relay is not used for the stream, because a pixel stream has no
  business crossing a signature-based request relay.

### Per-project sessions

A browser session belongs to a project, not a person:

- `project_browser_sessions` holds `(project_id, name)`, an archive id, the wrapped data
  encryption key, the encryption version and the timestamps. `name` defaults to `default`.
  A project may hold up to 2 named sessions, because the channel instruction keeps its own
  name.
- The archive format, the 28 byte header, the AES-256-GCM envelope, the 200 MB cap and the
  60 s checkpoint do not change. The scope key does. The data encryption key stays wrapped by
  the rotatable secret cipher, so key rotation rewraps rows without touching archives.
- A project session is a shared credential. Signing in once signs in the project. The panel
  says so: `Signed in for this project`. The audit records who acted, so a shared login never
  means anonymous actions.
- `Sign out of this project's browser` deletes the archive, destroys the wrapped key first,
  restarts the session and records `browser.session.cleared`. Destructive confirmation
  applies. The same cascade runs when the project is deleted, through the existing resource
  lifecycle, plus a purge job so an interrupted deletion cannot leave an archive behind.
- Signing out breaks scheduled browser publishing for that project. A due run reports
  `Needs attention` with `The project browser is signed out` rather than clicking through a
  login page.
- Backups stay as they are: the database and media, not the sidecar volume. Archives are
  large, credential-bearing and reproducible by signing in again. The restore guide says a
  restore signs the project browser out. Tab metadata (URLs and titles) is in the database
  and is restored with the conversation.

### Per-conversation tabs

Tabs are records, not processes:

- `browser_tabs (scope_kind, scope_id, project_id, ordinal, url, title, updated_at)` where
  `scope_kind` is `conversation` or `project`, and `browser_views (scope_kind, scope_id,
  active_ordinal, updated_at)` holds the active tab.
- A conversation has its own tab set. A pane opened outside a conversation uses the project
  set, so a person can browse before talking to the Assistant. Both sets use the same project
  session, so both are signed in.
- At most 12 tabs per set and 20 URLs retained; beyond that the least recently active tab is
  dropped from the strip. The strip is restored from records. A tab becomes a real Chromium
  page when it is activated, so a 12 tab conversation does not cost 12 pages. Phase 1 keeps
  one live page per session; phase 2 keeps up to 3 and closes the rest after 60 s.
- Writes happen on navigation, open, close and activate, debounced by one second. A
  `window.open` or `target=_blank` becomes a tab instead of an orphan page.
- Tabs are deleted with the conversation and with the project. Retention follows the
  conversation, not a separate policy.

### Popups, new windows and browser presentation

A popup the site opens is a page, and a page is a tab. Discovery has two nets: the
Playwright page event, and CDP target discovery on the browser session
(`Target.setDiscoverTargets` plus `Target.setAutoAttach` with flatten), which
reconciles any page target the page event has not tracked yet. Non-page targets
(workers, devtools) never become tabs.

- A new popup becomes the active tab only when it follows input from whoever
  holds control within the last second (a click on "Sign in"); otherwise it
  lands as a background tab with a dot in the strip and the screencast never
  swaps under active input. Pointer, wheel and key dispatch pauses while a
  page switch is in progress. The stream hub rebinds its screencast CDP
  session to a foreground popup (geometry and presentation reapplied, epoch
  bumped, so stale agent commands fail) and announces each popup once its
  first real address is known. The panel records the tab in its conversation
  or project set; the command path records the same popups through the
  opened-tabs drain. Dedupe (scope plus sanitized URL) and the per-minute
  popup rate limit live in the tab store write path, so both reportings of
  one popup collapse to one record and share one budget (3 per command drain,
  6 per minute per strip).
- A popup that closes itself, the OAuth pattern, returns to its opener. The
  tracker stores the opener link per page (`Page.opener()`) at attach; closing
  the current page falls back to the opener first and to the last live page
  second. The hub announces the close with the opener address and the panel
  activates the opener tab.
- Activating a tab switches without navigating when a live page serves its URL
  (exact match, then origin and path): the popup keeps its state and its opener
  link. With no live page, activation navigates the current page as before. The
  panel does not navigate again after a successful materialization, so an OAuth
  popup is never reloaded mid-flow.
- At most 8 pages live per profile, opener included. Beyond that the sidecar
  closes the new popup and the panel shows a short message ("This site opened a
  window that could not be shown."). A tab recording failure shows the panel
  error instead of silence. Nothing becomes an invisible orphan.

The browser presents as a normal desktop Chrome for its own user, with flags and
CDP overrides only. No third-party stealth code ships.

- The full browser with its window drawn in memory (`--ozone-platform=headless`,
  screen 1366x900, window 1280x800), never `--headless` and no
  automation switches (`--enable-automation` never ships). The one exception
  is `--disable-blink-features=AutomationControlled`: the container
  fingerprint check observed `navigator.webdriver=true` on this
  CDP-connected launch path without it, so it stays, documented as
  load-bearing rather than redundant.
- The user agent is the browser's own: headful Chromium reports its real UA
  and UA-CH, and overrides would only fight the binary. Only a product that
  reports itself Headless (`Browser.getVersion`) gets a derived
  `Chrome/<full version>` UA with Chromium and Google Chrome brands at that
  major and `Not=A?Brand` 24, platform Linux, architecture from the host; a
  mismatched invented UA is worse than an honest one. One presentation object
  per profile carries locale, zone and (only then) that UA to the tracker,
  the stream hub and command merges alike.
- Locale comes from the viewer's Studio locale (sent on the stream connect,
  normalized like `fr` to `fr-FR`) through `Emulation.setLocaleOverride` and
  `Accept-Language`; the sidecar env `POSTDOT_BROWSER_LOCALE` is the default.
  Time zone comes from the project scheduling zone (resolved in the API, cached
  briefly) through `Emulation.setTimezoneOverride`; the env
  `POSTDOT_BROWSER_TIME_ZONE` is the default. Invalid values are ignored, never
  fatal. The presentation applies on every page bind (attach, popup switch,
  return from the phone surface) and the tracker applies the profile default to
  every new page, so agent-driven pages present the same way.
- Screen, window size and device pixel ratio follow the existing panel geometry:
  the 1366x900 screen for the window, and the resized viewport override per surface.
- WebGL stays honest software rendering: there is no GPU, so Mesa
  llvmpipe may still name itself. No WebGL flags ship (the container check
  page proves a context creates with defaults); nothing fakes a renderer
  string. Fonts are unchanged (the shipped Noto and Liberation families).
- Image impact: none. No package is added; Chromium and fonts already
  ship, and the launch adds flags only, so image size and startup time stand.
  Compose gains two optional environment entries with empty defaults.

### Concurrency and budgets

| Budget           | Value                                                                                                                                                                                | Reason                                            |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------- |
| Live sessions    | 6 per installation, 2 per project, 2 per person, and room in memory (below)                                                                                                          | The container cap of 2 GB and 2 vCPU              |
| Viewers          | 3 watchers and 1 controller per session                                                                                                                                              | One encode, one buffer                            |
| Waiting sessions | 16, 30 s maximum wait, then a clear `The browser is busy` state                                                                                                                      | Never leave a person on a spinner                 |
| Tabs             | 12 per set, 3 live pages per session                                                                                                                                                 | Chromium memory, not database size                |
| Frame            | Viewport follows the panel from 800 to 1600 px wide on desktop and tablet; on the phone surface it follows the screen with mobile emulation and touch; quality 62 moving, 90 settled | Text legibility at native scale against bandwidth |
| Idle             | 5 minutes without viewers or commands closes the page and keeps the archive                                                                                                          | Existing behavior, unchanged                      |

A seventh project that asks for a browser waits in the sidecar queue. The API returns `202`
with the queue position, and the panel shows `Starting the browser, position 2`. The person
can cancel, which removes the request.

### Memory: what is kept and what sleeps (2026-12-26)

Measured with two heavy pages per person (react.dev, a GitHub repository, Wikimedia
Commons, Arabic Wikipedia), container memory, medians of three runs (six people: one run
before, two after):

| People | Before   | After    | After, tabs out of sight asleep |
| ------ | -------- | -------- | ------------------------------- |
| 1      | 502 MB   | 449 MB   | 312 MB                          |
| 3      | 1,378 MB | 1,144 MB | 823 MB                          |
| 6      | 2,620 MB | 2,118 MB | 1,500 MB                        |

- **What made the difference.** No X server, and three things Chromium keeps ready for a
  person sitting at its window: two address bar suggestion pages (about 40 MB per browser)
  and a spare renderer. Turning off extensions, sync, the GPU process, the back-forward
  cache or animations changed nothing measurable, so none of those flags ship.
- **A tab out of sight for five minutes sleeps.** Its page closes; its address, scroll
  position and session storage stay in the sidecar's memory and come back when somebody
  shows the tab. Its back history does not. A page never sleeps while it is current, holds
  typed text or a ticked box in a form, asks for a password or a code, plays sound, is
  linked to another page by `window.opener`, or does not answer; nothing sleeps while a
  person holds control. After the hourly restart only the current tab is opened.
- **Six people instead of four, with a guard.** From 80 % of the container limit, tabs
  sleep after 15 seconds and unused browsers close after one minute. Their tabs come back at
  the next command, which reports `restarted`, unless somebody signed out. If that is not enough,
  one more browser is refused as busy, so the ones in use are not killed. Six people with
  two heavy pages each peaked at 1.8 GB under the 2 GB limit, with no crash.
- **One browser per session, still.** One process shared by everybody saves about 190 MB
  more at three people. It would lose everybody's page in one crash and put every
  project's sign-ins in one process. Not worth it.
- **`chromium-headless-shell` is refused.** It is lighter (about 980 MB for three people),
  and a profile moves to it and back with its sign-ins. But X answers 403 to it on its
  sign-in page, where the full browser is served. Making it pass for something else is not
  an option, and a project account is not worth the risk.
- **No second engine for public pages.** Lightpanda, Obscura and Blood Browser were
  measured on the same day; none is ready, and a second engine costs more than it saves.

### Access control

- Project editors and owners open the panel. That is decided, not a default to revisit.
  Viewers cannot: a logged-in page is not project content and can disclose an inbox, a bank or
  a customer record. A refusal is a hidden not-found, like any inaccessible resource.
- An installation setting `Project browser access` offers `Editors and owners` (default) and
  `Owners only`. An owner narrows it when a project's login must not be shared with editors.
  It is one enumerated Labs setting, not a per-project matrix.
- Shared conversations keep the SPEC-021 exclusion: no browser tools, no browser panel. A
  shared conversation that needs a page asks a person to open it in a private conversation.
  Two people driving one page cannot be arbitrated, and a shared transcript plus a shared
  login would make attribution meaningless. Read-only shared viewing is later work, and it
  waits for a participant-level control model.
- A private conversation belongs to one person, so the panel's audience is that person.
- API keys gain `browser:read`, `browser:write` and `browser:manage` for session clear.
  None of them implies frames or control, now or later: a key never receives a frame and never
  takes control. Taking control is a person's attestation and stays human-only. There is no
  `browser:watch` capability.
- Frame data never appears in MCP, CLI, OpenAPI examples, logs, audit or error reports. The
  diagnostics page reports readiness and a session count, nothing visual.

### Audit

Append to the existing fact journal, metadata only:

| Event                      | Metadata                                                                   |
| -------------------------- | -------------------------------------------------------------------------- |
| `browser.session.opened`   | Project, session name, actor                                               |
| `browser.session.cleared`  | Project, session name, actor, reason                                       |
| `browser.navigation`       | Project, conversation, actor, origin, path, result                         |
| `browser.action`           | Project, conversation, actor, action, origin, result code, idempotency key |
| `browser.control.taken`    | Project, conversation, actor, previous actor                               |
| `browser.control.released` | Project, conversation, actor, duration                                     |
| `browser.archive.purged`   | Project, archive id, cause                                                 |

Never: frame bytes, page text, typed text, field values, selectors that contain page copy,
or a screenshot. The existing upload audit (file name, origin, time) keeps its shape. A
submit records the URL anchor the publication check already uses.

### Sharing control without races

One queue per session, one epoch, one controller:

- Every state change (take, release, resume, expiry) increments `epoch`.
- The agent's commands carry the epoch of its last `read`. A stale epoch fails with
  `STALE_CONTROL` and the tool tells the model to read the page again. A coordinate click on
  a changed origin keeps failing with `STALE_CLICK`.
- Human takeover pauses the agent immediately. The sidecar aborts an in-flight command, the
  API cancels the tool call, and queued agent commands are refused with `BROWSER_TAKEN`
  rather than replayed. The conversation shows `Assistant paused while you hold control`.
- Release resumes the agent, bumps the epoch and requires a fresh read before the next click,
  submit or type. Confirm mode still applies to an agent submit after a hand-back.
- A takeover action that submits is anchored like an agent submit, so the recorded
  publication survives a person finishing the job.
- Heartbeat every 20 s, lease 120 s, release on WebSocket close and on `pagehide`. A closed
  tab returns control in seconds, not in ten minutes.
- Two Studio tabs of the same person: the first controller wins, the second watches and sees
  `Another tab of yours has control`.

## Studio experience

### Surfaces and controls

The panel is a raised surface (`#FFFFFF` light, `#202020` dark) beside the conversation page
(`#F4F4F4` / `#171717`). The split boundary is the one structural edge the system permits.
Inside the panel, the tab strip is an inset surface (`#EDEDED` / `#252525`), the toolbar and
the page share the raised surface, and there is no border between them. Controls are icon
buttons in one 28 px row, with a hover fill and the shared focus ring. Selected state uses
`#E4E4E4` / `#323232`, never blue.

| Control                      | Icon role                                | Accessible name                         |
| ---------------------------- | ---------------------------------------- | --------------------------------------- |
| Back, forward                | arrow left, arrow right                  | Back, Forward                           |
| Reload, stop                 | refresh circle, close circle             | Reload, Stop loading                    |
| Address                      | field with the site's lock or globe mark | Address                                 |
| New tab, close tab           | plus, close                              | New tab, Close <title>                  |
| Take control, return control | cursor, hand                             | Take control, Return control            |
| Maximize, restore            | maximize square, minimize square         | Maximize browser, Restore browser       |
| Side, close                  | sidebar, close                           | Move browser to the left, Close browser |
| Panel menu                   | menu dots                                | Browser options                         |

Icon names come from the Solar Linear catalog, checked there rather than guessed. The panel
reuses `GlobalIcon`, `LockIcon` and `LockUnlockedIcon` from the current surface.

### Desktop split

The pane opens on the right of the conversation. Drag the boundary to resize between 480 px
and 70 percent of the content area, with arrow keys, Home and End when the handle has focus,
as SPEC-019 already specifies for the page pane. The browser viewport follows the pane as the
handle moves, so text stays at native scale (see Tablet and phone for the clamp and the phone
exception). Width, side and maximized state are kept per person in the browser, like the
existing page pane.

The pane has its own address, `/dashboard/projects/:projectId/browser`, under the route state
contract of SPEC-007. A bookmark or a sidebar entry opens the project's browser beside the
current page or conversation, before any Assistant turn, and a reload keeps tabs, width, side
and maximized state. A conversation pane adds `?conversation=<id>` so the link restores the
conversation's tab set rather than the project set.

```
+------------------------------------------------------------------------------------------+
| Postdot        Autumn              Search           Account                              |
+--------------------+---------------------------------------------+-----------------------+
| Overview           | Launch post                                 | Browser          [x]  |
| Compose            | You, Monday                                 | +-----+------+--+     |
| Queue              |  Write the launch post.                     | |Docs |Gmail |+ |     |
| Channels           |                                             | +-----+------+--+     |
| Media              | Assistant                                   | [<] [>] [reload] [..] |
| Assistant          |  Draft ready, blog open.                    | [ blog.example.com  ] |
| Browser            |  [Publish]                                  |                       |
|                    |                                             |      page frame       |
|                    |                                             |                       |
|                    |                                             |     (o) clicked Save  |
|                    |                                             |  Assistant saved it   |
|                    | [ Message ............... ] [>]             |                       |
+------------------------------------------------------------------------------------------+
| Assistant is browsing                                   Take control                     |
+------------------------------------------------------------------------------------------+
```

The footer strip is inside the panel, not a second toolbar: one state line on the left, one
primary control on the right. `Take control` is the only filled button in the panel, and only
while the Assistant is driving.

### Opening by itself

When a `browser_*` tool starts in the open conversation and the panel is closed, the panel
opens on the tab the Assistant is using. It never takes focus: the caret stays in the composer,
no live region interrupts typing, and the state line is the only announcement. A per-person
setting, `Open the browser when the Assistant uses it`, is on by default and lives in the panel
menu.

- A panel the person closed during the current turn stays closed until the next turn. The
  surface never fights a person who dismissed it.
- A panel open on another conversation's tab set does not swap. The conversation shows its own
  activity line, and the panel header shows a quiet activity mark with that conversation's name.
- On a phone nothing is pushed over the conversation. The composer area shows
  `Assistant is using the browser` with a `Show` action that opens the pushed view.
- Opening by itself is a layout change, not a focus change. The conversation keeps its scroll
  position, the composer keeps its caret, and with reduced motion the panel appears without a
  width transition.

### Maximized, restored, closed

`Maximize` fills the application area below the shell header and above the status strip. It
never requests operating system fullscreen. The conversation stays mounted, keeps its scroll
and keeps its draft. `Restore` returns to the split at the previous width. `Close` returns to
the conversation alone and keeps the tab records, so reopening restores the strip.

```
+------------------------------------------------------------------------------------------+
| Postdot     [ Browser                                  ] [restore] [x]                   |
+------------------------------------------------------------------------------------------+
| [Docs] [Gmail] [+]                            Assistant is browsing                      |
| [<] [>] [reload] [ https://mail.google.com/u/0/#inbox ] [Take control]                   |
+------------------------------------------------------------------------------------------+
|                                                                                          |
|                              page frame                                                  |
|                                                                                          |
|                        (o) Assistant clicked Compose                                     |
|                                                                                          |
+------------------------------------------------------------------------------------------+
```

### Tablet and phone

Between 768 and 1023 px the panel cannot split usefully, so the content area shows one
surface at a time with a segmented switch, `Conversation | Browser`, in the conversation
header. The switch keeps both surfaces mounted and preserves scroll. Below 768 px the browser
becomes a pushed full-screen view with a back link naming the conversation. Tabs collapse to
a tab menu; the toolbar keeps back, forward, reload and the address; the control strip stays
pinned at the bottom, within thumb reach.

```
+------------------------------------------------------+  +--------------------------------+
| [ Conversation | Browser ]         [max] [x]         |  | <- Launch post                 |
| [Docs] [Gmail] [+]                                   |  | [Docs v]                 [..]  |
| [<] [>] [reload] [ example.com     ]                 |  | [<] [>] [reload]               |
+------------------------------------------------------+  | [ blog.example.com    ]        |
|                                                      |  +--------------------------------+
|                  page frame                          |  |                                |
|                                                      |  |        page frame              |
+------------------------------------------------------+  |                                |
| Assistant is browsing                                |  +--------------------------------+
| [            Take control            ]               |  | Assistant is browsing          |
+------------------------------------------------------+  | [       Take control      ]    |
                                                          +--------------------------------+
```

At 768 px and above the Chromium viewport follows the panel's CSS size, clamped from 800 to
1600 px wide and 600 to 1000 px high, at a device scale of 1. Text renders at native scale, so
a split pane reads like a browser window rather than a scaled screenshot. A resize is
debounced by 150 ms, applies the new box, restarts the screencast and bumps the epoch, so an
agent click or type after a resize fails with `STALE_CONTROL` until the model reads the page
again.

A desktop or tablet pane narrower than the clamped viewport (every split under 800 px) shows
the frame scaled to fit. The pane's minimum width is 480 px so the scaled page stays readable.
There is no `Actual size` toggle: on desktop and tablet the raster is never upscaled beyond
the viewport, and on the phone surface the viewport follows the screen at native scale like a
real mobile browser, with touch events and the browser's own user agent. A tap is a click and a
one-finger drag scrolls; long-press does nothing. Because the phone viewport follows each
person's screen, the Assistant re-reads the page after a phone resize (the epoch bump above),
which keeps publish runs reproducible.

### The app

The phone app shows the same stream (2026-12-26): same socket, same messages, same fallback to one
picture a second. The rules both clients follow live in `packages/core/src/assistant-browser.ts`; the
app's side of the stream is `apps/mobile/src/lib/assistant-browser.ts`, which knows nothing of the
screen.

- It opens from the globe of a conversation, from `Show` when Assistant is browsing, and from More.
- One bar on top holds the address and the tabs; the state, its one action and the page's keys are at
  the bottom, under the thumb.
- **The keyboard opens when the page waits for text.** On the phone surface only, `state` carries
  `typing`: the kind of field that has the focus (`text`, `password`, `email`, `number`…) or null,
  read after a touch, after Enter or Tab, and after a navigation. It names a kind, never a value. The
  phone picks its keyboard from it and hides what is typed in a password. A key opens the keyboard by
  hand, for a page that draws its own text field.
- The page keeps its size under the keyboard and slides up, so opening it neither moves the layout
  nor makes the Assistant read the page again.
- The user agent is still the browser's own, so a site that chooses its layout by it sends the one for
  computers, drawn small. Two fingers enlarge the picture; a drag then moves it, and scrolls the page
  at its edge.
- What the keyboard corrects or composes reaches the page as erasing, then writing.
- A line that drops while the person has control gives it back to them when it returns within a
  minute, unless somebody took it or Assistant started to work.

A client may send a press and its release at once. The server keeps the order of a viewer's input,
because the check of a press, which finds out whether it submits, takes longer than a release.

### Empty state

```
+--------------------------------------------------+
| Browser                                     [x]  |
| +------+                                         |
| | New  |                                         |
| +------+                                         |
| [<] [>] [reload] [ https://              ]       |
|                                                  |
|   This browser runs on your Postdot server.      |
|   It stays signed in for Autumn.                 |
|                                                  |
|   [ Open a website ]                             |
|                                                  |
|   The Assistant can use it while you talk.       |
|   Take control whenever you want to type.        |
+--------------------------------------------------+
```

The address field is focused, so typing a site and pressing Enter is the first action. The
empty state also offers `Open the Assistant's last page` when the conversation has tab
records, so a returning person lands where they left.

### States

| State                          | Visible text                                                | Control        |
| ------------------------------ | ----------------------------------------------------------- | -------------- |
| Loading                        | `Starting the browser`                                      | Cancel         |
| Queued                         | `Starting the browser, position 2`                          | Cancel         |
| Live, agent idle               | `Assistant is ready`                                        | Take control   |
| Live, agent acting             | `Assistant is browsing`                                     | Take control   |
| User in control                | `You have control`                                          | Return control |
| Paused by takeover             | `Assistant paused while you hold control`                   | Return control |
| Disconnected                   | `Reconnecting`                                              | Reconnect now  |
| Server closed the page         | `The browser closed after 5 minutes idle`                   | Start browser  |
| Signed out by a person         | `This project is signed out`                                | Sign in        |
| Signed out for a scheduled run | `The project browser is signed out`                         | Sign in        |
| Busy project                   | `Another conversation in this project is using the browser` | Watch instead  |
| Limit reached                  | `The browser is busy on this server`                        | Retry          |
| Upgrade refused                | `Live view unavailable, still frames active`                | Details        |
| Access lost                    | `You no longer have access to this project`                 | Close          |
| Labs off                       | `The Assistant browser is turned off`                       | Open settings  |

Every state keeps an actionable control, names what happened in one sentence, and uses
`role="status"` for the quiet ones and `role="alert"` only for failures. Captions are polite
live-region text derived from the tool call, never from page content: `Assistant opened
blog.example.com`, `Assistant typed in the title field`, `Assistant clicked Save`, `Assistant
is waiting for your approval`.

### Agent activity and takeover

- A pointer is drawn above the page, never inside it: a 20 px ring with a 2 px core in the
  foreground role and a soft shadow, so it reads on light and dark pages without tinting the
  page.
- Before each click, type or submit, the pointer travels from its last position to the target
  over 180 ms with an ease-out curve, or 280 ms beyond 400 px. It jumps instead of traveling
  when the previous action was under 180 ms ago.
- On click, the ring pulses to 28 px and back over 240 ms while a second ring fades in place
  for 900 ms. A locator action outlines the target element with 2 px at a 6 px offset and fades
  the outline over 1.5 s.
- Typing outlines the focused field the same way, and the caption reads
  `Assistant typed in the search field`. The caption never repeats the typed text.
- Scrolling keeps the pointer at the wheel origin and captions `Assistant scrolled`. A wait
  captions `Assistant is waiting for your approval`. A navigation captions
  `Assistant opened blog.example.com`.
- Captions sit in the footer strip beside the state, one line, clipped with a tooltip, in a
  `role="status"` live region. Each is held for 2.5 s and replaced by the next action rather
  than queued.
- The pointer, the outline and the caption are drawn in the client from an `action` event that
  carries `action`, `point`, `rect` and an optional `origin`. The sidecar never draws into the
  page, so a website cannot tell whether a person is watching.
- `Take control` pauses the agent, focuses the page frame and shows the control bar. Keyboard
  and pointer events are forwarded only from the controller. `Return control` resumes the
  agent and returns focus to the button, as the current surface already does.
- Reduced motion removes the travel, the pulse and both fades. The pointer appears at the
  target, the outline appears without fading, and the caption is unchanged.

## API, MCP and CLI

One contract, three surfaces. The browser is a project resource, so the routes are project
routes, with conversation-scoped tab routes beside them.

| Method and path                                                                        | Purpose                                              | Access                                               |
| -------------------------------------------------------------------------------------- | ---------------------------------------------------- | ---------------------------------------------------- |
| `GET /api/projects/:projectId/browser`                                                 | Readiness, session state, slots, limits              | `browser:read` or editor                             |
| `POST /api/projects/:projectId/browser/sessions`                                       | Ensure or start the session                          | `browser:write` or editor                            |
| `POST /api/projects/:projectId/browser/sessions/:name/clear`                           | Sign out and purge                                   | `browser:manage` or project owner, with confirmation |
| `GET /api/projects/:projectId/browser/tabs`                                            | Project tab set                                      | `browser:read` or editor                             |
| `GET /api/assistant/conversations/:id/browser/tabs`                                    | Conversation tab set                                 | `browser:read` or owner of the conversation          |
| `POST .../browser/tabs`, `POST .../tabs/:ordinal/activate`, `DELETE .../tabs/:ordinal` | Open, activate, close                                | `browser:write`                                      |
| `POST /api/projects/:projectId/browser/control`                                        | `take`, `release`, `heartbeat`, `resume`             | editor, human only                                   |
| `GET /api/projects/:projectId/browser/stream`                                          | WebSocket upgrade                                    | editor, human only                                   |
| `POST /api/projects/:projectId/browser/input`                                          | Pointer, keys, wheel, insert-text, navigate, history | `browser:write` or controller                        |
| `POST /api/projects/:projectId/browser/actions`                                        | Agent-equivalent actions, `probeSubmit` included     | `browser:write`                                      |
| `GET /api/projects/:projectId/browser/audit`                                           | Metadata entries for the session                     | project owner                                        |

MCP gains `browser_status`, `browser_tabs`, `browser_open_tab`, `browser_close_tab`,
`browser_navigate`, `browser_back`, `browser_forward`, `browser_reload` and
`browser_sign_out`, each mapping to the same operation and the same capability.
`browser_sign_out` needs `browser:manage` and an explicit confirmation argument. The agent's
in-conversation tools keep their current names and gain `browser_switch_tab` and
`browser_hand_control`, which asks the person to take over and parks the turn. No MCP tool
returns a frame.

CLI gains `postdot browser status`, `open`, `tabs`, `tab open`, `tab close`, `navigate`,
`back`, `forward`, `reload`, `sign-out` and `audit`, against the same contract, with
`--project` and `--json` like the rest of the CLI. `postdot browser watch` does not exist:
a terminal cannot show a page and should not pretend to.

`POST /api/assistant/browser` is the still-frame fallback's transport, for a proxy that lets no
WebSocket through. It maps `profile` to the project session name and applies the role checks. Each
tab names itself in `clientId`, which the server binds to the signed-in person before it takes
control, and sends back the `leaseToken` it was given.

## Migration and compatibility

- One migration adds `project_browser_sessions`, `browser_tabs`, `browser_views`, the three
  API capabilities and the audit vocabulary. It runs on SQLite and PostgreSQL. No private
  history or channel data is rewritten.
- Existing `assistant_browser_profiles` rows are user-scoped credentials that cannot be
  attributed to one project. They are deleted, their archives purged, and the release note
  says: the browser signs out once, sign in again. Keeping them would mean one person's
  cookie jar becomes every project's.
- `assistant_channel_instructions.browser_profile` keeps its column and now names a session
  inside the project. Instructions that named a profile other than `default` create that
  named project session on first use, so scheduled publishing keeps working.
- An older binary can run against the new tables: it ignores them and its own user-scoped
  rows are gone, so the browser simply signs out. Rollback is safe because no other feature
  reads the new tables.
- OpenAPI, generated client types, MCP discovery, CLI help, the Studio catalogs (`en`, `fr`,
  `es`, `de`, `it`), the diagnostics page, the installation guide and the Assistant guide all
  ship with the surface, not after it.

## Risks

1. **A project login is a shared credential.** Any editor can read the account and act as
   it, and a removed editor may have copied cookies. Mitigation: role gate, `Owners only`
   setting, per-action audit, visible `Signed in for this project`, sign out, and no frames
   to machines. The default and the `Owners only` switch are explained in the panel and the
   docs.
2. **A page can steer the person and the model at once.** Prompt injection now has a shared
   surface: the model may act while a person watches and trusts what they see. Confirm mode,
   the untrusted-page prompt rule, egress filtering and the epoch rules stay; captions must
   describe tool calls, never page text.
3. **Resource cost on a small VPS.** Six Chromium sessions at 200 to 450 MB each, plus a
   screencast each, can exceed 2 GB and take the API down with it. Mitigation: existing
   container caps, 2 sessions per project, queue with a clear state, and a measured footprint
   in phase 1 before the panel ships.
4. **The stream may not survive real deployments.** Reverse proxies buffer, drop upgrades or
   sit behind a tunnel, and mobile networks make 1.6 MB/s feel broken. Mitigation: quality and
   frame-size adaptation, ack-based drop, the still-frame fallback, proxy recipes in the
   guide, and a diagnostics check.
5. **Persistence can be silently wrong.** A wrong key restores another project's cookies, a
   restore race loses a login, a purge leaves an archive. Mitigation: project-scoped foreign
   keys with cascade, archive ids unguessable and keyed by project, a purge job with an audit
   entry, and a test that opens two projects with two different sessions in one run.
6. **Frame data is content.** It leaves no trace by design, so a support request cannot
   replay what a person saw. Accepted: audit says what happened, not what was shown.

## Decisions (2026-12-10)

The owner set the outcome in his review of 0.4.0, and the orchestrator resolved the three
choices the first draft left open. Both are recorded here so a later review does not reopen
them by accident.

### Product direction

The owner's seven requirements. This specification implements each one.

1. **Real browser.** Panel, tabs, address bar, history, resize, maximize, restore, close. No
   dialog, no hidden controls, no named session form.
2. **Person opens it.** A `Browser` entry beside the project's navigation and a conversation
   control, both available before any Assistant turn. A new project opens the empty state. The
   panel also opens by itself when the Assistant starts using it, without taking focus from the
   composer.
3. **Split, then adapt.** Side panel on desktop, one-surface switch on tablet, pushed view on
   phone. Maximize fills the app area.
4. **Visible agent.** Pointer ring, one-line captions, one button to take over, one to hand
   back.
5. **Per project sessions.** Cookies and logins persist per project and never cross projects.
6. **Per conversation tabs.** Each conversation restores its own tabs, including after days.
7. **Labs stays.** `assistant-browser` remains an installation-level Labs switch, off by
   default. Stable availability is a later decision after measurement.

### Choices resolved

1. **Project browser access.** Editors and owners by default, with the `Owners only` switch
   available. A project's login is team state unless an owner says otherwise.
2. **Frames and control for API keys.** Never. A key may read status, act, manage tabs and
   clear a session. It never receives a frame and never takes control. A future companion app
   asks for a new decision, not a new capability value.
3. **Shared-conversation viewing.** Later work. A shared conversation has no browser panel
   until participants have their own control and attribution model.

## Implementation plan

Each step is a separate PR. Keep the Labs feature off throughout. Phase 1 is the smallest set
that already feels like a real browser; it ships after steps 1 to 4.

| PR  | Scope                                                                                                                                                                                                                                                                                                                       | Risk and dependency                                                                                                                                                                          | Acceptance proof                                                                                                                                                                                                                                                                                      |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Sidecar screencast and viewer socket: `Page.startScreencast` with `maxFramesInFlight: 1`, ack credit, `sendLastFrame`, a panel-sized viewport through `Emulation.setDeviceMetricsOverride`, size and quality from a debounced `resize`, `Input.*` forwarding, history commands, settled still, still-frame fallback, epoch. | Foundation. A wrong ack loop stalls the session or floods memory, an unclamped viewport melts a small VPS, and a resize that does not bump the epoch lets a click land on a reflowed target. | Screencast at 800, 1280 and 1600 px wide, 3 viewers with one slow link, ack loss, a debounced resize that changes the viewport and bumps the epoch (`STALE_CONTROL` until a re-read), resize mid-scroll, 10 minute soak with a live page and an idle page, measured CPU, RSS and bandwidth on 2 vCPU. |
| 2   | Project sessions: table, key scope, archive move, cascade delete, purge job, `session/clear`, audit events, channel instruction resolution.                                                                                                                                                                                 | Depends on 1 for the stream only, not for correctness. A wrong key restores the wrong project.                                                                                               | Two projects with two different sign-ins in one run, migration from a 0.4.0 database, project delete with an archive present, interrupted purge, key rotation, restore without the sidecar volume.                                                                                                    |
| 3   | Tab records: conversation and project scopes, active tab, debounced writes, caps, restore, delete with the conversation, `window.open` as a tab.                                                                                                                                                                            | Depends on 2. Losing a strip is invisible until a person returns.                                                                                                                            | Twelve tabs restored after a restart, cap eviction, a closed conversation, a deleted project, two conversations with different strips against one session.                                                                                                                                            |
| 4   | Studio panel: split view, tabs, address, history, resize, maximize, restore, close, auto-open, empty state, states table, pointer and captions, takeover, tablet and phone layouts, i18n, keyboard and screen reader.                                                                                                       | Depends on 1 to 3. This is the phase the owner judges.                                                                                                                                       | Rendered review at 1440, 1024, 768 and 390 px in both themes, viewport following a split resize, an auto-open that keeps the composer caret, keyboard only journey, screen reader pass, takeover and hand-back race, panel reopen restoring tabs, reduced motion.                                     |
| 5   | Access, limits and parity: role gate, `Owners only` setting, capabilities, queue state, OpenAPI, MCP tools, CLI commands, diagnostics, guides.                                                                                                                                                                              | Depends on 2 and 4. A capability or a queue state that leaks frames or blocks a project is a release blocker.                                                                                | Editor and viewer journey, an API key refused on the stream, queue position and cancel, MCP and CLI on the same fixtures, guide commands executed as written.                                                                                                                                         |
| 6   | Polish: second live page, tab discarding, mobile viewport emulation on phone, IME and composition, scroll momentum, audit view, Labs opt-in, release note.                                                                                                                                                                  | Depends on 4.                                                                                                                                                                                | Two live pages, a discarded and restored tab, an IME composition in a search field, a published run anchored after a human submit, the release note read against the built image.                                                                                                                     |

Measure before the owner evaluates: idle and active RSS per session, start time to first
frame, click-to-frame latency on a 50 ms link, and bytes per minute for a text page, a scroll
and a video page. Record the numbers in the phase 4 worklog, and keep the still-frame mode if
the stream cannot hold a 2 vCPU VPS.

## References

- [T3 Code built-in browser](https://github.com/pingdotgg/t3code/blob/main/docs/user/browser.md)
- [T3 Code streamed panel resize and control, public PR](https://github.com/pingdotgg/t3code/pull/33072)
- [OpenCode Desktop](https://opencode.ai/desktop)
- [OpenCode browser tab restore, public PR](https://github.com/anomalyco/opencode/pull/65067)
- [Steel live view](https://steel.dev/docs/observability/live-view)
- [Browserbase session live view](https://docs.browserbase.com/platform/browser/observability/session-live-view)
- [Browser Use](https://github.com/browser-use/browser-use) and the
  [noVNC Modal example](https://frontend.modal.com/docs/examples/computer_use_vnc)
- [Anthropic computer use demo](https://github.com/anthropics/anthropic-quickstarts/blob/main/computer-use-demo/README.md)
- [neko](https://neko.m1k1o.net/), [Kasm browser isolation](https://kasm.com/browser-isolation),
  [noVNC API](https://novnc.com/noVNC/docs/API.html)
- [Chrome DevTools Protocol Page domain](https://chromedevtools.github.io/devtools-protocol/tot/Page/)
- [Playwright CDPSession](https://playwright.dev/docs/api/class-cdpsession)
