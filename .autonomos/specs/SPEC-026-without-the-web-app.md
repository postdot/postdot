# SPEC-026: Postdot without its web app

- Status: accepted in principle (owner, 2026-12-23), first lot in progress
- Provenance: the owner's answer on automatic publishing. "Postdot is first a server", used through
  the web app, the mobile app, the CLI, MCP or an agent that installs it by itself.

## Principle

The server owns every rule and default. A client may present a choice; it never decides one for
the others. Nobody should have to open the web app to install Postdot, connect accounts, publish
or follow what happened.

## Distance on 2026-12-23

| Step                                                | Without the web app                            |
| --------------------------------------------------- | ---------------------------------------------- |
| Install, first administrator, first key             | `postdot instance bootstrap --issue-api-key`   |
| Default delivery                                    | done: `defaultDeliveryMode` on each channel    |
| Connect with a token or a webhook                   | API, CLI, MCP                                  |
| Connect through a provider's page (seven providers) | done: connection links (API, CLI, MCP, mobile) |
| Write, schedule, publish, follow                    | API, CLI, MCP, mobile                          |

## Connection links

A person must always approve at the provider, so a browser is needed for that one page. A Postdot
session is not.

1. A caller with `channel:manage` asks for a link for one channel. The answer has a URL, an
   expiry and an identifier to read the state from. API, CLI, MCP and the mobile app offer it.
2. The server renders the page itself. It names the installation, the project, the channel, the
   network and the person who asked, then offers one button.
3. The button starts the existing flow. The provider returns to the existing callback, and the
   server shows the result.

Rules:

- The token has at least 256 random bits, is stored as a digest, lasts 15 minutes and completes
  one connection.
- It opens the start and the callback of its own channel and nothing else. It is not a session.
- The browser that pressed the button must be the one that returns: an HttpOnly cookie binds both.
- The creator's rights are checked again on every step. Revoking the member or the API key ends it.
  An agent signed in with OAuth has no API key: its link ends with its fifteen minutes.
- The callback accepts only the authorization the link began. One begun from the web app stays with
  its own session.
- Pressing the button is a POST. Opening the link, or a chat preview fetching it, consumes nothing.
- The page says who asked and where the account will be connected, because a link can be sent to
  somebody else. No referrer, no index, no framing.
- When a network needs a further choice, such as a Facebook Page, the same page asks for it.

## Done when

An empty server is installed, its administrator created, an account connected and a post published
from a terminal and MCP, with the provider's page as the only page a person opens.
