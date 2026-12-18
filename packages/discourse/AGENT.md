# Discourse Package Guidance

This package owns Discourse API protocol knowledge: `Api-Key` and
`Api-Username` header authentication, verification via
`GET /session/scopes.json` (whitelisted for granular keys, unlike
`/session/current.json`) and the optional `GET /c/{id}/show.json` category
lookup, topic creation via `POST /posts.json` with a Markdown `raw` body, and
external outcome classification for Discourse `error_type` responses.

- Keep the package independent from Elysia, the database, Better Auth, Postdot
  persistence, and the web application.
- Inject fetchers in tests; never use a real Discourse API key or make a real
  provider request from the test suite.
- Never log, return, or place API keys, usernames, or category IDs in provider
  errors or URLs beyond the documented category lookup path.
- The site URL arrives per connection, so callers must route requests through
  Postdot's outbound fetcher: this package only validates the URL shape.
- Treat a response or exception after a post creation request may have been
  accepted as ambiguous unless Discourse explicitly proves that no post was
  created.
- Keep the Discourse post contract precise here. The application adapter owns
  project credentials, scheduling, and durable workflow semantics.
