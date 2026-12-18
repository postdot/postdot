# Threads Package Guidance

This package owns Meta Threads Publishing API protocol knowledge:
`https://graph.threads.net/v1.0` with bearer access tokens, token
verification via `GET /me`, two-step container publishing
(`POST /{user_id}/threads` then `POST /{user_id}/threads_publish`, with a
readiness poll for media containers), carousel children with
`is_carousel_item`, long-lived token exchange
(`grant_type=th_exchange_token`) and refresh
(`grant_type=th_refresh_token`), and strict Meta Graph error classification.

- Keep the package independent from Elysia, the database, Better Auth,
  Postdot persistence, and the web application.
- Inject fetchers in tests; never use a real Threads access token or make a
  real provider request from the test suite.
- Never log, return, or place access tokens, client secrets, user IDs, or
  media URLs in provider errors beyond the documented Graph paths. Tokens
  travel in the `Authorization` header, never in a URL, except the
  documented token exchange and refresh endpoints.
- Media URLs arrive ready-made. This package validates their shape (public
  HTTPS only, no credentials, no private literal hosts) and never fetches
  them; callers mint them from inspected Postdot-owned media and route API
  requests through Postdot's outbound fetcher.
- Treat a response or exception after `threads_publish` may have been
  accepted as ambiguous unless Threads explicitly proves that no post was
  created. A created container is not a publication and its identity is
  never a post receipt.
- Threads allows refreshing a long-lived token only once it is at least a
  day old and before it expires. The refresh needs no client secret, so a
  directly connected long-lived token can be renewed by the worker.
- Keep the Threads post contract precise here. The application adapter owns
  project credentials, scheduling, and durable workflow semantics.
