# ADR-114: Mobile navigation moves to Expo Router; Android is the first store target

- Status: accepted (owner direction, 2026-12-14)
- Scope: `apps/mobile` navigation, identifiers, and the store-stage target
- Provenance: follow-up to [ADR-112](ADR-112-mobile-companion-architecture.md)
  stage 3, recorded with the bootstrap pass that delivered it
- Related decisions: [ADR-112](ADR-112-mobile-companion-architecture.md),
  [ADR-103](ADR-103-studio-experience-principles.md)

## Context

ADR-112 named stage 3 as typed navigation with deep links, with Expo Router as
the candidate, and stage 7 as store submission on an explicit owner decision.
The prototype kept the active tab in `useState` inside `App.tsx`, unmounted
screens on tab switch, and presented settings as a modal inside the shell.

The owner bootstrap direction for this pass settled two open points:
navigation moves to Expo Router now, and Android (Google Play) is the first
store target while the codebase stays iOS-ready. The app stays unpublished
until the owner opens the store stage, exactly as ADR-112 decided.

## Decision

1. **Expo Router owns navigation.** The entry point is `expo-router/entry`
   and routes live in `apps/mobile/src/app/`: `connect`, a `(tabs)` group
   (queue at `/`, calendar, compose, approvals; the tabs layout owns the
   redirect to connect while signed out), and
   `settings` as a modal stack route. The shell header with the project
   switcher context and the approvals badge moved into the tabs layout, and
   the settings modal content became `SettingsScreen`. Screens, the data
   layer and the theme system are unchanged; routes render the existing
   screen components. Tabs stay mounted, so switching no longer refetches,
   and the Android back button plus deep links follow the route tree.
2. **Android first, iOS-ready.** Google Play is the first store target when
   the owner opens stage 7. The application identifiers changed before any
   publication: Android package and iOS bundle identifier are now
   `app.postdot.mobile` (previously `org.postdot.mobile`). Nothing was ever
   submitted under the old identifier, so the rename is free.
3. **NativeWind and TanStack Query are not adopted in this pass.** The
   bootstrap brief proposed both. Styling stays on `theme.ts`, which already
   mirrors the DESIGN.md tokens for light and dark; a second styling system
   would dual-source the same tokens. Data stays on the cache ADR-112
   delivered, whose deferral rationale (no background refetch, offline
   persistence or infinite queries yet) still holds. Both are revisit items,
   not rejections forever.
4. **Metro is pinned by root override.** The root `image-size` override
   (v2) breaks Metro 0.83.3's asset dimension call, which passes a file
   path where v2 expects bytes; Expo Router's bundled PNG assets exposed
   it. The root override `metro@0.83.3: 0.83.8` moves the mobile bundler
   to the patch release that parses dimensions internally. Metro is used
   only by the mobile workspace, so the blast radius stays there.

## Consequences

Deep links open a route instead of the queue, tabs keep their state, and
settings is reachable from the back button. The cost is the router
dependency train (expo-router, react-native-screens, expo-linking) inside
the mobile workspace only; the server image already excludes it.

The generated-client-types stage (ADR-112 stage 4), the device code flow
(stage 5) and in-app notifications (stage 6) remain undone and unchanged.

## Stages

1. Typed navigation and deep links (done, this pass): Expo Router routes.
2. Store identifiers aligned on `app.postdot.mobile` (done, this pass).
3. ADR-112 stages 4 to 6 unchanged; store submission still waits for an
   explicit owner decision, Android first.
