# SPEC-031: The browser extension

- Status: accepted (owner, 2026-12-26): steps 1 and 2 agreed, step 3 agreed in principle,
  in Labs and off by default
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
- Manifest V3, in the language of the browser. Two builds of the same code: Chromium, and Firefox 140
  or later with its relatives (Zen, LibreWolf), where the panel is in the sidebar and no `sidePanel`
  permission is asked.

## Step 2: the last kilometer

A channel published by hand waits in Postdot until a person posts it on the network and says so.
The panel lists the posts that are due, opens the network's own composer already filled, and
records the result. The person checks the post and presses the network's button themselves.

1. The panel shows how many posts of the project wait. One of them opens with its text and pictures.
2. "Open X" opens the composer in a tab, through the address the network itself offers for it.
   A text too long for an address is copied instead.
3. The first picture is copied at the same press, to be pasted in the composer. Every text and
   picture has its own copy button; what the clipboard cannot hold is downloaded.
4. Once it is published, the person opens their post and presses the Postdot icon: its address
   fills in. They may also type it, or leave it out. "Mark as published" tells Postdot.

### No script on the network's page

X forbids "non-API-based forms of automation, such as scripting the X website", under threat of a
permanent ban ([automation rules](https://help.x.com/en/rules-and-policies/x-automation), read
through search on 2026-12-26: the page refuses automated readers). Filling the composer or reading
the result with a script would put the person's account at risk to save one paste. So:

- X: its documented [web intent](https://docs.x.com/x-for-websites/post-button/guides/web-intent),
  `https://x.com/intent/tweet?text=`. It takes no picture, hence the clipboard.
- daily.dev: `https://app.daily.dev/squads/create?title=&body=`, or `link=` for a link with its
  comment. It is not documented, only read in
  [its public code](https://github.com/dailydotdev/apps/blob/main/packages/webapp/lib/squadsCreatePrefill.ts):
  if it changes, the composer opens empty and the copy buttons remain.
- Any other network: the same screen, without the composer. LinkedIn stays there on purpose, since
  it forbids extensions that automate its site.
- The address of the published post is that of the tab, which the browser gives at the press on the
  icon. On X and daily.dev it is kept only when it has the shape of a post there. The person sees it
  and confirms.
- The same caution applies to step 1: on X and LinkedIn, a page is brought in by the title and
  address of its tab, and nothing runs in it.

### The right to record

`publication:dispatch` would let whoever holds the extension's tokens publish through every
connected account. Recording sends nothing, so it has its own right, `publication:record`: it marks
a manual post that is scheduled as published, and undoes that mark. `publication:dispatch` includes
it, so existing keys and agents keep what they could do, and MCP still asks for confirmation.
Like `media:manage`, consent grants it only to a client that asks for it by name.

No new permission of the browser is needed.

## Step 3: the Assistant in the person's own tab

The Assistant already drives a browser on the server (SPEC-022). It works while the computer is off,
but it starts signed out everywhere. In step 3 a person lends it one tab of their own browser, for
work done while they watch. Labs feature `assistant-lent-tab`, off by default. It needs no browser
container.

1. The person presses the icon on a page, then "Lend this tab" in the panel. The panel names the site, says what the Assistant can do and that what it reads goes to
   their Postdot and to the model it uses. One more press lends the tab.
2. The tab gets a frame and the icon a badge. The panel says the tab is lent, on every screen, with
   "Stop".
3. In Studio or on the phone the Assistant gets `tab_*` tools, which mirror those of its own
   browser. The approval card says the action happens in the person's own tab.
4. It ends when the person presses "Stop", closes the tab, leaves the site, disconnects or closes the
   browser, after 30 minutes without use, or when the server restarts.

### What the browser itself guarantees

`activeTab` gives access to one tab, after a press on it, until it leaves the site. That is the exact
extent of a lent tab, so step 3 adds no permission: no `debugger`, which cannot be optional and
would warn everybody at installation that the extension reads all sites, no `tabs`, no site list. The
cost is accepted: actions are made by a script, so a page that only believes a real mouse ignores
them, and a page in a frame of another site is out of reach. The Assistant then says so.

### Who gives orders

- The extension asks its server for the next order and brings the result with the following request,
  through the same authenticated call as everything else. Nothing listens, and no address is new. A
  revoked connection gets no further order after the request under way, 20 seconds at most.
- The right is its own, `browser:lend`, granted only to a client that asks for it by name. Holding it
  means answering for a page: whoever had it could show the Assistant a false one.
- Orders are a closed list: read, open an address of the same site, click, submit, type, press,
  upload, wait, screenshot. None carries a script.
- An order reaches the tab only from a conversation of the person who lent it, about a project the
  extension was approved for, one conversation at a time. Shared conversations, scheduled posts and
  automations never use it: nobody is watching, or others read along.
- An order is delivered once. If its answer is lost, the Assistant is told that it may have happened.

### What asks first

The approval card is the one the server browser uses, and here nothing can turn it off: only
scheduled runs may skip it, and they have no lent tab. The rule is stricter, because the person is
signed in everywhere. Without a card the Assistant reads, follows links of the site, fills fields and
opens menus. Everything else that looks like a control asks: any button, menu entry or switch, Enter
in a field that is not a search, any shortcut.

The extension decides what looks like a control, in the same step as the action. If it would need a
card and the order has none, or if the control changed its name since the card was shown, nothing
happens. A server that forgets to ask is therefore refused too.

This rule reads the markup of the page. A site that wanted to deceive it gains nothing: on its own
pages it can already do all that the Assistant could. The danger is what other people write there, a
comment or a message, and they do not control the markup.

### Sites that cannot be lent

- X and LinkedIn: acting in their pages by script is what they forbid, under threat of a ban
  (step 2). The extension and the server both refuse.
- The person's own Postdot: the Assistant could press "Approve" on its own card. Refused by host, for
  the server and for Studio, and by a mark in every Studio page, since one server may have several
  names. The mark is looked for again at each action.
- Pages the browser keeps to itself, and anything but `http(s)`.

### Threats of step 3

| Somebody could                                  | What stops it                                                                                                                                                                               |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Write orders in a page, a comment or a message  | Page text reaches the model as untrusted data. What it could obtain is limited to this one site, and every control asks.                                                                    |
| Have the Assistant carry what it read elsewhere | Once a conversation has used a lent tab, it can no longer open an address in the server browser or read a web page, for good. In the tab, a link or an address of another site is refused.  |
| Obtain a password or a card number              | Password, payment and one-time code fields are never read nor filled: the person does it.                                                                                                   |
| Swap the control between the card and the click | The control is remembered by the extension, out of reach of the page, and must still have the name shown on the card.                                                                       |
| Act in another tab                              | The browser gives access to that tab alone. Each action checks the site again inside the page. A screenshot is taken only while the tab is in front, and dropped if that changed meanwhile. |
| Act while the person does                       | An action is refused for two seconds after a real press or key in the tab.                                                                                                                  |
| Take over the server                            | It can read and act in the lent tab, on one site, while it is lent and in sight. It gets no script, no other tab and no cookie. The checks of the extension stay.                           |
| Steal the tokens of the extension               | They could lend a false page to the Assistant of the person, whose cards stay in Studio. Revoke under Connected agents.                                                                     |
| Hide the frame drawn in the page                | The page can. The badge and the panel belong to the browser.                                                                                                                                |

### Left out on purpose

Several tabs at once, a tab lent to an agent outside Postdot (MCP), installations with several
servers, and the public demo, where the feature stays off.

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

It asks for `project:read`, `publication:manage`, `media:manage`, `publication:record` and
`browser:lend`, never for `publication:dispatch`. Consent could not grant `media:manage` before: it can now, only to a client
that asks for it by name, and the page shows it. It is not advertised to MCP clients, so they ask
for what they asked before.

## Permissions

| Permission                                    | Why                                                                                                                         |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `activeTab`, `scripting`                      | Read the page on which the person just pressed the icon or the menu, and act in it once they lend it. Ends when they leave. |
| `contextMenus`, `sidePanel`                   | The menu and the panel.                                                                                                     |
| `storage`                                     | The connection, and the text being written.                                                                                 |
| `identity`                                    | The approval window, whose return address no web page can receive.                                                          |
| Optional: one address, asked for when pairing | Reach the person's own server.                                                                                              |

No access to all sites, no `tabs`, no `cookies`, no script that stays in pages, but for the frame of
a lent tab.

OpenCode Browse (MIT, 0.5.2), read for comparison, has other needs: it drives tabs through
`debugger` on every site and pairs by a code with a program on the same computer. Kept from it: a
one-time pairing, a key per browser, revocation from the other side.

## Threat model

| Somebody could                                                      | What stops it                                                                                                                                                                                                                                              |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Write a page that gives the extension orders                        | It listens to no page: no `externally_connectable`, no content script, no message from outside. A page is read only after a press on it.                                                                                                                   |
| Put hostile content in a page                                       | What is read is text: cut to a length, shown as text, only `http(s)` addresses kept, and the person sees it before saving. The Assistant treats a saved post as content, not instructions.                                                                 |
| Direct the extension to another server (the flaw Postiz had to fix) | Only the person sets the address, in the panel. Every call goes to that origin alone, without cookies, and refuses redirects. No answer of the server can change it.                                                                                       |
| Pretend to be the server during pairing                             | Endpoints must be on the typed origin, `iss` and `state` must match, and plain `http` is refused outside a private network.                                                                                                                                |
| Take the code of the approval                                       | It works once, needs the PKCE secret, and returns to an address only this extension receives.                                                                                                                                                              |
| Steal the tokens in the browser                                     | They are in storage closed to content scripts. A stolen refresh token is caught at its second use, which ends the connection. The grant covers the chosen projects and cannot publish: at worst it marks a waiting post as published, which Studio undoes. |
| Pass another page off as the published post                         | On X and daily.dev, only an address with the shape of a post there is kept. The person sees it and confirms.                                                                                                                                               |
| Use the browser of the person                                       | Out of reach of the extension: whoever holds the profile holds its Studio session too. Revoke it under Connected agents.                                                                                                                                   |
| Make the server fetch a private address through a picture           | The import by address keeps its own checks. The extension adds no exception.                                                                                                                                                                               |

## Left for later

- Publishing it in the Chrome Web Store: needs the owner's account and decision. Until then it is
  built from the repository and loaded by hand.
- Tags, dates and a version per channel: in Studio, through "Open in Postdot".
