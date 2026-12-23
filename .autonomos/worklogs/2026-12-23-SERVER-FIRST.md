# Server first: one delivery rule (2026-12-23)

The owner put the principle into words: Postdot is a server, and the web app is one client among
others (mobile app, CLI, MCP, API). Someone must be able to install it, connect accounts and
publish without opening the web app. Rules and defaults therefore live in the server.

## Done

- `defaultDeliveryMode` in `@postdot/core`: automatic once an account is connected (also while its
  sign-in waits to be renewed), manual otherwise. The post store applies it when `deliveryMode` is
  left out, and each channel in the channel list announces it.
- `deliveryMode` is optional when creating a post or adding destinations.
- The composer and the mobile app read the announced value instead of their own rule.
- An explicit choice to publish by hand carries over to the channels added after it.
- Scheduling still needs `publication:dispatch` for an API key, whatever the mode.

## What still needs the web app

- Connecting an account through a provider's authorization page (X, LinkedIn, Facebook, Instagram,
  Mastodon, Bluesky, YouTube): the start routes accept only a browser session.
- Already possible without it: installing, creating the administrator and a first API key
  (`postdot instance bootstrap --issue-api-key`), and connecting accounts that use a token.
