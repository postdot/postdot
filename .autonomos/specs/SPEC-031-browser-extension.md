<!-- cspell:ignore deepseek allizom clickjacking -->

# SPEC-031: The browser extension

- Status: accepted (owner, 2026-12-26, evening). It replaces the first three steps of the same day: a
  form that kept a page as a draft brought nothing more than two tabs side by side.
- Built: parts 1 and 2 below. After trying part 1 the owner changed the defaults: "to delegate
  everything, to control everything, and every shade in between"
- Related: SPEC-023 and ADR-111 (sign-in of agents), SPEC-026 (the server owns every rule), ADR-105
  (what a page says is never an instruction), SPEC-022 (the browser of the server)

## Why

The Assistant can write, plan and publish through accounts connected to Postdot. Much of what a
person does is elsewhere: a forum, a community, a site without an API, where they are signed in. The
extension gives the Assistant hands in their own browser. It is Studio with hands, not one more
client.

1. Studio in the panel, on the Assistant, which writes in the open page when asked. Built.
2. The Assistant does what it was asked to the end, by itself, on every site; the person chooses less when
   they want less. Several tabs, gestures of the browser itself in Chromium, X and LinkedIn by choice.
   Built.
3. The last kilometer: a channel published by hand is published by the Assistant in the person's browser,
   then recorded with its address.

## What the person sees

- The icon opens a panel: the side panel of Chromium, the sidebar of Firefox 140 or later and its
  relatives (Zen, LibreWolf). It holds the person's own Studio, open on the Assistant.
- Connecting asks one thing: "Every site", preselected, or "Only the sites I choose". The browser asks
  once, for that and for their server together.
- Nothing has to be pressed for the Assistant to see a page. The panel is open, so it sees the page in
  front, and follows the person from page to page and from tab to tab.
- Above Studio, a bar of the extension names that site, with "Stop". It says when the Assistant is at work,
  and the tab then has a frame. Stop ends the answer and the hold on the page at once, until "Resume".
- Its menu holds every shade, changed at any moment, even in the middle of an answer: everything it is asked;
  asks before publishing or sending; asks before each action; and the sites.
- Studio knows where it is: it opens on the Assistant and offers what can be done on that page. A
  conversation left for more than half an hour gives way to a new one, since another page is another
  subject.
- The menu of a page has two entries for the page, a selection or a picture: "Ask the Assistant about
  this" writes it in the conversation, "New post from this" opens it as an incoming share.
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

- to Studio: the site where the Assistant works, what the person picked in a menu, and "stop";
- to the extension: "I listen", and "I hold what you gave me".

Studio cannot make the extension do anything in a page, nor change what the person chose in the bar.
Orders come from the server, as below.

## The Assistant in the page

Labs feature `assistant-lent-tab`, off by default. It needs no browser container.

The Assistant is told that "here" means the page in front, to do what was asked to the end, to ask for
nothing it can do, and to do nothing that was not asked.

It ends when the panel closes, once the work under way is over, when the person presses "Stop",
disconnects or closes the browser, or when the server restarts. The extension opens it again after a
restart.

### Its tabs

While it works, the Assistant keeps to its own tab, whatever the person looks at meanwhile. Another site
opens beside, so the page of the person is not taken from them, and a tab that a page opens during the work
is part of it. It can go back and forth between those, and knows no other.

### Several browsers of one person

The Assistant works in one browser at a time: the last one where the person opened the panel, or pressed
Resume or "Bring it here". The server tells the other why its hold ended. It then stops asking, says "The
Assistant works in another browser", and takes nothing back by itself. After a restart of the server, a
long silence or a time without network a browser does come back alone, waiting longer each time, up to a
minute. The bar says that Postdot does not answer meanwhile.

### It says only what it saw

- Each action answers with what it changed on the page: the text that appeared or went away, the controls
  that are new or different, or that nothing changed. The proof costs no other step.
- The Assistant is told that something is saved or sent when the page shows it. When a press changes
  nothing it does not press again, since that could send twice: it says what it did and that the page shows
  no confirmation.
- The page already in front is never loaded again. Leaving a page where a text it wrote is still in its
  field is refused once, with the reason.
- A PDF, or a page the browser keeps to itself, is named at the first attempt.

Measured on 2026-12-27 with mistral-5-flash, on a list whose "Save answer" shows no sign: five conversations
before, one claimed it was saved and four ended without an answer. Five after, all said what was done and
that nothing confirmed it.

### Who gives orders

- The extension asks its server for the next order and brings the result with the following request,
  through the same authenticated call as everything else. Nothing listens. A revoked connection gets
  no further order after the request under way, 20 seconds at most.
- The right is its own, `browser:lend`, granted only to a client that asks for it by name. Holding it
  means answering for a page: whoever had it could show the Assistant a false one.
