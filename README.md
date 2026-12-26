<p align="center">
  <img src="apps/docs/public/icon.svg" width="80" height="80" alt="Postdot" />
</p>

<h1 align="center">Postdot</h1>

<p align="center">Self-hosted social publishing for you and your agents.</p>

<p align="center">
  <a href="https://postdot.app/docs/installation">Install Postdot</a> ·
  <a href="https://postdot.app/docs">Documentation</a> ·
  <a href="https://postdot.app">Website</a> ·
  <a href="https://postdot.app/docs/releases">Release notes</a> ·
  <a href="https://x.com/postdotapp">X</a>
</p>

![Postdot Studio: composing a publication with channel previews](apps/docs/public/product/compose-light.webp)

Write once, adapt each channel and schedule the result. Do it in Studio, or let an agent
prepare drafts for your review.

## Start here

1. **Install.** With Docker on your machine, run
   `curl -fsSL https://postdot.app/install.sh | sh`, then open the link it prints to create
   your account. Your posts and media stay in one volume you can back up.
   [Install guide](https://postdot.app/docs/installation)
2. **Connect your channels.** Sign in to Bluesky, Mastodon, X, LinkedIn, Facebook,
   Instagram, YouTube, Telegram, Discord or DEV.to, or add a channel you publish by hand.
   [Connection guides](https://postdot.app/docs/providers)
3. **Write and schedule.** Write a post, adapt the text, media and time for each channel,
   then follow the calendar and the queue as they go live.
   [Publish your first post](https://postdot.app/docs/first-publication)
4. **Let your agent help.** Connect your AI assistant in Studio so it can read your
   projects and prepare drafts for your review. Agents draft by default; you choose
   when one may schedule or publish.
   [Connect your agent](https://postdot.app/docs/connect-your-agent)

**Connect your agent:** point your MCP client at `https://your-postdot.example.com/mcp`
with a key limited to drafting ([setup guide](https://postdot.app/docs/mcp)).

## Also in Postdot

- **Integrations:** [CLI](integrations/cli/), [API](https://postdot.app/docs/reference),
  [MCP](https://postdot.app/docs/mcp), [webhooks](https://postdot.app/docs/webhooks),
  [agent skills](skills/) and [n8n](integrations/n8n/).
- **Assistant:** find posts, ask for drafts, attach library media or paste images,
  optionally dictate messages and review schedules in private conversations alongside
  Studio. Switch between the providers and models your administrator connects (OpenAI,
  Anthropic, Google Gemini, OpenRouter or your own server) from the conversation. Changes
  to delivery, media added to existing posts and changes in other projects wait for your
  approval
  ([guide](https://postdot.app/docs/assistant)).
- **Phone:** an Android app for your own installation, as an APK on each
  [release](https://github.com/postdot/postdot/releases)
  ([guide](https://postdot.app/docs/mobile-app)).
- **Image editor:** layers, templates, drawing and photo filters. Designs stay editable, and
  agents can make them too ([overview](https://postdot.app/features/image-editor)).
- **Organization:** keep each campaign in its own project and share channels across
  projects. Prepare and review posts with the media library and publication queue.
- **Sign-in:** two-factor authentication, passkeys and single sign-on with your own
  identity provider, [configured in Studio](https://postdot.app/docs/sign-in-and-security).
- **Languages:** English, French, Spanish, German, Italian, Portuguese, Dutch, Polish, Japanese, Simplified Chinese, Korean, Indonesian, Russian, Turkish, Vietnamese, Thai, Hindi, European Portuguese, Arabic, Persian and Urdu in Studio.

## Self-hosting

Start with SQLite and local media. Studio, the API, scheduler and publication worker
run in one service, and administrators can make and restore backups
from Studio. The same Docker image also works with PostgreSQL or S3-compatible storage. You can [move your data](https://postdot.app/docs/transfer) as your setup changes
or run [coordinated Postdot servers](https://postdot.app/docs/postgresql) with PostgreSQL and S3.

Keep [Assistant transcripts](https://postdot.app/docs/assistant#where-conversations-are-stored)
on persistent storage and back them up separately.

Start with the [Docker Compose guide](https://postdot.app/docs/installation)
and check the [account requirements](https://postdot.app/docs/provider-configuration)
for the platforms you want to connect. When something fails, Studio's
[Diagnostics](https://postdot.app/docs/diagnostics) page checks the installation and
prepares a report you can share. Postdot is on 0.x: the
[stability page](https://postdot.app/docs/stability) explains what each release promises,
and the [release notes](https://postdot.app/docs/releases) cover changes and upgrades.

## Help, feedback and contributing

Postdot grows with the people who use it. If something breaks or you need a feature,
[open an issue](https://github.com/postdot/postdot/issues/new/choose). We read every one and
do our best to respond and fix things fast. Your feedback, suggestions and reports shape what
comes next. [Get help](https://postdot.app/docs/help) lists what to include.

[Contributing](CONTRIBUTING.md) ·
[Development setup](https://postdot.app/docs/contributing) ·
[Discussions](https://github.com/postdot/postdot/discussions) ·
[Security](SECURITY.md)

Follow Postdot on [X](https://x.com/postdotapp) and [YouTube](https://www.youtube.com/@postdotapp).

Licensed under [AGPL-3.0-only](LICENSE).
See [third-party notices](THIRD_PARTY_NOTICES.md) for other code and assets.

## Other projects

Related open-source projects by [Hakim Saoudi](https://github.com/saoudi-h):

- [Solar Icons](https://solar-icons.dev/?utm_source=github&utm_medium=readme&utm_campaign=postdot): an icon catalogue in six styles, with packages for major frameworks
- [RateLock](https://ratelock-docs.vercel.app/?utm_source=github&utm_medium=readme&utm_campaign=postdot): rate limiting for Node.js, Bun and other runtimes
- [tw-screens](https://github.com/saoudi-h/tw-screens): responsive breakpoint hooks inspired by Tailwind CSS
- [Autonomos](https://github.com/saoudi-h/autonomos): a protocol that gives AI coding agents structured project context
- [Tala Tools](https://github.com/saoudi-h/tala-tools): shared lint, format, TypeScript and build configurations
