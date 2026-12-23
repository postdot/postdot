# Postdot mobile app (Expo prototype, phase 1)

An Expo prototype of the Postdot companion app for a self-hosted installation.
It talks only to a Postdot server you connect to, and it is not submitted to
any app store. Phase 1 covers the daily driver work: connect, check the queue
and calendar, compose a post with photos, and decide approvals.

Expo with React Native is the long-term mobile stack, and mobile stays behind
Studio in priority. The decision, the alternatives, and the target production
architecture are recorded in
[ADR-112](../../.autonomos/decisions/ADR-112-mobile-companion-architecture.md);
navigation now runs on Expo Router and Android is the first store target
([ADR-114](../../.autonomos/decisions/ADR-114-expo-router-and-android-first.md)).
The application id is `app.postdot.mobile` on both platforms.

Screens:

- **Connect**: server address check, sign-in, project choice, plus language
  and theme settings.
- **Queue**, **Calendar**, **Inbox**, **Performance** and **Approvals** are the
  five tabs. A row of the first two opens the publication sheet; approvals
  can be granted at the proposed time, published now, or rejected with a note.
- **Publication sheet**: the full channel text with copy, media, delivery mode
  and schedule, comments, assignee, repetition, plus the actions the state
  allows: mark a manual post as published, undo that record, reschedule,
  cancel, and retry a failed automatic delivery.
- **Compose**: a post for the selected channels, with photos or project media,
  tags and a schedule. A draft stays on the phone until it is sent.
- **Search**, **Media**, **Trash** and the shared **Assistant** open from the
  top bar.

When the server does not answer, the app keeps showing what it last loaded and
says so.

## Try it with Expo Go

You need Bun (the repo toolchain) and the Expo Go app on your phone.

1. Install the workspace from the repository root: `bun install`
2. Start a local Postdot server. From the repository root run
   `bun run --cwd apps/api dev`. The server listens on port 3000 unless the
   `PORT` environment variable says otherwise.
3. Start the app: `bun run --cwd apps/mobile start`
4. Scan the QR code in the terminal with Expo Go. Keep the phone and the
   computer on the same Wi-Fi network.
5. In the app, enter the server address. A bare host such as
   `postdot.example.com` uses https. For a local trying server, type the
   scheme yourself, for example `http://192.168.1.20:3000`: plain http is
   accepted only for loopback, private-network, and `.local` addresses, the
   app warns before sign-in that the connection is not encrypted, and plain
   http for a public address is refused. The app checks that the address
   answers as a Postdot installation before it offers sign-in.

To stop the dev server, press Ctrl+C in its terminal.

## Sign-in (interim auth)

There is no OAuth sign-in in this prototype. Two interim options connect the
app to your installation:

- **Email and password**: the app signs in to the server session and keeps the
  session cookie in the device secure store (SecureStore on iOS and Android).
- **Personal API key**: create a key in Studio under Settings and paste it in
  the app. The key needs project read, publication manage, publication approve,
  publication dispatch and media manage; publication delete and permanently
  delete as well to restore posts from the trash or empty it. The app validates a stored key at startup and clears it when the
  server rejects it. Any later request the server answers with 401 ends the
  session the same way: the stored secret is cleared and the app returns to
  sign-in. Requests time out after 20 seconds (2 minutes for photo uploads)
  and say so instead of hanging.

Some native runtimes do not expose the sign-in cookie to the app. When that
happens the app says so and offers the API key path instead. Sign-in through
an identity provider arrives with the server OAuth work, after this prototype.

## Web preview (development only)

Run `bun run --cwd apps/mobile web` for a browser preview, or export a static
build with `bunx expo export --platform web` from this directory. The web
target is for development only: the app never persists credentials on web.
Sign-in details live in memory for the page session only, and the connect
screen shows a visible note saying so. Native iOS and Android keep using the
device secure store (SecureStore).

One web preview limit: browser image requests cannot carry the session
cookie or API key headers the native image component sends, so media
thumbnails in the publication sheet cannot load in the browser preview.
The sheet shows a media icon in their place there. On iOS and Android the
thumbnails load with the signed-in headers as on native.

## Cleartext (plain http) rules

