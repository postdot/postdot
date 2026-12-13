# Ghost Package Guidance

This package owns Ghost Admin API protocol knowledge: Custom Integration
Admin API Key authentication (HS256 JWT signed with Web Crypto), site
endpoint validation, HTML post payloads, and external outcome classification.

- Keep the package independent from Elysia, the database, Better Auth, Postdot
  persistence, and the web application.
- Inject fetchers and timing boundaries in tests; never use a real Ghost
  Admin API key or make a real provider request from the test suite.
- Never log, return, or place Ghost Admin API keys or tokens in provider
  errors or public metadata.
- The site URL arrives per connection, so callers must route requests through
  Postdot's outbound fetcher: this package only validates the URL shape.
- Treat a response or exception after a post creation request may have been
  accepted as ambiguous unless Ghost explicitly proves that no post was
  created.
- Keep the Ghost post contract precise here. The application adapter owns
  project credentials, signed media delivery, scheduling, and durable
  workflow semantics.
