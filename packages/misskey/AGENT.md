# Misskey Package Guidance

This package owns Misskey REST API protocol knowledge: access token in the
JSON body (`i`), account verification via `/api/i`, note creation via
`/api/notes/create`, visibility, content warnings, and external outcome
classification. It serves Misskey and compatible servers such as Sharkey
and Firefish.

- Keep the package independent from Elysia, the database, Better Auth, Postdot
  persistence, and the web application.
- Inject fetchers in tests; never use a real Misskey access token or make a
  real provider request from the test suite.
- Never log, return, or place access tokens in provider errors or URLs.
- The server URL arrives per connection, so callers must route requests
  through Postdot's outbound fetcher: this package only validates the URL
  shape and normalizes it to its origin.
- Treat a response or exception after a note creation request may have been
  accepted as ambiguous unless Misskey explicitly proves that no note was
  created.
- Keep the Misskey note contract precise here. The application adapter owns
  project credentials, scheduling, and durable workflow semantics.
