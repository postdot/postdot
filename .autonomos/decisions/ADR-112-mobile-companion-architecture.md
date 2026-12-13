# ADR-112: Postdot ships an Expo companion app

- Status: accepted (owner, 2026-12-13)
- Scope: `apps/mobile`, its data layer, its sign-in path, and where mobile work
  sits in delivery priority
- Provenance: owner direction for the mobile architecture and performance pass
  (wave 6A), after reviewing the prototype the earlier mobile waves produced
- Related decisions: [ADR-098](ADR-098-optional-studio-and-client-authentication.md),
  [ADR-099](ADR-099-native-session-transport-qualification.md),
  [ADR-103](ADR-103-studio-experience-principles.md),
  [ADR-111](ADR-111-oauth-authorization-server.md),
  [ADR-077](ADR-077-two-validation-obligations.md)
- Related specs: [SPEC-002](../specs/SPEC-002-engineering-operating-model.md)

## Context

`apps/mobile` exists as an Expo prototype that connects to a self-hosted
installation. It is not in a store, it has no ADR or SPEC behind it, and the
owner's reading of it is honest: a hasty proof of concept rather than a product
surface.

The prototype also behaves like a proof of concept. Every tab switch unmounts a
screen and refetches its data, `App.tsx` calls `listApprovalRequests` on each of
those switches to paint the approvals badge, two requests for the same data can
run at once, and a response that arrives after the person switched project or
tab still lands in state. On a phone that reads as lag, then as a wrong screen
showing another project's queue.

The owner has settled the platform question: Expo and React Native are the
long-term mobile stack. This record stores that decision and the architecture
the prototype has to grow into. Mobile remains a low priority until Studio is
solid, so the decision does not schedule work; it removes the debate from later
passes.

## Decision

1. **Expo with React Native is the mobile stack.** One TypeScript codebase, one
   `@postdot/client` surface, and the same domain vocabulary as API, Studio and
   CLI.
2. **Mobile stays behind Studio.** Work arrives as bounded passes with a
   finished state, and no pass pulls effort from Studio's stability. A pass that
   cannot finish inside its scope waits for the next one instead of shipping
   half a flow.
3. **The app stays unpublished.** No App Store or Play Store submission until
   the owner asks for one. Expo Go and development builds remain the
   distribution paths, which keeps the review overhead and the signing keys off
   the critical path.
4. **The target architecture below is the reference.** The prototype grows into
   it one screen at a time; nothing listed there requires a rewrite of the whole
   app.

## Alternatives considered

| Option | What it would cost | Outcome |
| --- | --- | --- |
| Expo with React Native | One language, reuse of `packages/client`, the existing design tokens and the React skills already in the repository | Chosen |
| Flutter | A second language, a second toolchain, a second client written from scratch, and no reuse of the TypeScript domain surface, for a team of one maintaining four surfaces | Rejected |
| Separate Swift and Kotlin apps | Two codebases with two feature tracks, two clients written from scratch, and three times the maintenance for the same five screens | Rejected |
| PWA only, plus installing Studio's web build | Cheapest to build, but no device secure store, weaker photo library and file handling, no reliable background work, and no share target on iOS | Rejected |
| Wrapping Studio in a native web view | Reaches the store quickly and reuses the web UI, but the surface stays Studio-shaped, media and gesture handling stay browser-shaped, and the result is neither a good phone app nor a good Studio | Rejected |

PWA-only stays attractive as a stopgap: Studio in a phone browser already
covers reading the queue and approving from a desk. It does not cover the daily
driver the companion app targets, so the decision stands.

## Target production architecture

### Navigation

The prototype keeps the active tab in `useState` inside `App.tsx`. Switching a
tab unmounts the screen, drops its state and refetches. The target is a typed
navigator: a root stack with a connect route and a signed-in route, a bottom tab
navigator for queue, calendar, compose and approvals, a modal stack for the
publication sheet, and typed route params so a deep link opens one publication
instead of the queue. Expo Router is the candidate because the SDK already
ships it and it gives deep links and the Android back button from the same route
tree.

Adopting the navigator is its own pass. The cache work recorded below does not
depend on it: keys are per screen and per project, so screens can move into
routes without touching the data layer.

### Sign-in

Three interim paths exist today and all three stay until the target path lands:
an email and password session cookie in the device secure store, a personal API
key, and the in-memory web preview.

The target is OAuth Device Code Flow against the installation, with the API key
kept as the fallback for people who automate. The app shows a short code, the
person approves it in the Studio session they already have, and the app receives
a scoped token plus a rotating refresh token. This reuses the authorization
server from [ADR-111](ADR-111-oauth-authorization-server.md), whose scopes are
the API key capability names, so a phone grant carries the same ceiling as a key
and is revocable from Studio.

