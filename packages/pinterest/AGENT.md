# Pinterest Package Guidance

This package owns Pinterest API v5 protocol knowledge: bearer access token
authentication, account verification via `GET /user_account`, board
verification via `GET /boards/{board_id}`, pin creation via `POST /pins`
with `image_url`, `multiple_image_urls`, `image_base64` or `video_id` media
sources, OAuth helpers (authorize URL, code exchange, token refresh), and
external outcome classification.

- Keep the package independent from Elysia, the database, Better Auth, Postdot
  persistence, and the web application.
- Inject fetchers in tests; never use a real Pinterest access token or make a
  real provider request from the test suite.
- Never log, return, or place access tokens in provider errors or URLs. Scrub
  the token from any provider error summary before returning it.
- The board ID lives on the channel connection destination, never packed into
  the shared per-account credential, so channels can share one account with
  different boards.
- Treat a response or exception after a pin creation request may have been
  accepted as ambiguous unless Pinterest explicitly proves that no pin was
  created.
- Keep the Pinterest pin contract precise here. The application adapter owns
  project credentials, scheduling, and durable workflow semantics.
