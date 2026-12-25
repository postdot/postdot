# SPEC-028: A page of links, fed by the posts

- Status: accepted in principle (owner, 2026-12-23, lot "Links page" of
  [SPEC-025](SPEC-025-release-0-13.md)); this shape is proposed and waits for the owner's eye
- Related: public share pages (`apps/api/src/modules/share`)

## What it is for

A profile on Instagram, TikTok or X takes one link. That link opens a page of the project: who it
is, the few addresses that matter, and what was just published. The last part is what a page of
links hosted elsewhere cannot do: Postdot already knows the posts, so the page is never out of
date and nobody maintains it.

Someone arrives from a post that says "link in bio". They look for that post. So a recent post
that names a web address leads **to that address**, and a small mark leads to the post itself.

## The page

One per project, at `/l/<name>` on the installation. Off until somebody turns it on.

From top to bottom, in one column of at most 560 px:

1. The project's image, its name (or another title), a sentence or two, and the marks of the
   networks where the project has a public profile.
2. The links, in the order they were given. Each is a full-width row: a label, no address. One may
   be held forward: it is drawn full, the others quiet.
3. "Latest": the last posts, 3, 6 or 9 of them, as cards with their first picture and the first
   line. No date older than a week is spelled out in hours.
4. One discreet line, "Made with Postdot", that can be turned off.

Four appearances, not a theme builder: follow the visitor's light or dark, light, dark, and the
project's colour as background. An accent taken from a small set of tested colours. Contrast is
checked by the server, never left to the person. Studio's own typefaces, right-to-left included.

No JavaScript, no cookie, no third-party request, no visitor counted by default. The page works
in the browsers inside Instagram and TikTok, which are old and block a lot.

## What may appear

The page makes public only what is public already.

- A post appears when it was **published** on at least one channel the person chose for the page,
  with a web address, and was not removed from the network since.
- One card per post, however many channels it went to, with the mark of each.
- Never: a publication whose visibility is not public (Mastodon followers-only, unlisted or
  direct, a private or unlisted video, a TikTok or Facebook audience that is restricted), a
  private network (Discord, Slack, Telegram without a public address, Matrix, e-mail), a channel
  added by hand unless its address was recorded.
- A single post can be hidden from the page, or held at its top.
- Turning the page on proposes the public channels, all visible and removable one by one. Nothing
  is published to the page before the person sees the preview and turns it on.
- Pictures are served by the installation through the present signed addresses, reduced.

Turning it off answers 404 at once. Renaming keeps the old name for the same project for ninety
days with a redirect, so a printed address or a bio not yet changed still works.

## Addresses

- The name: 3 to 40 characters, lower-case letters, digits and hyphens, unique in the
  installation, not one of the reserved words.
- A link: `https:`, `http:`, `mailto:` or `tel:`. Anything else is refused with a sentence.
- Links open in the same tab, `rel="noopener"`, and no address is rewritten or counted.
- Search engines: refused by default, one switch to allow them.
- A domain of one's own is a second step, not built yet: declared in the settings of the page, the
  server would then serve that page at `/`, only for that host. Until then a reverse proxy can
  point a domain at `/l/<name>`.

## Who can change it

Editors change the content. Owners turn the page on or off and change its name, because that is what the public sees. API, CLI, MCP and the phone do all of it: the server owns
every rule above.

## Studio and the phone

Studio: **Links page** in the project's settings, with the page itself drawn on the right as it is
edited, on a phone's width. The same document the server serves, in a frame, so the preview cannot
differ. Links are reordered by dragging and from the keyboard. The address is copied from the top.

Phone: the same, as a page of the project's settings; "Preview" opens the real page.

## Done when

- A page is made, filled and turned on from Studio, the phone, and the CLI alone.
- Tests prove that a private, removed, unpublished or unchosen publication never appears.
- The page is read by a screen reader, in Arabic, at 320 px, in dark, and without its pictures.
- It weighs less than 60 KB without pictures and its fonts.
