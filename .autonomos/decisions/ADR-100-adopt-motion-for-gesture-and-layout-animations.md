# ADR-100: Adopt Motion for Gesture and Layout Animations

- Status: Accepted
- Date: 2026-12-18
- Scope: media viewer paging and shared open, calendar drop settle, side
  sheet drag and drag-to-dismiss, assistant container reflow. Any other
  surface needs a separate owner approval.
- Supersedes: the runtime gate in [ADR-024](ADR-024-adopt-a-native-first-motion-policy.md)
  for the scoped interactions only; ADR-024 remains the default policy
  everywhere else.

## Context

[ADR-024](ADR-024-adopt-a-native-first-motion-policy.md) requires a separate
accepted decision, with route-level bundle impact, reduced-motion behavior,
keyboard/focus behavior and a performance measurement, before a third-party
animation runtime is added. Four concrete interactions demonstrated that CSS
transitions and the Web Animations API are insufficient:

1. Media viewer paging needs velocity handoff (a flick continues the drag's
   momentum), elastic constraints at gallery ends, and a shared-element open
   flight from the thumbnail rect. The hand-rolled pointer layer these
   replaced (#536) read as uncontrolled.
2. The calendar drop settle flies a clone from the drop point into the
   measured slot on a spring, then hands off to the in-flow chip in the same
   frame.
3. The side sheet dismisses on a distance/velocity decision with elastic
   follow during the drag and a spring settle-back, which CSS transitions
   cannot express; its enter and exit keep the previous CSS slide and fade
   because fast-tap and navigation flows depend on that exact geometry.
4. The assistant container must grow with an arriving message (layout
   reflow), which CSS cannot express without hand-animated heights.

The owner reviewed Motion prototypes of these four interactions and approved
adopting Motion for them on 2026-12-18.

## Decision

Adopt **Motion** (motion.dev, `motion/react` 12.x) for the four scoped
interactions, under these rules:

1. **Lazy loading.** Components use `m` from the light `motion/react-m` entry
   inside `LazyMotion`; the `domMax` features load through a wrapper module
   that is only dynamically imported, so the feature bundle splits into its
   own async chunk. Surfaces that gesture immediately prefetch the feature
   chunk on mount and gate first flights on `useMotionFeaturesReady`, so a
   cold chunk degrades to a plain open instead of a stranded ghost.
2. **Measured bundle cost** (gzip, `bun run measure:footprint` on the full
   branch against origin/main 0f2a66282): entry closure +88 B, queue closure
   +64 B, overview closure +908 B. The queue static-closure budget rises by
   exactly the measured +64 B and no other budget moves. The async domMax
   feature chunk (≈28 kB gzip) loads after first paint and is not part of the
   initial closures. domAnimation was measured too: drag and layout live in
   domMax only, so domMax is required for the scoped interactions.
3. **Reduced motion.** Every spring collapses to an instant step under
   `prefers-reduced-motion: reduce` (centralized in
   `packages/ui/src/motion/springs.ts`); shared flights are skipped; layout
   animations take duration 0; drag release decisions are unchanged, so the
   interaction never depends on motion to be usable.
4. **Keyboard and focus.** Buttons, arrow keys and thumbnail selection keep
   working exactly as before; drag is never the only path to any action.
   Focus handling stays with the underlying Base UI primitives; Motion only
   drives transforms and layout projection.
5. **No scale pop effects.** Motion follows spatial logic: things travel from
   where they are to where they go (drop point to slot, edge to rest,
   thumbnail to viewer).
6. **Scope limit.** These four interactions are the accepted scope. Adding
   Motion to any other surface requires a separate owner approval; ADR-024's
   native-first policy keeps governing everything else, including the existing
   CSS toast system, which is not replaced.

## Alternatives considered

1. **CSS transitions and keyframes only**: cannot express velocity handoff,
   shared-element flights measured from live rects, or layout reflow without
   hand-animated heights; the hand-rolled gesture layer (#536) demonstrated
   the control problems this causes.
2. **Web Animations API directly**: no spring physics, no layout projection,
   no gesture arena; the same hand-rolled complexity as option 1.
3. **GSAP**: heavier runtime, no layout projection story, and no advantage for
   the scoped interactions over Motion's `layout`/`layoutId` model.
4. **Motion with domAnimation instead of domMax**: measured ≈14 kB gzip
   smaller async chunk, but drag and layout animations live in domMax only,
   so four of the scoped interactions would not work.

## Consequences

- `motion` becomes a dependency of `packages/ui`, exported through
  `@postdot/ui/motion` and `@postdot/ui/motion/prefetch` so surfaces never
  import the heavy entry directly.
- The queue static-closure budget carries the measured +64 B gzip; entry and
  overview stay within their existing budgets.
- Reduced-motion behavior is centralized and tested through the shared springs
  module rather than repeated per component.
- Future animation requests default back to ADR-024: CSS first, Web Animations
  API second, and a new accepted decision before any further runtime scope.
