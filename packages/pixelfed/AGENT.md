# Pixelfed Package Guidance

This package owns Pixelfed REST API protocol knowledge: the Bearer access token,
account verification via `/api/v1/accounts/verify_credentials`, media upload via
`POST /api/v1/media`, status creation via `POST /api/v1/statuses`, visibility,
content warnings, and external outcome classification. It serves Pixelfed and
Mastodon-compatible photo servers.

- Keep the package independent from Elysia, the database, Better Auth, Postdot
  persistence, and the web application.
- Inject fetchers in tests; never use a real Pixelfed access token or make a real
  provider request from the test suite.
- Never log, return, or place access tokens in provider errors or URLs.
- The installation URL arrives per connection, so callers must route requests
  through Postdot's outbound fetcher: this package only validates the URL shape
  and normalizes it to its origin. It rejects HTTPS-less origins, embedded
  credentials, non-root paths, and link-local or cloud metadata hosts that could
  redirect an upload into infrastructure.
- Pixelfed requires at least one uploaded media attachment per status, so the
  worker uploads media before it creates the post and checkpoints each upload on
  its delivery record.
- Treat a response or exception after a status creation request may have been
  accepted as ambiguous unless Pixelfed explicitly proves that no status was
  created.
- Keep the Pixelfed status contract precise here. The application adapter owns
  project credentials, scheduling, and durable workflow semantics.
