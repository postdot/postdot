# Lemmy Package Guidance

This package owns Lemmy API v3 protocol knowledge: Bearer JWT
authentication verified via `GET /api/v3/site` (the response must carry
`my_user.local_user_view.person`), community lookup via
`GET /api/v3/community?name={communityName}`, post creation via
`POST /api/v3/post` (title `name` up to 200 characters, Markdown `body` up
to 10,000 characters, optional `url` link and `nsfw` flag), and external
outcome classification for Lemmy `{ error }` responses.

- Keep the package independent from Elysia, the database, Better Auth, Postdot
  persistence, and the web application.
- Inject fetchers in tests; never use a real Lemmy JWT or make a real
  provider request from the test suite.
- Never log, return, or place access tokens in provider errors or URLs. The
  token travels only in the `Authorization` header.
- The installation URL arrives per connection, so callers must route requests
  through Postdot's outbound fetcher: this package only validates the URL
  shape.
- Treat a response or exception after a post creation request may have been
  accepted as ambiguous unless Lemmy explicitly proves that no post was
  created.
- Keep the Lemmy post contract precise here. The application adapter owns
  project credentials, scheduling, and durable workflow semantics.
