# Hashnode Package Guidance

This package owns Hashnode GraphQL protocol knowledge: Personal Access Token
authentication, publication host normalization and verification, Markdown post
payloads, and external outcome classification.

- Keep the package independent from Elysia, the database, Better Auth, Postdot
  persistence, and the web application.
- Inject fetchers in tests; never use a real Hashnode Personal Access Token or
  make a real provider request from the test suite. The fetcher is required:
  this package never falls back to the global fetch.
- Never log, return, or place Hashnode tokens in provider errors or public
  metadata.
- The GraphQL endpoint is fixed (`https://gql.hashnode.com`) unless a caller
  configures another endpoint URL, so callers must route requests through
  Postdot's outbound fetcher.
- Treat a response or exception after a publish request may have been accepted
  as ambiguous unless Hashnode explicitly proves that no post was created.
- Keep the Hashnode post contract precise here. The application adapter owns
  project credentials, signed media delivery, and durable workflow semantics.
