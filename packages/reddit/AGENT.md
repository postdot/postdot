# Reddit Package Guidance

This package owns Reddit OAuth API protocol knowledge: a direct OAuth access
token in the `Authorization: Bearer` header, verification via
`GET /api/v1/me` and `GET /r/{subreddit}/about`, submission via
`POST /api/submit` (`api_type: json`), and OAuth primitives against
`https://www.reddit.com/api/v1/access_token` with HTTP Basic client auth.

- Keep the package independent from Elysia, the database, Better Auth,
  Postdot persistence, and the web application.
- Every request to `oauth.reddit.com` and `www.reddit.com` carries a
  descriptive `User-Agent` (`postdot/<version> (https://postdot.app)`).
  Reddit blocks generic or missing User-Agent values.
- Inject fetchers in tests; never use a real Reddit token or make a real
  provider request from the test suite.
- Never log, return, or place access tokens, refresh tokens, or client
  secrets in provider errors or URLs. Provider error summaries are
  sanitized and the credential value is redacted defensively.
- The API base URL arrives per publisher options, so callers must route
  requests through Postdot's outbound fetcher: this package only validates
  the URL shape.
- The subreddit is connection data owned by the application adapter (the
  channel destination), not part of the stored secret. This package only
  normalizes and validates the name.
- Reddit answers `POST /api/submit` with HTTP 200 plus
  `{ json: { errors: [...] } }` for validation, rate limit, and flair
  failures. Parse those entries; do not treat HTTP 200 alone as success.
- Treat a response or exception after a submission request may have been
  accepted as ambiguous unless Reddit explicitly proves that no post was
  created.
- Keep the Reddit post contract precise here. The application adapter owns
  project credentials, scheduling, and durable workflow semantics.
