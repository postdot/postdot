# Micropub Package Guidance

This package owns Micropub API protocol knowledge: Bearer token
authentication, verification via `GET {endpoint}?q=config` (W3C Micropub
Section 3.7), entry creation via form-encoded `POST` with `h=entry`,
`content`, and an optional `name`, and external outcome classification for
Micropub and OAuth2 `error` / `error_description` responses.

- Keep the package independent from Elysia, the database, Better Auth, Postdot
  persistence, and the web application.
- Inject fetchers in tests; never use a real Micropub access token or make a
  real provider request from the test suite.
- Never log, return, or place access tokens in provider errors or URLs.
- The endpoint URL arrives per connection, so callers must route requests
  through Postdot's outbound fetcher: this package only validates the URL
  shape.
- Treat a response or exception after a create request may have been accepted
  as ambiguous unless Micropub explicitly proves that no post was created. A
  `201` or `202` response without a usable post URL is ambiguous, never a
  silent success.
- Keep the Micropub post contract precise here. The application adapter owns
  project credentials, scheduling, and durable workflow semantics.