The app config matches the address rules above. On iOS, `app.json` permits
local networking only (`NSAllowsLocalNetworking`) and keeps arbitrary
cleartext loads off. On Android a config cannot name an address range, so
`plugins/withLocalNetworkHttp` lets the app use http and `server-url.ts`
accepts it for loopback, private and `.local` addresses only.

<!-- cspell:ignore gradlew -->

## Release build

`.github/workflows/android.yml` builds the APK attached to each GitHub release.
The app takes the version of the release (`app.config.js`), and
`plugins/withReleaseSigning` signs it with the key named by
`POSTDOT_ANDROID_KEYSTORE`, or with the debug key when there is none. Android
only updates an installed app with an APK signed by the same key, so that key
must never change or be lost.

To build one here, with a JDK 17 and the Android SDK:

```sh
CI=1 bunx expo prebuild --platform android --no-install
git checkout package.json # prebuild rewrites its scripts
cd android && ./gradlew assembleRelease -PreactNativeArchitectures=x86_64
```

## Certificates (TLS trust step)

If your server uses https with a private certificate authority, the device
must trust that authority before the app can connect. Install or trust the
authority on the device first, then enter the server address. Certificate
failures get their own message in the app, separate from a server that does
not answer, so you can tell a trust problem from a network problem.

## Data layer

Screens read through `src/lib/query-cache.ts`, bound to React by
`src/lib/use-query.ts`. The cache is in memory, has no dependency, and follows
five rules:

- **One answer per key.** A read paints from cache for 20 seconds. After that
  the screen keeps the old value and revalidates behind it.
- **One request per key.** Two screens reading the same key share the running
  request; the approvals badge and the approvals screen do this on purpose.
- **Writes invalidate the project.** Approve, reject, publish, undo,
  reschedule, cancel, retry and compose mark every key of that project stale,
  so the queue, the calendar and the badge ask again.
- **Leaving ends the work.** Each read carries an `AbortSignal` down to the
  request. Switching tab or closing the sheet aborts it, and an aborted
  response never reaches state.
- **A scope change clears everything.** Switching project, disconnecting or
  losing the session drops the cache, so nothing from the previous scope can
  paint the next one.

Keys are project scoped (`queryKeys` in the cache module). A screen with a
different project therefore cannot read the previous project's answer, even if
its request is still running. A cancellation is not an error; a timeout and a
server failure still surface to the person.

## Development

From this directory:

- `bun run typecheck`: TypeScript check
- `bun test src`: unit tests for the API helpers, queue grouping, server
  address handling and the query cache
- `bun run lint`: bun lint with warnings denied
- `bun run format`: bun fmt check

App and test types are split: `tsconfig.json` typechecks the app without Bun
globals, and `tsconfig.test.json` adds them for the unit tests only. The
typecheck script runs both programs.

One setup detail: `tsconfig.json` maps `@postdot/client` to
`types/postdot-client.d.ts`, a mobile-side type contract for the client
surface this app calls. This keeps the React Native typecheck from pulling
server sources (apps/api, packages/db) into the mobile program, where Bun and
Node globals conflict with React Native globals, and it keeps the mobile
typecheck fast. Metro does not read tsconfig paths, so bundling still uses the
real `packages/client` entry at runtime. The web app keeps the full
server-derived client types. Replace the contract file with generated client
declarations when the mobile app graduates from prototype.

## Scope limits

Phase 1 only. There are no push notifications, no offline queue, no store
submission, and no OAuth sign-in yet. Navigation is file-based Expo Router
routes under `src/app/` (connect, the three tabs, compose as its own stack
route, and settings as a modal route), so tabs keep their state and deep links
open a route directly. Composing is an action reached from the queue, the
calendar or its floating control, so it never takes a tab slot.
Screenshots of the real device flow need
a desktop browser or phone renders, which follow-up work records separately.

Third-party notices for the mobile dependencies are tracked separately from
the server notices, in `licenses/JavaScript-mobile-dependencies.LICENSE` at
the repository root: run `bun run notices --mobile` from the repository root
to regenerate that file (verbatim upstream texts, like the server notices).
The default notices run covers the shipped server workspaces only, so Expo
and React Native never enter the server closure.
