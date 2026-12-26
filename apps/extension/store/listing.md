# Texts for the stores

Not published yet: it needs the owner's accounts and decision. Keep these in step with
[SPEC-031](../../../.autonomos/specs/SPEC-031-browser-extension.md).

## Description

Postdot is a self-hosted place to write, plan and publish your posts. This extension shows your own
Postdot in a panel beside the page you are on, open on its Assistant.

Ask it to write on that page: it reads the page, writes in its fields as you, and asks before it presses a
button. Press Stop at any time. From the menu of a page, hand it a selection or a picture, or start a new
post from it.

You need a Postdot server and an account on it. The extension talks to that server only.

## Single purpose

Let the Assistant of the person's own Postdot server work with them on the page they are looking at.

## Why each permission

- `activeTab`, `scripting`: read and write in the page where the person pressed the icon, once they allow
  that site.
- `sidePanel` (Chromium): the panel that shows their Postdot.
- `contextMenus`: "Ask the Assistant about this" and "New post from this".
- `storage`: the address of their server, its tokens and the sites they allowed.
- `identity`: the window in which they approve this browser on their own server.
- Optional access to one address: their own server, asked for when they connect. In Firefox, also each
  site where they let the Assistant work.

## Data

The text of a page where the person let the Assistant work, its address, and a picture of it if the
Assistant asks for one go to the person's own server, and from there to the AI model that server uses.
Passwords, codes and payment fields are never read. Nothing goes to the makers of Postdot.

- Firefox: `browsingActivity` and `websiteContent`, required.
- Chrome Web Store: "Web history" and "Website content". Not sold, not used for anything else.

## Remote code

None. The panel shows the person's own Postdot in a frame, which has no access to the extension. What it
does in a page is a closed list of actions, all written in the package.
