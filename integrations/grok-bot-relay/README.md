# Postdot Grok Bot Webhook Relay

A small Bun service that verifies Postdot's signed project webhooks, deduplicates
deliveries in SQLite, and forwards ID-only events to a Grok Bot routine webhook.

Status: pilot integration built from Grok Bot's published webhook documentation.
Unit tests cover signature verification, replay protection, deduplication, retries,
revoked tokens, and log redaction offline. Live delivery to a Grok Bot account has
not been verified yet.

## Why a relay

Postdot signs webhooks with `x-postdot-signature` (`HMAC-SHA256` over
`timestamp + "." + rawBody`). Grok Bot routines accept a Bearer-authenticated POST
and do not verify Postdot signatures or deduplicate deliveries. This relay bridges
the two while keeping post content and secrets out of logs and triggers.

## Configuration

| Variable                              | Required | Default                                                                             | Description                                              |
| ------------------------------------- | -------- | ----------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `POSTDOT_WEBHOOK_SECRET`              | Yes      | -                                                                                   | Signing secret shown when you create the Postdot webhook |
| `POSTDOT_WEBHOOK_PREVIOUS_SECRET`     | No       | -                                                                                   | Previous signing secret accepted during 24-hour rotation |
| `GROK_BOT_ROUTINE_URL`                | Yes      | -                                                                                   | HTTPS webhook URL of the Grok Bot routine                |
| `GROK_BOT_ROUTINE_TOKEN`              | Yes      | -                                                                                   | Per-routine Bearer token from Grok Bot                   |
| `POSTDOT_RELAY_EVENTS`                | No       | `publication.due,publication.failed,publication.published,publication.needs_review` | Comma-separated event allow-list                         |
| `POSTDOT_INSTANCE_ID`                 | No       | `default`                                                                           | Namespace key for the deduplication store                |
| `POSTDOT_RELAY_DB_PATH`               | No       | `./relay.sqlite`                                                                    | SQLite file path for deduplication state                 |
| `POSTDOT_RELAY_PATH`                  | No       | `/webhook`                                                                          | HTTP path receiving Postdot webhooks                     |
| `POSTDOT_RELAY_REPLAY_WINDOW_SECONDS` | No       | `300`                                                                               | Maximum allowed timestamp skew in seconds                |
| `GROK_BOT_MAX_ATTEMPTS`               | No       | `3`                                                                                 | Maximum attempts per Postdot delivery                    |
| `GROK_BOT_BACKOFF_MS`                 | No       | `250`                                                                               | Initial exponential backoff in milliseconds              |
| `GROK_BOT_TIMEOUT_MS`                 | No       | `2500`                                                                              | Per-attempt timeout in milliseconds                      |
| `PORT`                                | No       | `8787`                                                                              | Listening port                                           |
| `HOST`                                | No       | `0.0.0.0`                                                                           | Listening address                                        |

## Run with Bun

```sh
POSTDOT_WEBHOOK_SECRET="whsec_..." \
GROK_BOT_ROUTINE_URL="https://api.grok.example/routines/..." \
GROK_BOT_ROUTINE_TOKEN="gb_..." \
bun run integrations/grok-bot-relay/server.ts
```

## Run with Docker

```sh
docker build -t postdot-grok-bot-relay integrations/grok-bot-relay

docker run --rm -p 8787:8787 \
  -v postdot_grok_relay:/data \
  -e POSTDOT_WEBHOOK_SECRET="whsec_..." \
  -e GROK_BOT_ROUTINE_URL="https://api.grok.example/routines/..." \
  -e GROK_BOT_ROUTINE_TOKEN="gb_..." \
  postdot-grok-bot-relay
```

Put the relay behind HTTPS before pointing a Postdot webhook at it, or allow its
private address in `POSTDOT_OUTBOUND_PRIVATE_DESTINATIONS` when running on the
same network.

## Tests

```sh
bun test integrations/grok-bot-relay
```
