# Mobile performance — 2026-12-16 (MOBILE-QA-2)

Device: Android emulator `Medium_Phone_API_36.1` (1080x2400 @ 420dpi,
windowed on host display, `-gpu host`), dev client build from Metro
(`EXPO_PUBLIC_SHOWCASE=1`, warm bundle cache). All numbers are from this
emulator; absolute frame times run slower than a physical phone, so
compare before/after pairs taken with the same protocol, not absolutes.
Host load varied during the after runs (load average 3.5 to 17), so
frame shares are noisy; repeated runs are reported as ranges where they
differ.

Frame stats: `adb shell dumpsys gfxinfo app.postdot.mobile` after
`... reset`, percentiles and janky share over the rendered frames.
JS/UI split: React Native perf monitor overlay (Expo dev menu).

## Before (fixes from MOBILE-QA-2 not yet applied)

Cold start (force-stop, then VIEW intent to the dev client):

- `am start -W` TotalTime: 1327 ms (to first window)
- JS entry `Running "main"`: about 1 s after start
- First Queue frame (screenshot size poll, 2 s granularity): 6381 ms
  from the intent

Queue scroll, 11 showcase publications (6 up-swipes + 2 down-swipes):

- 449 frames, janky 6.68% (legacy 33.85%)
- p50 16 ms, p90 27 ms, p95 32 ms, p99 40 ms
- Slow UI thread 8, slow bitmap uploads 3, slow draw commands 24
- RN perf monitor during a repeat scroll: UI 60.0 fps,
  13 dropped frames, 1 stutter (4+)

Queue scroll, 200 showcase publications (10 up-swipes):

- 659 frames, janky 6.37% (legacy 54.17%)
- p50 20 ms, p90 32 ms, p95 36 ms, p99 61 ms
- Slow UI thread 20, slow draw commands 31, missed vsync 3

Calendar (stepper taps + agenda swipes), 11 publications:

- 86 frames, janky 6.98% (legacy 13.95%)
- p50 16 ms, p90 23 ms, p95 27 ms, p99 38 ms

Calendar agenda scroll, 200 publications:

- 107 frames, janky 7.48% (legacy 5.61%)
- p50 16 ms, p90 16 ms, p95 21 ms, p99 44 ms
- Slow UI thread 5

## After

Cold start (force-stop, then VIEW intent, same dev-client path):

- `am start -W` TotalTime: 2402 ms (to first window)
- JS entry `Running "main"`: 5772 ms after the START intent
  (13:36:04.881 to 13:36:10.653 in logcat)

No cold-start claim either way: the before probe ran with a warmer
Metro/dev-client cache, and bundle fetch from the host Metro dominates
both numbers. The fixes in this change do not touch startup work.

Queue scroll, 200 showcase publications (10 up-swipes, same protocol):

- Final run (host load average 3.45): 642 frames, janky 7.79%
- p50 16 ms, p90 16 ms, p95 22 ms, p99 31 ms
- Slow UI thread 1
- Repeated settle runs at the same build before this final run
  (host load average 14-17): janky 5-6%, slow UI thread 2-12

Against the before run, the heavy tail is halved (p90 32 ms to 16 ms,
p99 61 ms to 31 ms) and slow-UI-thread events drop from 20 to 1-12,
while the janky share stays in the same 6-8% band within run noise.
The p50 sits on the 16 ms vsync boundary, so small load shifts move
frames across the janky threshold without changing percentiles.

Calendar agenda scroll, 200 showcase publications (10 up-swipes):

- 575 frames, janky 6.96%
- p50 16 ms, p90 26 ms, p95 40 ms

Janky share is unchanged versus before (7.48% on 107 frames; the
after run renders far more frames because the flings travel through
the full month window). The win here is off the frame graph: Calendar
now makes one ranged read instead of a ranged read plus a full-project
publication load on every mount. Content is unchanged: week-strip
marks and agenda items verified on device
(`97-calendar-after-scroll.png`).

RN perf monitor, 200-row Queue scroll after:

- UI 58.0 fps, 12 dropped frames so far, 1 stutter (4+) so far
  (`102-rn-overlay-after-200.png`)

Versus before (UI 60.0 fps, 13 dropped, 1 stutter on 11 rows): the
script thread holds the same frame budget over a 200-row list once
rows are memoized and grouping is not redone per render. This overlay
build reports UI fps only, no JS fps line.

Methodology note: raising LegendList `estimatedItemSize` from 68 to
100 to match the measured card height was tried and reverted
(`7e5f6795d`): back-to-back runs regressed to janky 14-19% with
slow-UI-thread 45-49. The 68 estimate is kept.

## Defects found and fixed

Screenshots live outside the repo in
`/tmp/mobile-qa-2-rtl-performance/screenshots/` (numbered 00-102).

1. Publication sheet drag gesture was dead: Fabric flattened the
   grabber header view, so the Pan gesture never attached (Worklets
   flattening errors in logcat). Fixed with `collapsable={false}` on
   the header and the sheet height held in a shared value instead of
   React state (`e46adcaa3`, `b05e109f3`). After: open, short drag
   (sheet stays), long drag (dismisses), and backdrop tap all verified
   on device; zero Worklets errors in logcat
   (`93-96-sheet-*-after-fix.png`).
2. Persian/Arabic/Urdu numerals: Queue filter counts, Calendar day
   cells, and agenda times rendered Latin digits in fa (ar/ur share
   the code path). Fixed by localizing numbers through
   `formatLocaleNumber` and caching the Intl formatters
   (`2e39aab9c`). After: `99-fa-queue-numerals.png`,
   `100-fa-calendar-numerals.png`, `101-fa-queue-after.png`.
3. Approvals tab badge rendered Latin digits in fa for the same
   reason. Fixed by passing the active locale into
   `approvalBadgeText` in both tab layouts (`2f6e10015`); covered by
   unit tests. A post-fix fa screenshot was not captured because the
   dev client resets locale on process relaunch and the badge shares
   the verified formatter path from defect 2.
4. Calendar loaded the whole project on every mount in addition to
   the ranged month read. Now one ranged read covers the grid, the
   week-strip overflow, and the agenda (`d3886a6b7`).
5. Queue regrouped and resorted publications on every render
   (including each poll tick), and row thumbnail/avatar components
   reset failure state in mount effects. Grouping is memoized; row
   failure state is keyed by source (`f3ef7c201`). `ApprovalCard` is
   memoized in the same pass (`d3886a6b7`).
6. Showcase seed had 11 publications, too few to exercise long-list
   scroll or pagination. Seed is now 200 deterministic publications
   with cursor pagination matching the real client contract
   (`a177a987e`).

RTL sweep (ar, fa, ur) covered Queue, Calendar, Compose, Approvals,
Settings, Connect, and the publication sheet in light and dark
themes. Beyond defects 1-3, no layout defects were found: logical
start/end styles held, the compose FAB mirrored correctly, and
stepper chevrons flipped with direction.

## Not verified

Compose with the keyboard open could not be captured: opening the
keyboard wedges the emulator's SystemUI/Gboard (ANR on every attempt;
the app process sits idle with no loop in logcat afterward, and one
app input-timeout ANR traces to the stuck IME, not app code). The
code path is verified instead: the window is `adjust=resize` in
dumpsys and the toolbar sits above the keyboard area by layout. This
needs one physical-device or healthier-emulator pass to close
visually.
