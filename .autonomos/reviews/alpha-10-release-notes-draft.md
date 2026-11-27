# 0.1.0-alpha.10 release notes (draft)

## Studio

- Existing drafts save text changes automatically. Schedule and delivery-mode changes take
  effect immediately and offer Undo. For scheduled publications, text changes wait for Apply
  in the bottom bar, where you can also discard them. Studio recovers compatible unsaved
  text after an interruption and gives a single notice when someone else saved a newer version.
- A post created through the API that has never been applied offers Apply in Studio.
- Write thread replies and edit channel options in the post card. Closed option menus show the
  selected label, and DEV.to options and AI disclosure choices are translated.
- The browser window scrolls while the header stays in place. The media search field has its
  own row on phones. Icon-only buttons show action labels and popovers have more room.
- The Groups tab uses the same layout as other settings and translates the default group
  names. Changed project time zone and identity fields share a bottom bar with one Save and
  one Discard changes action. Email and single sign-on settings share a bar in System,
  and account profile changes keep their Save action visible.
- Pages open in the selected interface language. Dates and numbers use the same locale.

## Assistant

- Enable Assistant in System and connect OpenAI, Anthropic, Google Gemini, OpenRouter or an
  OpenAI-compatible model server. Set the available models, default and usage limits.
- Switch between Studio and Assistant, or keep both visible on larger screens. Open a result
  beside the conversation. On a phone, open the result and return with Back to conversation.
- Keep several private conversations. Search by title, rename, pin or delete them, and pick a
  model for each one. Type `@` to reference a project, post, publication or channel.
- Ask the assistant to find work or create drafts. Scheduling, moving, cancelling, retrying,
  deleting drafts and recording manual delivery wait for your approval, even after a restart.
  The assistant acts with your Postdot access and uses project time zones.
- Answers stream in Markdown and can include channel previews, publication lists, calendar
  extracts, charts from saved engagement data and selectable replies.

## Publishing

- Update a channel to newer shipped rules from Studio. Review the proposed changes before
  applying them. The API and MCP can prepare the same upgrade.
- Mark a scheduled manual publication as published before its scheduled time if you posted it
  early. This works in Studio, the API, MCP and the CLI.
- Subscribe to signed project webhooks for post and publication events. The
  `publication.due` event fires when a scheduled manual publication reaches its time.
- Postdot retries automatic webhook delivery in order for up to three days, then pauses the
  subscription and alerts project owners. The alert names the destination host and links to
  settings. Owners with email alerts for failures also get an email. Tests and manual
  redeliveries have their own log entries and keep the automatic retry window intact.

## Administration

- Add an authenticator app under personal Security settings. Save the ten backup codes and
  choose whether to trust a device for 30 days. Administrators can require two-factor
  authentication for password sign-in. API keys keep their existing access.
- Add, rename or remove passkeys in personal settings and use a passkey to sign in. Passkeys
  are tied to the Studio origin.
- Configure single sign-on with an OpenID Connect provider in System. Postdot links accounts
  by verified email. New people need an invitation unless you enable automatic account creation.
- Open Diagnostics to check the database, background work, media storage, email, the sign-in
  provider, platform hosts, clock and disk space. See problems from the last 14 days and
  preview a report that leaves out secrets, addresses, project names and content.

## API, MCP and CLI

- Project owners can manage and test webhooks, inspect deliveries and redeliver with
  `webhook:manage`. Use the API, MCP or `postdot webhooks`.
- Configure sign-in security, single sign-on and assistant models through the API, MCP and
  `postdot settings`. Run installation checks and retrieve problems or the report through
  the API, MCP or `postdot diagnostics`.
- The Postdot Trigger node for n8n creates a project webhook when a workflow is activated,
  verifies incoming signatures and removes the webhook when the workflow is deactivated.
  Reactivating a workflow resumes its existing subscription if it is paused. The trigger
  ships on the n8n package's own npm release schedule.

## Self-hosting

- Opt into OpenTelemetry to export API logs and traces for HTTP requests, deliveries and
  platform calls. Diagnostics shows the configured exporter. Postdot excludes request headers,
  query strings, bodies and credentials and keeps trace propagation within Postdot.
- Deployment variables can seed single sign-on and assistant settings. Conversations require a
  single Postdot server. Back up the assistant directory separately if you need the transcripts.
- Back up your database and media and preserve your secrets before upgrading from alpha.9.
  Migrations 0005 through 0013 apply automatically on startup for webhooks, sign-in and security,
  Diagnostics, paused-webhook alerts and assistant settings and conversations.
- Administrators can use the offline `account reset-two-factor --email` command for recovery.
  Stop Postdot before running it. The command makes a backup and records the reset.
- New guides cover Assistant, webhooks, sign-in and security, Diagnostics and OpenTelemetry.

## Fixes

- Analytics keeps the date selector visible during empty periods. Manual due events and other
  non-metric actions no longer trigger a false incomplete-history warning or hide comparisons.
- Undo after inserting an emoji removes that emoji. Channel action menus close when their
  dialogs close. LinkedIn's preview footer has better contrast in dark mode.
- Errors use the server's reason and code when available. Unexpected server failures point to
  Diagnostics, and connection advice appears when Studio cannot reach Postdot.
- Channel lists omit the full profile configuration from each row.
