<!-- cspell:ignore allizom clickjacking -->

# SPEC-031: The browser extension

- Status: accepted (owner, 2026-12-26, evening). It replaces the first three steps of the same day: a
  form that kept a page as a draft brought nothing more than two tabs side by side.
- Built: Studio in the panel, the Assistant at work in the page (first of three parts, below)
- Related: SPEC-023 and ADR-111 (sign-in of agents), SPEC-026 (the server owns every rule), ADR-105
  (what a page says is never an instruction), SPEC-022 (the browser of the server)

## Why

The Assistant can write, plan and publish through accounts connected to Postdot. Much of what a
person does is elsewhere: a forum, a community, a site without an API, where they are signed in. The
extension gives the Assistant hands in their own browser. It is Studio with hands, not one more
client.

1. **Studio in the panel, on the Assistant, which writes in the open page when asked.** Built.
2. Autonomy chosen by the person (sites: this one, chosen ones, all; actions: ask each time, ask
   before publishing or sending, never ask), several tabs, and gestures made by the browser itself in
   Chromium.
3. The last kilometer: a channel published by hand is published by the Assistant in the person's
   browser, then recorded with its address. X and LinkedIn are allowed, off at first, with one plain
   warning: their rules forbid it and the account may be suspended.

## What the person sees

- The icon opens a panel: the side panel of Chromium, the sidebar of Firefox 140 or later and its
  relatives (Zen, LibreWolf). It holds the person's own Studio, open on the Assistant.
- Above it, a bar of the extension says on which page the Assistant may work, with "Stop". On a new
  site it asks once: "Let the Assistant work on forum.example?". On a site already allowed, the press on
  the icon is enough.
- The tab gets a frame and the icon a badge while the Assistant may use it.
- In the panel the header of Studio is a single row, with the choice between Studio and the Assistant in
  it. Search and notifications appear when there is room; the menu of the bar opens the whole Studio.
- Studio knows where it is: it opens on the Assistant and offers what can be done on that page. A
  conversation left for more than half an hour gives way to a new one, since another page is another
  subject.
- The menu of a page has two entries for the page, a selection or a picture: "Ask the Assistant about
  this" writes it in the conversation, "New post from this" opens it as an incoming share. Nothing is
  sent or saved before the person does it.

## Studio in the panel

A page of the person's server in a frame of the panel keeps its session, `SameSite=Lax` included, once
the browser let the extension reach that server. Tried in Zen 1.28, Firefox and Chromium.

Every page of Studio refuses to be framed (`frame-ancestors 'none'`), so that no site can lay it under
a button of its own. One extension is let in, the one the person connected:

1. The panel names its own address with its token: `POST /api/extension/studio-frame`. The server
   checks that this connection is an extension. In Chromium the address must be that of the approved
   client, since `https://<id>.chromiumapp.org` holds its id. Firefox draws the address of each
   installation at random, so there it is enough that the client returns to `extensions.allizom.org`,
   which only the browser can answer.
2. It gets a ticket, signed, good for a minute. The frame opens `/api/extension/studio?ticket=`, which
   sets a signed cookie and goes to Studio, on the last project of the person or one they approved.
3. With that cookie, and as long as the connection lives, Studio answers
   `frame-ancestors <that address>`. Revoked or disconnected, it is refused again at the next page.
   So is it when somebody else is signed in: the extension one person approved never holds the Studio of
   another.

The browser enforces the rest: it is not the cookie that lets a page in, it is the name of one
extension in the header. An ordinary site that sends the person there changes nothing for itself.

What does not work: a Studio served by static hosting or behind a proxy that adds its own
`X-Frame-Options`. The panel then says so and opens Studio in a tab.

### What they say to each other

`postMessage`, with both ends checked. The panel accepts only its own frame at the address of Studio.
Studio asks the server which extension holds it and accepts only that address. The list is closed
(`packages/core/src/extension-panel.ts`):

- to Studio: the site where the Assistant may work, and what the person picked in a menu;
- to the extension: "I listen", and "I hold what you gave me".

