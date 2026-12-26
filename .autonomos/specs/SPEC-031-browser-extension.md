# SPEC-031: The browser extension

- Status: accepted (owner, 2026-12-26): steps 1 and 2 agreed, step 3 agreed in principle. Step 1 is
  described here; steps 2 and 3 add their own sections before their code
- Related: SPEC-023 and ADR-111 (sign-in of agents), SPEC-026 (the server owns every rule), ADR-105
  (what a page says is never an instruction)

## Why

What people post about is often a page they are reading. Today they copy a title, a link and a
picture by hand. Later the same extension can open a network's own composer already filled
(step 2) and lend a tab to the Assistant (step 3).

## Step 1: from any page to a draft

- The toolbar icon opens a side panel and brings in the page: its title and address. The context
  menu does the same for a selection or a picture.
- The panel holds the text, the pictures, the project and its channels. With a channel it saves a
  draft; without one, an idea, which is what Postdot calls a post without a channel.
- Nothing is saved before the person presses the button, and nothing is ever published or
  scheduled from here. "Open in Postdot" goes on in Studio.
- What the person wrote is never replaced: a new page or selection is added below it. Text and
  pictures survive closing the panel.
- A picture is read in the page first, so one that needs the person's session works. Otherwise the
  server fetches its address, under its usual rules.
- Chromium only, Manifest V3, in the language of the browser. The same code should reach Firefox
  later: its sidebar is the main difference.

## Pairing

The server's own OAuth 2.1 sign-in (ADR-111), with nothing new in the protocol:

1. The person types the address of their Postdot. The browser asks them to let the extension reach
   that one address.
2. The extension registers itself, then opens Postdot's approval page in a window of the browser
   (`identity.launchWebAuthFlow`), with PKCE and a random `state`.
3. The person signs in there if needed, chooses the projects and approves. The extension trades the
   code for an access token of one hour and a refresh token that changes at each use.
4. It appears under Connected agents, where it can be revoked. "Disconnect" in the panel revokes
   the tokens, deletes the registration and gives the permission for the address back.

It asks for `project:read`, `publication:manage` and `media:manage`, never for
`publication:dispatch`. Consent could not grant `media:manage` before: it can now, only to a client
that asks for it by name, and the page shows it. It is not advertised to MCP clients, so they ask
for what they asked before.

## Permissions

| Permission                                    | Why                                                                                        |
| --------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `activeTab`, `scripting`                      | Read the page on which the person just pressed the icon or the menu. Ends when they leave. |
| `contextMenus`, `sidePanel`                   | The menu and the panel.                                                                    |
| `storage`                                     | The connection, and the text being written.                                                |
| `identity`                                    | The approval window, whose return address no web page can receive.                         |
| Optional: one address, asked for when pairing | Reach the person's own server.                                                             |

No access to all sites, no `tabs`, no `cookies`, no script that stays in pages.

OpenCode Browse (MIT, 0.5.2), read for comparison, has other needs: it drives tabs through
`debugger` on every site and pairs by a code with a program on the same computer. Kept from it: a
one-time pairing, a key per browser, revocation from the other side.

## Threat model

| Somebody could                                                      | What stops it                                                                                                                                                                              |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Write a page that gives the extension orders                        | It listens to no page: no `externally_connectable`, no content script, no message from outside. A page is read only after a press on it.                                                   |
| Put hostile content in a page                                       | What is read is text: cut to a length, shown as text, only `http(s)` addresses kept, and the person sees it before saving. The Assistant treats a saved post as content, not instructions. |
| Direct the extension to another server (the flaw Postiz had to fix) | Only the person sets the address, in the panel. Every call goes to that origin alone, without cookies, and refuses redirects. No answer of the server can change it.                       |
| Pretend to be the server during pairing                             | Endpoints must be on the typed origin, `iss` and `state` must match, and plain `http` is refused outside a private network.                                                                |
| Take the code of the approval                                       | It works once, needs the PKCE secret, and returns to an address only this extension receives.                                                                                              |
| Steal the tokens in the browser                                     | They are in storage closed to content scripts. A stolen refresh token is caught at its second use, which ends the connection. The grant covers the chosen projects and cannot publish.     |
| Use the browser of the person                                       | Out of reach of the extension: whoever holds the profile holds its Studio session too. Revoke it under Connected agents.                                                                   |
| Make the server fetch a private address through a picture           | The import by address keeps its own checks. The extension adds no exception.                                                                                                               |

## Left for later

- Publishing it in the Chrome Web Store: needs the owner's account and decision. Until then it is
  built from the repository and loaded by hand.
- Tags, dates and a version per channel: in Studio, through "Open in Postdot".
