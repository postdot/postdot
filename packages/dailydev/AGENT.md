# daily.dev Package Guidance

This package owns daily.dev Public API v1 protocol knowledge: bearer-token
authentication, profile and squad responses, written and shared-link post
payloads, edit, delete, analytics, comments, provider limits, and external
outcome classification.

- Keep the package independent from Elysia, the database, Better Auth, Postdot
  persistence, and the web application.
- Inject fetchers and timing boundaries in tests; never use a real daily.dev
  token or make a real provider request from the test suite.
- Never log, return, or place daily.dev tokens in provider errors or public
  metadata.
- Treat a response or exception after a post creation request may have been
  accepted as ambiguous unless daily.dev explicitly proves that no post was
  created.
- Treat `status: "pending"` as ambiguous (`pending_moderation`) so Postdot
  asks a person to check daily.dev and never resends.
- Treat HTTP 404 from analytics as `not_ready`, not zero.
- Respect HTTP 429 delays (`retry-after` header or JSON `retryAfter` field)
  and avoid reading paginated endpoints in a loop.