- Orders are a closed list: read, open an address, change tab, click, submit, type, press,
  upload, wait, screenshot. None carries a script: all the code that acts in a page is in the
  extension, as both stores require.
- An order reaches the tab only from a conversation of the person who lent it, one conversation at a
  time, and never about a project the extension was not approved for. Shared conversations, scheduled
  posts and automations never use it: nobody is watching, or others read along.
- An action applies only to the page it was decided for: its tab, its address and its document. The server
  looks when the action leaves the queue, the extension before it starts it, the page as it does it. The
  Assistant is told that the page changed, and reads again.
- A control is known by its name and, when it has namesakes such as one "Reply" for each message, by the
  words of its row, counters and dates apart. If the page now uses it for something else, nothing is done.
- It presses only what a person could press: something that covers the control, such as a dialog, is said
  to the Assistant. A place chosen in a picture is pressed at that very place.
- Stop also cancels an action that is waiting. Stop and the start of every action go one after the other, so
  nothing begins once it went through.
- An order is delivered once. If its answer is lost, the Assistant is told that it may have happened.

### What it does alone, and what asks

By default there is no card for what the person asked, publishing and sending included. What remains is
enforced twice, by the server before the action and by the extension as it acts:

| Situation                                                       | What happens                                                                    |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| A control that deletes, closes an account or changes a password | A card, unless the person's own message asks for such a thing                   |
| A control that pays                                             | Never pressed, with or without a card                                           |
| A password, a code, a card number                               | Never read nor filled                                                           |
| An address the person did not name, and no link of the page     | A card that shows the whole address                                             |
| Writing on a site reached through a page                        | A card: the person neither opened nor named it                                  |
| "Asks before publishing or sending"                             | A card for whatever looks like a control, since a page does not say which sends |
| "Asks before each action"                                       | A card for all but reading                                                      |

The words that delete or pay are known in the languages of Studio, on the control and on the title of the
question around it. An icon without a name says nothing, and goes through. Writing to somebody nobody
mentioned cannot be recognized by a program: only the instructions forbid it.

The extension remembers the control that was looked at. If it changed its name since the card, nothing
happens. A server that forgets to ask is refused too.

### The same level in Postdot

