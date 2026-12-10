# Postdot mobile app (Expo prototype, phase 1)

An Expo prototype of the Postdot companion app for a self-hosted installation.
It talks only to a Postdot server you connect to, and it is not submitted to
any app store. Phase 1 covers the daily driver work: connect, check the queue
and calendar, compose a post with photos, and decide approvals.

Screens:

- **Connect**: server address check, sign-in, project choice, plus language
  and theme settings.
- **Queue**: publications grouped into needs attention, upcoming and published.
- **Calendar**: month view with scheduled work and an unscheduled list.
- **Compose**: plain text post to selected channels, with photo library pickup
  and upload.
- **Approvals**: pending approval requests with approve at the proposed time,
  publish now, or reject with a note.

## Try it with Expo Go

You need Bun (the repo toolchain) and the Expo Go app on your phone.

1. Install the workspace from the repository root: `bun install`
2. Start a local Postdot server. From the repository root run
   `bun run --cwd apps/api dev`. The server listens on port 3000 unless the
   `PORT` environment variable says otherwise.
3. Start the app: `bun run --cwd apps/mobile start`
4. Scan the QR code in the terminal with Expo Go. Keep the phone and the
   computer on the same Wi-Fi network.
5. In the app, enter the server address as
   `http://<your-computer-LAN-address>:3000`, for example
   `http://192.168.1.20:3000`. The app checks that the address answers as a
   Postdot installation before it offers sign-in. Plain http on a private
   network works for local trying; the app notes when a public address is not
   using https.

To stop the dev server, press Ctrl+C in its terminal.

## Sign-in (interim auth)

There is no OAuth sign-in in this prototype. Two interim options connect the
app to your installation:

- **Email and password**: the app signs in to the server session and keeps the
  session cookie in the device secure store (SecureStore on iOS and Android).
- **Personal API key**: create a key in Studio under Settings and paste it in
  the app. The key needs all five capabilities the app uses: project read,
  publication manage, publication approve, publication dispatch and media
  manage. The app validates a stored key at startup and clears it when the
  server rejects it.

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

## Certificates (TLS trust step)

If your server uses https with a private certificate authority, the device
must trust that authority before the app can connect. Install or trust the
authority on the device first, then enter the server address. Certificate
failures get their own message in the app, separate from a server that does
not answer, so you can tell a trust problem from a network problem.

## Development

From this directory:

- `bun run typecheck`: TypeScript check
- `bun test src`: unit tests for the API helpers, queue grouping and server
  address handling
- `bun run lint`: oxlint with warnings denied
- `bun run format`: oxfmt check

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
submission, and no OAuth sign-in yet. Screenshots of the real device flow need
a desktop browser or phone renders, which follow-up work records separately.

Third-party notices for the mobile dependencies are tracked separately from
the server notices, in `licenses/JavaScript-mobile-dependencies.LICENSE` at
the repository root: run `bun run notices --mobile` from the repository root
to regenerate that file (verbatim upstream texts, like the server notices).
The default notices run covers the shipped server workspaces only, so Expo
and React Native never enter the server closure.