Studio cannot ask for a tab, and cannot make the extension do anything in a page. Only a press in the
bar or on the icon lends a tab, and orders come from the server, as below.

## The Assistant in the page

Labs feature `assistant-lent-tab`, off by default. It needs no browser container.

The Assistant knows that the message comes from the extension and that "here" means the page. It is
told to write in the page rather than to make a draft, to read it first and again afterwards, and to
press the button that publishes only when asked to publish.

It ends when the person presses "Stop", closes the tab, leaves the site, disconnects or closes the
browser, after 30 minutes without use, or when the server restarts.

### Who gives orders

- The extension asks its server for the next order and brings the result with the following request,
  through the same authenticated call as everything else. Nothing listens. A revoked connection gets
  no further order after the request under way, 20 seconds at most.
- The right is its own, `browser:lend`, granted only to a client that asks for it by name. Holding it
  means answering for a page: whoever had it could show the Assistant a false one.
- Orders are a closed list: read, open an address of the same site, click, submit, type, press,
  upload, wait, screenshot. None carries a script: all the code that acts in a page is in the
  extension, as both stores require.
- An order reaches the tab only from a conversation of the person who lent it, one conversation at a
  time, and never about a project the extension was not approved for. Shared conversations, scheduled
  posts and automations never use it: nobody is watching, or others read along.
- An order is delivered once. If its answer is lost, the Assistant is told that it may have happened.

### What asks first

Without a card the Assistant reads, follows links of the site, fills fields and opens menus.
Everything else that looks like a control asks: any button, menu entry or switch, Enter in a field that
is not a search, any shortcut. Nothing can turn it off until part 2.

The extension decides what looks like a control, in the same step as the action. If it would need a
card and the order has none, or if the control changed its name since the card was shown, nothing
happens. A server that forgets to ask is therefore refused too.

This rule reads the markup of the page. A site that wanted to deceive it gains nothing: on its own
pages it can already do all that the Assistant could. The danger is what other people write there, a
comment or a message, and they do not control the markup.

### Gestures

A script of the extension writes and presses, in both browsers. Tried on a plain field, ProseMirror,
Lexical, Quill, Draft.js and a field held by React: all take a text of several lines, and replace what
they held. Chromium gives an editor several lines as one, so there they are pasted.

A page can tell: these events are not "trusted". Few look, and those that do ignore them. The Assistant
then finds nothing changed and says so. In Chromium, part 2 makes the gestures through `debugger`,
which the browser itself carries out. Firefox has nothing of the kind for extensions, and WebDriver
would announce an automated browser. Nothing here disguises the browser, solves a captcha or promises to
go unnoticed.

Out of reach: pages in a frame of another site, and in Firefox a screenshot after the page changed.

### Sites where it does not work

