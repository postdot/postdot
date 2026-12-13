# WordPress Package Guidance

This package owns WordPress REST API protocol knowledge: Application Password
Basic authentication, site endpoint validation, HTML post payloads, and
external outcome classification.

- Keep the package independent from Elysia, the database, Better Auth, Postdot
  persistence, and the web application.
- Inject fetchers in tests; never use a real WordPress application password
  or make a real provider request from the test suite.
- Never log, return, or place usernames or application passwords in provider
  errors or public metadata.
- The site URL arrives per connection, so callers must route requests through
  Postdot's outbound fetcher: this package only validates the URL shape.
- Treat a response or exception after a post creation request may have been
  accepted as ambiguous unless WordPress explicitly proves that no post was
  created.
- Keep the WordPress post contract precise here. The application adapter owns
  project credentials, media delivery, scheduling, and durable workflow
  semantics.
