<p align="center">
  <img src="apps/docs/public/icon.svg" width="80" height="80" alt="Postdot" />
</p>

<h1 align="center">Postdot</h1>

<p align="center">Self-hosted social publishing for you and your agents.</p>

<p align="center">
  <a href="https://postdot.app/docs/installation">Get started</a> ·
  <a href="https://postdot.app">Website</a> ·
  <a href="https://postdot.app/docs">Documentation</a> ·
  <a href="https://postdot.app/docs/releases">Release notes</a> ·
  <a href="https://x.com/postdotapp">X</a>
</p>

![Postdot Studio: composing a publication with channel previews](apps/docs/public/product/compose-light.webp)

Write, adapt and schedule publications across your channels. Use Studio in your
browser, connect your agent, or build publishing into your own workflows.

- **Publishing:** separate text, media and schedules for each destination, with
  automated and manual channels in the same calendar. View channel-specific previews
  and manage published posts on [supported platforms](https://postdot.app/docs/providers/provider-capabilities).
- **Organization:** projects, shared channels, a media library and a publication queue.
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
- **Sign-in:** two-factor authentication, passkeys and single sign-on with your own
  identity provider, [configured in Studio](https://postdot.app/docs/sign-in-and-security).
- **Languages:** English, French, Spanish, German and Italian in Studio.

## Self-hosting

Use SQLite or PostgreSQL with the same Docker image. Keep media locally or in
S3-compatible storage, and [move between them](https://postdot.app/docs/transfer)
as your setup changes. The dashboard, API, scheduler and publication worker run
in one service; [coordinated Postdot servers](https://postdot.app/docs/postgresql) are
available with PostgreSQL and S3.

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

Postdot grows with the people who use it. Something missing, or not working as you expect?
[Open an issue](https://github.com/postdot/postdot/issues/new/choose): we read every one and do
our best to respond and fix things fast. Your feedback, suggestions and reports shape what comes
next. [Get help](https://postdot.app/docs/help) lists what to include.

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