- X and LinkedIn, until part 3: acting in their pages by script is what they forbid, under threat of
  a permanent ban ([automation rules](https://help.x.com/en/rules-and-policies/x-automation), read
  through search on 2026-12-26). The extension and the server both refuse.
- The person's own Postdot: the Assistant could press "Approve" on its own card. Refused by host, for
  the server and for Studio, and by a mark in every Studio page, since one server may have several
  names. The mark is looked for again at each action.
- Pages the browser keeps to itself, and anything but `http(s)`.

## Pairing

The server's own OAuth 2.1 sign-in (ADR-111), with nothing new in the protocol:

1. The person types the address of their Postdot. The browser asks them to let the extension reach
   that one address.
2. The extension registers itself, then opens Postdot's approval page in a window of the browser
   (`identity.launchWebAuthFlow`), with PKCE and a random `state`.
3. The person signs in there if needed, chooses the projects and approves. The extension trades the
   code for an access token of one hour and a refresh token that changes at each use.
4. It appears under Connected agents, where it can be revoked. "Disconnect" in the panel revokes the
   tokens, deletes the registration, forgets the allowed sites and gives every permission back.

It asks for `project:read`, to read the files the Assistant puts in a page, and `browser:lend`. All the
rest is done in Studio with the session of the person.

The approval page offers only projects the person can grant. Whoever manages a workspace sees projects
they are not a member of, and an approval with one of those was refused as a whole.

## Permissions

| Permission                                    | Why                                                                                                        |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `activeTab`, `scripting`                      | Read the page where the person just pressed the icon, and act in it once they allow it.                    |
| `contextMenus`, `sidePanel`                   | The two menu entries and the panel. Firefox needs no permission for its sidebar.                           |
| `storage`                                     | The connection, the allowed sites and what was handed over.                                                |
| `identity`                                    | The approval window, whose return address no web page can receive.                                         |
| Optional: one address, asked for when pairing | Reach the person's own server, and keep their session in the frame.                                        |
| Optional, Firefox only: one site at a time    | `activeTab` ends there at the next page, even on the same site. The browser asks when the site is allowed. |

No access to all sites, no `tabs`, no `cookies`, no script that stays in pages but for the frame of a
lent tab. Firefox is told that `browsingActivity` and `websiteContent` leave the browser: they go to the
person's own server and to the AI model it uses, never to us.

## Threat model

| Somebody could                                      | What stops it                                                                                                                                                                                                                         |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Lay Studio under a page of their own (clickjacking) | Studio names one extension in `frame-ancestors`, or nobody. No web address can ever be named: only the two shapes of an extension's address are accepted, and only for a connection approved by the person.                           |
| Hold Studio in another extension                    | Its address is not the approved one. An extension the person let reach their server can already read and change Studio without a frame, and one that was not gets no session in it.                                                   |
| Speak to Studio as the extension, or the other way  | Both ends check the address and the window that speaks. The list of messages is closed, and none makes the extension act.                                                                                                             |
| Write orders in a page, a comment or a message      | Page text reaches the model as untrusted data. What it could obtain is limited to this one site, and every control asks.                                                                                                              |
| Have the Assistant carry what it read elsewhere     | Once a conversation has used a page, it can no longer open an address in the server browser or read a web page, for good. In the page, a link or an address of another site is refused.                                               |
| Obtain a password or a card number                  | Password, payment and one-time code fields are never read nor filled: the person does it.                                                                                                                                             |
| Swap the control between the card and the click     | The control is remembered by the extension, out of reach of the page, and must still have the name shown on the card.                                                                                                                 |
| Act in another tab                                  | Each action checks the tab and the site again inside the page. A screenshot is taken only while the tab is in front, and dropped if that changed meanwhile.                                                                           |
| Act while the person does                           | An action is refused for two seconds after a real press or key in the tab.                                                                                                                                                            |
| Take over the server                                | It can read and act in the lent tab, on one site, while it is lent and in sight. It gets no script, no other tab and no cookie. The checks of the extension stay.                                                                     |
| Direct the extension to another server              | Only the person sets the address, in the panel. Every call goes to that origin alone, without cookies, and refuses redirects. No answer of the server can change it.                                                                  |
| Pretend to be the server during pairing             | Endpoints must be on the typed origin, `iss` and `state` must match, and plain `http` is refused outside a private network.                                                                                                           |
| Steal the tokens of the extension                   | They are in storage closed to content scripts. A stolen refresh token is caught at its second use, which ends the connection. They could read the chosen projects and show the Assistant a false page. They cannot write nor publish. |
| Give the extension orders from a page               | It listens to no page: no `externally_connectable`, no content script, no message from outside. A page is read only after a press on it, as text cut to a length, with only `http(s)` addresses kept.                                 |
| Hide the frame drawn in the page                    | The page can. The badge and the bar belong to the browser.                                                                                                                                                                            |

## Left out

- Several tabs, a tab lent to an agent outside Postdot (MCP), installations with several servers, and
  the public demo, where working on pages stays off.
- A picture the page may not read itself: only its address is handed over.
- Publishing it in the stores: it needs the owner's accounts and decision. Until then it is built from
  the repository and loaded by hand.