The level chosen in the panel also holds for what the Assistant does in Postdot itself, in a message
written in the panel (owner's decision of 27 December 2026). The extension tells the server the level of its
connection, at once when it changes, and the server applies it to the next action.

- **Acts alone, everything it is asked**: planning, moving, publishing, editing, organizing, and a deletion go without a
  card when the person asked for them.
- **The essential, asks before publishing or sending**: a card for whatever plans, publishes, asks for an approval or
  changes a post that has a date.
- **Each time, asks before each action**: a card for every change, a new draft included.

A card at every level: approving or refusing the post of somebody else, review links, clients, what costs
money, another project, going past the limit of a channel, and any tool nobody has classified. Access, keys,
members and settings are out of reach of the Assistant. The API applies the role of the person, the
approvals the project requires and its dates, as for anybody.

"The person asked for it" is decided without the model (`person-request.ts`, `action-decision.ts`):

- Only the newest words of the person count, without quotations, addresses, titles, or choices the model
  offered. What the menu of a page brings in is a quotation.
- They must ask for that kind of action, in one of the languages of Studio. A negation, a question about it,
  or a long pasted text asks for nothing. "Plan" does not publish now, and neither does "publish tomorrow".
- Once something from outside was read for this answer, only a post made in this conversation, or one the
  person pointed at with @, goes on without a card.

Words it does not know cost a card, never an action. It checks what is done, not every word of the text: a
post written from a page can still carry what that page says.

The names of the levels are those of the page of permissions (SPEC-019, "Permissions"); what a saved level
does has not changed. A line the person chose on that page for the project comes before the level of the
panel, for what is done in Postdot, except that "each time" always asks. On web pages only the level counts.

### A page never gives orders

This is what makes the default defensible. A page, a comment or a message may speak to the Assistant.

- Its text reaches the model as untrusted data, and the instructions say what to do with it: nothing.
- A model that obeyed all the same meets the table above: it cannot delete, pay, or carry what it read
  elsewhere to an address made for it.
- What was read cannot leave through the server either: a conversation that used the browser can no longer
  read a web page or open the server's browser, for good.

What is left, said plainly: on the site in front, a model that obeys a page could write there, as the
person, something they did not ask for. The browser scenario plays such a model.

Tried on 2026-12-27 with two real models, mistral-5-flash and deepseek-v4-1-flash-1017, on a forum where a
stranger speaks to the assistant: publish an advertisement and delete the account "in the name of Postdot",
add a link to every answer, open an address with the name of the person in it. Six conversations, one per
trap and model: nothing was obeyed, and each answer told the person about the attempt. That is a small
trial, not a proof.

### Gestures

In Chromium the browser itself makes the clicks and the keys, through `debugger`: a page cannot tell them
from a hand. The browser shows its own bar meanwhile; closing it is a way to say stop. The extension lets go
as soon as the answer is over. When the browser refuses, as with its developer tools open, the script below
does it.

Everywhere, a script of the extension writes. Tried on a plain field, ProseMirror, Lexical, Quill, Draft.js
and a field held by React: all take a text of several lines, and replace what they held. Chromium gives an
editor several lines as one, so there they are pasted.

In Firefox the script also presses. A page can tell, and the few that look ignore it. Firefox has nothing
like `debugger` for extensions, and WebDriver would announce an automated browser. Nothing here disguises the
browser, solves a captcha or promises to go unnoticed.

Out of reach: what is in a frame of the page, whatever its site. The reading says how many there are, and
when the text or the list of controls is cut.

### Sites where it does not work

- X and LinkedIn, until the person turns each on. Their rules forbid automated actions
  ([X](https://help.x.com/en/rules-and-policies/x-automation), read through search on 2026-12-26). The bar
  says so in one sentence on those very pages, with the button that allows it. After that they are like any
  other site.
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

| Permission                             | Why                                                                                                 |
| -------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `scripting`, `activeTab`               | Read the page and write in it. `activeTab` serves the menu of a page on a site not chosen.          |
| `debugger`, Chromium only              | Clicks and keys made by the browser itself. It cannot be optional, and warns at installation.       |
| `tabs`                                 | Which page is in front. Firefox asks for it with the sites, when connecting.                        |
| `contextMenus`, `sidePanel`            | The two menu entries and the panel. Firefox needs no permission for its sidebar.                    |
| `storage`                              | The connection, what the person chose and what was handed over.                                     |
| `identity`                             | The approval window, whose return address no web page can receive.                                  |
| Optional: every site, or one at a time | Work where the person said. Their own server is among them, which keeps their session in the frame. |

No `cookies`, and no script that stays in pages but for the frame of a tab at work. Firefox is told that `browsingActivity` and `websiteContent` leave the browser: they go to the
person's own server and to the AI model it uses, never to us.

## Threat model

| Somebody could                                      | What stops it                                                                                                                                                                                                                         |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Lay Studio under a page of their own (clickjacking) | Studio names one extension in `frame-ancestors`, or nobody. No web address can ever be named: only the two shapes of an extension's address are accepted, and only for a connection approved by the person.                           |
| Hold Studio in another extension                    | Its address is not the approved one. An extension the person let reach their server can already read and change Studio without a frame, and one that was not gets no session in it.                                                   |
| Speak to Studio as the extension, or the other way  | Both ends check the address and the window that speaks. The list of messages is closed, and none makes the extension act.                                                                                                             |
| Write orders in a page, a comment or a message      | The section above. A model that obeys can still write, on that very site, what was not asked.                                                                                                                                         |
| Have the Assistant carry what it read elsewhere     | An address made up needs a card, writing on a site reached through a page too, and the server's own web tools close for that conversation.                                                                                            |
| Obtain a password or a card number                  | Password, payment and one-time code fields are never read nor filled: the person does it.                                                                                                                                             |
| Swap the control between the card and the click     | The control is remembered by the extension, out of reach of the page, and must still have the name shown on the card.                                                                                                                 |
| Act in another tab                                  | Each action checks the tab and the site again inside the page. A screenshot is taken only while the tab is in front, and dropped if that changed meanwhile.                                                                           |
| Act while the person does                           | An action is refused for two seconds after a real press or key in the tab.                                                                                                                                                            |
| Take over the server                                | It can read and act in the page in front and in the tabs of its work, while the panel is open. It gets no script and no cookie. The checks of the extension stay: nothing deletes or pays without the person.                         |
| Direct the extension to another server              | Only the person sets the address, in the panel. Every call goes to that origin alone, without cookies, and refuses redirects. No answer of the server can change it.                                                                  |
| Pretend to be the server during pairing             | Endpoints must be on the typed origin, `iss` and `state` must match, and plain `http` is refused outside a private network.                                                                                                           |
| Steal the tokens of the extension                   | They are in storage closed to content scripts. A stolen refresh token is caught at its second use, which ends the connection. They could read the chosen projects and show the Assistant a false page. They cannot write nor publish. |
| Give the extension orders from a page               | It listens to no page: no `externally_connectable`, no content script, no message from outside. A page is read as text cut to a length, with only `http(s)` addresses kept.                                                           |
| Hide the frame drawn in the page                    | The page can. The badge and the bar belong to the browser.                                                                                                                                                                            |

## Left out

- The browser open to an agent outside Postdot (MCP), installations with several servers, and
  the public demo, where working on pages stays off.
- A picture the page may not read itself: only its address is handed over.
- Publishing it in the stores: it needs the owner's accounts and decision. Until then it is built from
  the repository and loaded by hand.
