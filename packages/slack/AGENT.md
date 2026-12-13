# Slack Package Guidance

This package owns Slack Web API protocol knowledge: Bot User OAuth token in
the `Authorization: Bearer` header, verification via `auth.test` and
`conversations.info`, message creation via `chat.postMessage`, and external
outcome classification for Slack `{ ok: false, error }` responses.

- Keep the package independent from Elysia, the database, Better Auth, Postdot
  persistence, and the web application.
- Inject fetchers in tests; never use a real Slack bot token or make a real
  provider request from the test suite.
- Never log, return, or place bot tokens in provider errors or URLs.
- The API base URL arrives per publisher options, so callers must route
  requests through Postdot's outbound fetcher: this package only validates
  the URL shape.
- Treat a response or exception after a message creation request may have
  been accepted as ambiguous unless Slack explicitly proves that no message
  was created.
- Keep the Slack message contract precise here. The application adapter owns
  project credentials, scheduling, and durable workflow semantics.