Device code flow wins over a browser redirect because an installation has no
registered redirect URI. Universal links need a per-installation association
file, a per-build bundle identifier, and a domain the person controls, which
does not survive self-hosting. The device flow needs none of those. The token
pair lives in SecureStore, refresh rotation is handled in one place, and a
rejected token clears the session the way a rejected API key does today.

### Generated client types

`types/postdot-client.d.ts` is hand-maintained. It exists for one reason: the
mobile typecheck must not pull `apps/api`, `packages/db` and `packages/core`
into a React Native program where Bun and Node globals collide with React Native
globals.

The target replaces it with generated declarations derived from the same route
types `packages/client` already exports, narrowed to the surface the app calls.
Until that generator exists, the contract file changes only together with the
server route it mirrors, and it stays a declaration of the surface the app uses,
not a place to invent shapes.

### Caching, deduplication and cancellation

Delivered in this pass, in `apps/mobile/src/lib/query-cache.ts` with the React
binding in `apps/mobile/src/lib/use-query.ts`:

| Concern | Rule |
| --- | --- |
| Freshness | A read answers from cache for 20 seconds; after that the screen shows the cached value and revalidates in the background |
| Deduplication | Concurrent reads of one key share one request |
| Invalidation | Every mutation marks the project's keys stale: approve, reject, publish, undo, reschedule, cancel, retry and compose |
| Scope | Keys carry the project id, and switching project, disconnecting or losing the session clears the cache |
| Cancellation | Each read owns an `AbortController`; leaving a tab, invalidating a key or clearing the cache aborts it, and an aborted response never reaches state |
| Failure | A cancellation is not an error; a timeout and a server failure still surface to the person |

TanStack Query was considered and deferred. Studio already uses it, so the
mental model is not new, but mobile would gain a provider, a devtools surface
and a second cache configuration for the five reads it performs. Revisit when
the app needs background refetch on app focus, offline persistence or infinite
queries; until then the app carries about five hundred lines of cache and
subscription code, and unit tests drive both directly. Only the React wiring
around the subscription has no rendering test.

### Notifications

The app shows notifications inside the app: pending approvals, failed
deliveries and manual publications that are due. No third-party push relay sits
in the path. Expo's push service routes payloads through a third party, which
does not fit a self-hosted installation whose owner expects media and content to
stay on their server.

The target reads the same cached approvals and publications queries while the
app is foregrounded, and subscribes to Postdot's own stream for updates instead
of polling on a timer. Direct APNs and FCM delivery from the installation is
possible later, because the server can reach those endpoints with its own
credentials, but it needs per-platform keys and a build the owner controls. It
stays out until the owner asks for background notifications.

## Delivered in this pass

- `query-cache.ts`: a zero-dependency cache with a 20 second TTL, in-flight
  deduplication, stale-while-revalidate reads, explicit invalidation, subscriber
  notification, reference-counted cancellation and project-scoped keys.
- `use-query.ts`: `QuerySubscription`, which owns one key for the screen, plus
  the hook around it. A cached answer paints immediately, a stale one
  revalidates, a read stops on unmount or key change, and a response whose
  generation or key moved on is dropped. Tests drive the subscription directly
  for the generation guard, a key change during a read, cleanup order,
  cancellation and a real failure.
- `api.ts` helpers accept an `AbortSignal` and forward it to the transport, so
  leaving a screen cancels its request instead of letting it finish.
- The approvals badge in `App.tsx` reads the same cached query as the approvals
  screen, so switching tabs paints from cache and only revalidates when the
  cached answer is stale.
- Mutation paths mark the project scope stale, so a decision on one screen
  updates the badge and the list behind it.

## Consequences

The app keeps its screens and its dependencies; the change is a data layer and
the cancellation rules around it. Mobile stops spending a request per tab
switch, a stale response can no longer paint another project's data, and the
prototype's known gaps are now written down with a target.

The costs are real. The cache is code the app owns and must test. A 20 second
window can show data that a background change made wrong; pull to refresh and
every mutation shorten that window. The navigator, the generated types, the
device flow and notifications remain undone work, and this record does not make
them smaller.

Revisit when the app adopts Expo Router, when generated client declarations
replace the contract file, when the device code flow lands, or when the owner
asks for background notifications.

## Stages

1. Prototype baseline (done): connect, queue, calendar, compose, approvals.
2. Bounded data layer (done, this pass): cached reads, deduplication,
   invalidation and cancellation.
3. Typed navigation and deep links, one route tree for the whole app.
4. Generated client declarations replacing the hand-maintained contract.
5. OAuth device code sign-in with the API key fallback, and a Studio page that
   lists and revokes phone grants.
6. In-app notifications from cached queries, then a foreground stream.
7. Store submission, only on an explicit owner decision.
