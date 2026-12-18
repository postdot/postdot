# Matrix Package Guidance

This package owns Matrix Client-Server API protocol knowledge: access token
in the `Authorization: Bearer` header, verification via `whoami`, the
account's `m.room.member` membership state, the `m.room.encryption` state,
and room name state, message sending via a `PUT` to
`send/m.room.message/{txnId}`, and external outcome classification for Matrix
`errcode` responses.

- Keep the package independent from Elysia, the database, Better Auth, Postdot
  persistence, and the web application.
- Inject fetchers in tests; never use a real Matrix access token or make a
  real provider request from the test suite.
- Never log, return, or place access tokens in provider errors or URLs.
- The homeserver URL arrives per connection, so callers must route requests
  through Postdot's outbound fetcher: this package only validates the URL
  shape and normalizes it to its origin.
- Treat a response or exception after a message send request may have been
  accepted as ambiguous unless Matrix explicitly proves that no message was
  created. The transaction ID lets Matrix deduplicate a repeated send.
- Keep the Matrix message contract precise here. The application adapter owns
  project credentials, scheduling, and durable workflow semantics.
