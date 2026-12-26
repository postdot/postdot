# Postdot in the browser

Keeps a page, a selection or a picture as a draft or an idea in your own Postdot. For a post you
publish by hand, it opens the network's composer already filled (X and daily.dev), then records that
you published it. You always press the network's own button. With the Labs feature on, you can also
lend one tab to the Assistant, which asks before it presses anything. What the extension may do, and
why, is in [SPEC-031](../../.autonomos/specs/SPEC-031-browser-extension.md).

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

The server must be recent enough to grant pictures to the extension: the same version of the
repository, or later.

`bun run test:e2e:extension` runs it in a real Chromium against a real server
(`bunx playwright install --no-shell chromium` once, or `POSTDOT_E2E_CHROMIUM=/usr/bin/chromium`).
