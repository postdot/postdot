# Postdot in the browser

Your own Studio in a panel beside the page you are on, open on the Assistant. Ask it to answer, write or
publish there: it does it as you, to the end. You choose how far it goes alone and on which sites. From the
menu of a page you can also hand it a selection or a picture, or start a post from it. What the extension
may do, and why, is in [SPEC-031](../../.autonomos/specs/SPEC-031-browser-extension.md).

An administrator turns it on in Studio, under Labs: "Assistant in your own tab".

It is not in the Chrome Web Store yet. To load it in Chrome, Edge, Brave or another Chromium:

1. `bun install`, then `bun run --cwd apps/extension build`.
2. Open `chrome://extensions`, turn on Developer mode, choose "Load unpacked" and pick
   `apps/extension/dist`.
3. Press the Postdot icon and type the address of your Postdot.

To load it in Firefox 140 or later, Zen or LibreWolf:

1. `bun install`, then `bun run --cwd apps/extension build:firefox`.
2. Open `about:debugging#/runtime/this-firefox`, choose "Load Temporary Add-on" and pick
   `apps/extension/dist-firefox/manifest.json`. The browser forgets it when it closes.
3. Press the Postdot icon: the panel opens in the sidebar.

The server must be the same version of the repository, or later: it decides which extension may show
Studio. Studio must be served by that server, not by static hosting.

`bun run test:e2e:extension` runs it in a real Chromium against a real server
(`bunx playwright install --no-shell chromium` once, or `POSTDOT_E2E_CHROMIUM=/usr/bin/chromium`).
