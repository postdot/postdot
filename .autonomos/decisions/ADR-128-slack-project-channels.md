# ADR-128. Read invited Slack channels as project sources

Status proposed. Extends [project connections](ADR-124-project-services.md).

An editor installs a dedicated internal app in Slack. The server supplies a
[prefilled manifest](https://docs.slack.dev/app-manifests/) through the URL
`https://api.slack.com/apps?new_app=1&manifest_json=` followed by encoded JSON.
It grants read and history access to public and private channels. The same list
checks the scopes reported at connection time. Missing evidence fails closed.
Keep [rotation](https://docs.slack.dev/authentication/using-token-rotation/) off.
The ordinary bot token is long-lived until revoked. Rotated access lasts twelve
hours and requires a different flow. No relay, callback or client secret is needed.

An editor enters the token in a signed-in session. The encrypted project grant
is separate from every posting account. Use one app per project. Disconnecting
a project never revokes the token at Slack: the same app and token may serve
another project of the same person, and revocation would cut that without a
word, so the access keeps existing at Slack after local removal, as for the
other services. Local removal erases the grant and copies even when Slack is
unreachable. Replacement preserves source IDs and queues fresh reads. A
different workspace cannot supply the old channel.

Editors browse [memberships](https://docs.slack.dev/reference/methods/users.conversations/)
and choose channels for the whole project. Verify membership again on attachment
and refresh. Each channel is one private page. Keep human messages and replies
under parents in the last 90 days. Omit authors, bot and system messages, replace
mentions and never fetch attachments. Treat the text as untrusted outside reading.
People can still write names in ordinary prose. The existing private passage and
credential checks apply.

Rebuild the window because daily copies have no individual message identifiers or
edit history. Deduplicate by timestamp and keep newest first within UTC days.
Bound a read to 40 pages of 100 messages, reserving 20 pages for replies when
threads are found. Return partial results on interruption. A rate limit stops
the read and delays the same method for that token in this process.

Slack documentation checked 2027-01-01. Internal apps keep Tier 3 for
[history](https://docs.slack.dev/reference/methods/conversations.history/) and
[replies](https://docs.slack.dev/reference/methods/conversations.replies/).
The [reduced limits](https://docs.slack.dev/apis/web-api/rate-limits/) for
unlisted commercial apps apply to new apps and new installs after May 29, 2025.
They allow one request per minute and 15 messages per page. Marketplace apps
and earlier installations retain the ordinary limits.
