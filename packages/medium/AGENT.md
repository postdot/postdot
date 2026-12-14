# Medium Package Guidance

This package owns Medium Publishing API v1 protocol knowledge: direct
integration token authentication, user and publication verification, Markdown
post payloads, and external outcome classification.

- Keep the package independent from Elysia, the database, Better Auth, Postdot
  persistence, and the web application.
- Inject fetchers in tests; never use a real Medium integration token or make
  a real provider request from the test suite. The fetcher is required: this
  package never falls back to the global fetch.
- Never log, return, or place Medium tokens in provider errors or public
  metadata.
- The API base is fixed (`https://api.medium.com/v1`) unless a caller
  configures another base URL, so callers must route requests through
  Postdot's outbound fetcher.
- Treat a response or exception after a publish request may have been accepted
  as ambiguous unless Medium explicitly proves that no post was created.
- Keep the Medium post contract precise here. The application adapter owns
  project credentials, signed media delivery, and durable workflow semantics.
