# ADR-116: Adopt Motion for Gesture and Layout Animations

- Status: Accepted
- Date: 2026-12-18
- Scope: media viewer paging and shared open, calendar drop settle, side
  sheet drag and drag-to-dismiss, assistant container reflow, queue row
  exit and undo return, queue status word roll, composer channel chip
  enter and exit. Any other surface needs a separate owner approval.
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

A second demo round the same day added three interactions under the same
rules, which the owner approved after judging the revised prototypes: the
queue row exit (a removed row travels toward its menu, the list closes
under a spring, and the undo re-enters the row from the right), the queue
status word roll (the status word rolls into its slot when the state
changes, with no scale), and the composer channel chips (a selected chip
slides in from the edge the row grows toward and slides back out on
removal, with a short per-chip stagger when a set is applied at once).
The same round hardened the calendar drop settle against interrupted
gestures: a pointercancel, window blur, Escape or a second drag during the
settle spring could leave a chip with a residual transform or a hidden
opacity, so every gesture path now finishes or cancels the settle and
restores the laid-out slot, proven by a randomized 50-gesture browser
stress test.

## Decision

Adopt **Motion** (motion.dev, `motion/react` 12.x) for the scoped
interactions, under these rules:

1. **Lazy loading.** Components use `m` from the light `motion/react-m` entry
   inside `LazyMotion`; the `domMax` features load through a wrapper module
   that is only dynamically imported, so the feature bundle splits into its
   own async chunk. Surfaces that gesture immediately prefetch the feature
   chunk on mount and gate first flights on `useMotionFeaturesReady`, so a
   cold chunk degrades to a plain open instead of a stranded ghost. Surfaces
   that need `AnimatePresence` take it from the wrapper, which re-exports it
   from the full entry; that slice is part of the measured route-closure cost
   below, never of the entry closure.
2. **Measured bundle cost** (gzip, `bun run measure:footprint` on the full
   branch against origin/main built the same way). First round: entry closure
   +126 B, queue closure +210 B, overview closure +1024 B; the queue
   static-closure budget rose by exactly that +210 B and no other budget
   moved. Second round (queue row exit, status word roll, channel chips,
   drop-settle hardening), measured against origin/main c23629137: entry
   +129 B, queue +19,279 B, overview +1,133 B, all within the existing
   budgets, so no budget constant moves. The queue delta is the row-motion
   runtime slice (the `m` factory machinery and AnimatePresence live in the
   queue route closure, which keeps ≈53 kB of headroom); the spring configs
   read the reduced-motion media query directly instead of importing the
   runtime, and the status word roll loads through React.lazy with the plain
   status text as its fallback, so AnimatePresence stays out of the static
   overview closure. The async domMax feature chunk (≈28 kB gzip) loads after
   first paint and is not part of the initial closures. domAnimation was
   measured too: drag and layout live in domMax only, so domMax is required
   for the scoped interactions.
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
6. **Scope limit.** The seven interactions named in the scope line are the
   accepted scope. Adding Motion to any other surface requires a separate
   owner approval; ADR-024's native-first policy keeps governing everything
   else, including the existing CSS toast system, which is not replaced.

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
  `@postdot/ui/motion`, `@postdot/ui/motion/prefetch` and
  `@postdot/ui/motion/springs` so surfaces never import the heavy entry
  directly.
- The queue static-closure budget carries the first round's measured +210 B
  gzip; the second round's +19,279 B queue delta stays within the existing
  budget headroom, and entry and overview stay within their existing budgets.
- Reduced-motion behavior is centralized and tested through the shared springs
  module rather than repeated per component.
- Future animation requests default back to ADR-024: CSS first, Web Animations
  API second, and a new accepted decision before any further runtime scope.
