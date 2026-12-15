# Postdot Mobile — Design System Contract

Status: owner-accepted (2026-12-15)
Scope: `apps/mobile` (iOS, Android, Web preview)

This contract adapts Postdot Studio's visual identity (`DESIGN.md` & `ADR-103`) to native mobile ergonomics without importing web chrome or generic rounded-card templates.

## 1. Navigation & Screen Map

- **Bottom bar (3 destinations)**: `Queue`, `Calendar`, `Approvals` (with a crisp counter badge only when count > 0; `Inbox` takes slot 4 when added).
- **Compose is an action, not a tab**: a dedicated `+` button in the bottom-right thumb zone (`borderRadius: 6`) opens `/compose` as a focused modal/stack screen and pre-fills the selected date when opened from `Calendar`.
- **Top header**: official `PostdotLogo` + project switcher on the leading side (`PostdotLogo` replaces any generic `layers` icon), and a monochrome Settings button on the trailing side.
- **One job per screen**: every destination has a clear title matching its navigation label (`ADR-103 §2`).

## 2. Surfaces, Palette & Typography (100% Studio DNA)

- **Typeface**: `Host Grotesk` (shared with Studio, weights 400 / 500 / 600 / 700, `tabular-nums` for all times and counters).
- **Light surfaces**: page `#F4F4F4`, active surface `#FFFFFF`, recessed `#EDEDED`, selected `#E4E4E4`, hairline border `#E2E2E2`, ink `#1C1C1C`, muted `#666666`, primary action `#1C1C1C` (white ink), cobalt `#2457D6` (selection/focus only).
- **Dark surfaces**: page `#171717`, active surface `#202020`, recessed `#252525`, selected `#323232`, hairline border `#2E2E2E`, ink `#F4F4F4`, muted `#AAAAAA`, primary action `#F4F4F4` (`#1C1C1C` ink), cobalt `#94B5FF` (selection/focus only).
- **No decorative drop shadows**: hierarchy comes from surface luminance shifts, hairline borders (`StyleSheet.hairlineWidth`), and typography weight.

## 3. Strict Radius Scale (Anti-Slop)

- **`4px`**: thumbnails, channel avatars, filter controls, text inputs, counter badges, selected day cell, channel chips.
- **`6px`**: primary action buttons (`48–52dp`), `+` compose action button, grouped settings containers.
- **`12px`**: top corners of `BottomSheet` only.
- **Zero `999px` pills** on filters, status indicators, or buttons. **Zero `16–20px` stacked floating cards** in Queue or Calendar.

## 4. Publication Row Anatomy (Queue & Calendar Agenda)

- **Full-bleed edge-to-edge row** on `#FFFFFF` / `#202020` separated by `StyleSheet.hairlineWidth` dividers.
- **Leading**: `ChannelAvatar` (`32×32`, `4px`) with real `ProviderLogo` badge (`14×14`, `3px`).
- **Center (3 typographic tiers)**:
    1. Channel name (`12px / 500 / muted`) + tabular time (`08:30`) on trailing edge. Colored status text appears ONLY when action is needed (`Failed`, `Needs review`, `Manual`) — never a `Scheduled` pill or dot.
    2. Title or opening line (`15px / 600 / ink`, 1 line).
    3. Excerpt (`13px / 400 / muted`, 1 line), replaced by the concrete error reason in `--state-failed` when failed.
- **Trailing**: `44×44` (`4px`) thumbnail only when media is attached.
- **Attention accent**: a `3px` start-edge vertical bar ONLY on `failed`, `needs_review`, or `manual_due` rows.
- **Gestures**: tap opens `PublicationSheet`; horizontal swipe exposes 1 contextual quick action with light haptic feedback.

## 5. Calendar & Language Picker

- **Calendar**: edge-to-edge week strip anchored directly under the header (no floating card, no giant circular arrow buttons), `4px` filled square for the selected day, subtle `2px` activity bars beneath busy days, compact `Week | Month` toggle (`4px`), full-bleed agenda rows below, and a clean schedule action on empty days.
- **Language picker**: shows each language's country flag beside its native name (owner decision 2026-12-15, matching Studio).

## 6. Explicit Anti-Slop Prohibitions

- Never use `uppercase + wide letter-spacing` on section headers or labels (`DESIGN.md`).
- Never use decorative middle dots (`·`) in section titles.
- Never repeat `● Scheduled` colored-dot pills across list rows.
- Always support Light, Dark, and RTL (`ar`, `fa`, `ur`) with logical properties (`marginStart`/`paddingEnd`, `direction` on `Modal` roots).
