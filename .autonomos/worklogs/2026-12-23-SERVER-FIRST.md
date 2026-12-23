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

## Connection links

- `POST …/channels/:id/connection-links` returns a one-time address. `modules/connect` renders the
  page, starts the existing provider flow and shows the result. CLI `channels connect-link`, MCP
  `create_channel_connection_link`.
- The link stands in for its creator on three doors of its own channel only
  (`modules/connect/service.ts`), checked in `plugins/auth.ts`.
- The browser test found an older defect: connecting X with an application saved in the settings
  always failed on return, because the attempt did not remember the application. Fixed.
- Not tried with a real network. The choice of a Facebook Page is tested with a stand-in.

## A channel from the phone

- `GET /api/channel-profile-presets` says how each network is connected: through a link or with a
  key, which fields it takes, and whether the installation is ready for it. The app builds its
  form from that answer and knows no network by itself; an agent can do the same.
- Tried on an emulator: add a channel, open the page in Chrome, an unreachable server told in the
  app. The last step, connected, was simulated in the disposable database.

## Next

- The whole path on an empty server, from a terminal and MCP only.

## The whole path on an empty server

Installed, claimed and given a project from the CLI; an agent then created a channel, connected it
and published through MCP to a local receiver. No web page, no real network. What it ran into:

- `channels create --preset` listed 11 of 26 platforms: the CLI now takes any the server knows, and
  `--profile-file` for a custom channel.
- `--confirm` was required to create a project and unknown to other commands: accepted everywhere,
  required only where the effect lasts.
- A malformed request said nothing of the field at fault: the message now names the fields and
  rules, never the values.
- Open: with every capability, MCP announces 425 tools and 365 KB of descriptions.
