# Browser sidecar memory (issue #394)

Measurement of the `postdot-browser` sidecar extrapolated from an
accelerated local drive. The reported failure was an OOMKill at the
documented 2Gi limit after about 12 hours of Browser panel use
(Postdot 0.5.0, arm64, Kubernetes).

## Method

- Real sidecar code in-process (`server.mjs`, `profiles.mjs`,
  `screencast.mjs`, `control.mjs`, `proxy.mjs`) on loopback, real
  Chromium (159.0.8154.58, windowed under a local X display through an
  `xvfb-run` stand-in inside a mount namespace; the shipped image uses
  Xvfb, and the local run used
  `POSTDOT_BROWSER_ALLOW_UNSANDBOXED=true`).
- The egress proxy was started with its lookup/connect/request seams
  rewriting a test host to loopback, because Chromium sends loopback
  through the proxy (`<-loopback>`) and the proxy rejects private
  destinations. Test pages were served locally: a static page, an
  animated page, and a page that opens a self-closing popup.
- Phases drove HTTP commands (`open`, `navigate`, `read`, `delete`),
  stream attach/take/release/detach cycles, popup open/close cycles
  with and without commands (panel-only navigation), a slow consumer
  that never acknowledges frames, and commands for 150 profile ids
  that are never deleted.
- Each sample records Node heapUsed after a forced GC, Node RSS, and
  the Chromium tree PSS (sum of the kernel `Pss` rollup figures) and RSS.
  Counts: 40 attach/detach cycles, 30 popup cycles by command, 21
  panel-only popup cycles, 60 navigate+read cycles, 12 s slow
  consumer, 150 stale profile ids, then delete and reopen. A second
  pre-fix run did 120 popup cycles and a 180 s watch. The after-fix
  run repeated the full drive, plus a long probe of 150 attach cycles
  and 120 popup cycles.

## Before (pre-fix headlines)

| Phase                      | Node heap after GC             | Chromium PSS         |
| -------------------------- | ------------------------------ | -------------------- |
| Boot                       | 8.4 MB                         | 0                    |
| Open live page             | 38.9 MB                        | 463 MB               |
| 40 attach/detach cycles    | 41.0 MB (+54 KB/cycle, linear) | 471-476 MB           |
| 30 popup cycles by command | 42.5 MB                        | 499 MB               |
| 21 panel-only popup cycles | 43.1 MB                        | 511-520 MB           |
| 60 navigate+read cycles    | 44.9 MB                        | 554 MB               |
| 12 s no-ack consumer       | 44.6 MB (flat)                 | 531 MB               |
| Delete, then reopen        | heap 40.4 MB                   | 0, then 460 MB fresh |

Second pre-fix run: 120 popup cycles took Node heap 38.8 to 42.8 MB
(+33 KB/cycle, linear) while Chromium PSS plateaued near 474-503 MB.
A 180 s watch of a static page stayed flat (heap 43.1 MB, PSS
494.6 MB), so continuous screencast watching by itself did not grow
either side on these pages.

## After (post-fix headlines)

| Phase                      | Node heap after GC            | Chromium PSS               |
| -------------------------- | ----------------------------- | -------------------------- |
| Open live page             | 38.9 MB                       | 343-461 MB across two runs |
| 40 attach/detach cycles    | 41.0 MB, then plateau (below) | 350-478 MB                 |
| 30 popup cycles by command | 42.3 MB                       | 493 MB                     |
| 60 navigate+read cycles    | 42.1 MB (flat)                | 511 MB                     |
| 12 s no-ack consumer       | 42.0 MB (flat)                | 520-533 MB                 |
| 150 stale profile ids      | 42.4 MB                       | unchanged                  |
| Delete, then reopen        | 40.4 MB                       | 0, then 456 MB fresh       |

Long probe after the fix: attach/detach heap went 38.8 MB (open) to
40.4 MB by cycle 10, then crept only to 41.2 MB by cycle 150, with
per-10-cycle increments shrinking toward zero. Popup cycles went
42.2 MB at cycle 10 to 44.4 MB at cycle 120 (about +20 KB/cycle,
down from +33 KB/cycle, still slowly rising).

## Reading

- One Chromium profile costs roughly 460 MB PSS on a live page before
  any growth, so four concurrent profiles approach the 2G limit on
  baseline alone. The shipped-default limit needs the sizing guidance
  added to the browser-service guide.
- Chromium PSS creeps with churn (463 MB toward 554 MB in the first
  pre-fix drive) and resets on a fresh browser (460 MB after reopen).
  On real pages the renderer heap grows far more than on these test
  pages. Profiles now recycle at one hour of age (saved first,
  skipped while leased or watched), which caps that window.
- Node-side retention was real but small per event: page close
  listeners kept dead stream sessions alive, the tracker kept every
  closed popup page in a strong map, pending popup records grew
  during panel-only use, and per-profile server maps never shrank.
  After the fix the attach slope plateaus. A residual popup slope of
  about +20 KB/cycle remains (unattributed; likely Playwright page
  lifecycle internals), which hourly profile recycling also resets.
- A stalled stream consumer no longer buffers without bound: frames
  drop (and ack Chromium) past 8 MiB unsent.

## Review round addendum

Adversarial review of the first version changed the recycle design;
the numbers above are unchanged (same drive), but the behavior they
now support is stricter:

- Recycling fires only at a quiet gap (no command, panel input, or
  delivered frame for two minutes), never inside an active task, and
  eligibility is rechecked inside the queued task. Tabs are
  snapshotted (addresses in order, current tab) and restored on
  reopen; the next command reports `restarted: true` and a watched
  panel gets a `BROWSER_RESTARTED` notice. Form input typed but not
  submitted and sessionStorage do not survive a restart.
- A watched but untouched panel (the reported 12 h case) goes quiet
  and recycles with the session rebound to the reopened profile;
  dead sockets stop protecting via ws ping/pong, and paused states
  protect. Disk cache is 32 MiB per profile (four profiles fit the
  shared 512 MiB tmpfs), and the `--disable-dev-shm-usage` flag was
  removed because both manifests size `/dev/shm` at 256 MiB.
- Closed popup records are now address snapshots, so no page object
  is retained pending a drain; the residual popup slope above is
  bounded by hourly recycling regardless.
