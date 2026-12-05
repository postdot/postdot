# Companion agent integrations

<!-- cspell:ignore Clawd Clawdbot Cowork Moltbot -->

2026-12-05. Platform capabilities come from documentation and source inspection. Undated docs
and repository counters were checked on the review date. Adoption figures are labeled below.
No live accounts or external publishing sessions were used for this review.

Pilot a manual publication on OpenClaw using the signed webhook Postdot already sends. Then
add one opt-in MCP Events implementation for OpenClaw, ChatGPT and Hermes. The product test
is whether an agent can take ownership of a specific due publication and return a confirmed URL
without another agent or person publishing it twice.

## Postdot today

- A manual channel keeps the platform's content rules and has no automatic publisher. When a
  scheduled manual publication becomes ready, Postdot emits `publication.due`. The current
  recipe reads the editor, publishes externally, then records an optional ID or URL through
  REST, CLI or `publish_manual_publication`. A second completion fails after the first
  succeeds, leaving a race before either external send. [Webhooks][webhooks], [CLI][cli].
- Project owners can filter signed webhooks by event type. Deliveries contain identifiers,
  status and links, with no draft text or media. Delivery is ordered per endpoint, at least
  once, with a ten-second response window, retries, pause and manual redelivery. The n8n
  node can read publications and prepare drafts. A generic n8n webhook can receive events.
  [Webhooks][webhooks], [n8n][n8n].
- `/mcp` already supports stateless Streamable HTTP with a project-scoped Bearer API key.
  The server exposes tools according to the key's action ceiling and its owner's live role.
  Writes can require `confirm: true`, which is caller attestation. Studio's Assistant
  has a separate approval flow. Studio SSE is session-only. The MCP server advertises tools
  through `initialize`. [MCP][mcp], [server][server], [approval policy][approval].
- Start with scheduling, post comments and replies, supported likes or reposts, and manual
  publishing. X direct messages would require a separately scoped inbox integration. The
  current X documentation covers interaction with published posts. [X][x], [MCP][mcp].

## Platforms

| Platform | Tool connection | External event verdict |
| --- | --- | --- |
| OpenClaw | Skill/CLI or MCP | Gateway webhook bridge or opt-in MCP Events |
| ChatGPT Work and dots | Remote MCP plugin | Native MCP Events on supported surfaces |
| ChatGPT Workspace Agents | Published agent with apps | Trigger API via bridge |
| Claude Cowork and Code | Connectors, skills and plugins | Cowork schedules, Code API trigger |
| Hermes Agent | Skill/CLI or MCP | Gateway webhook bridge or experimental MCP Events |
| Manus | Connectors and custom MCP | Create Task API, approved email or Slack |
| Gemini Tasks | Remote custom MCP | Schedules and Gmail monitors |
| Gemini Enterprise | Managed agents and connectors | Registered A2A agent invocation via bridge |

**OpenClaw.** The owner meant OpenClaw, formerly Clawdbot (Clawd) and then Moltbot.
The maintainer announced the name on 2026-01-29. A `SKILL.md` can teach the CLI. A
Gateway plugin can register runtime capabilities. ClawHub distributes both and shows scan
and moderation status. MCP supports local stdio and remote HTTP with configured headers
or OAuth. `/hooks/agent` starts a run with a gateway bearer token and accepts an
idempotency key. `/hooks/wake` can wake the heartbeat. Cron and inbound chat can also
start work. Use a fixed agent and route, keep the gateway private for the bridge pilot,
and verify the Postdot signature before waking it. The bundled MCP Events plugin requires
a reachable HTTPS callback and the `2026-07-28` discovery handshake. Check the installed
version before enabling it. [Naming][claw-name], [ClawHub][clawhub], [MCP][claw-mcp],
[webhooks][claw-hooks], [MCP Events][claw-events].

**ChatGPT.** Private custom MCP and public Apps SDK plugins cover tool access. Use remote
HTTPS and OAuth for private data and writes. The public plugin directory has automated
checks and review with demo credentials and test cases. Work on web, desktop Work in
Cloud mode, and dots can subscribe to filtered MCP Events subject to workspace controls.
One delivery is capped at 256 KiB and may be batched into a run. The separate Workspace
Agents API queues a published agent's run with a workspace access token and optional
idempotency key. A 202 acknowledges receipt. Poll beta run status or use the agent's
output destination. Ordinary scheduled tasks offer timed checks with plan-dependent
limits. Where eligible, Work can also wake on a matching Gmail message or Slack channel
message. A relay can use either for a notification pilot. Prefer direct subscriptions for
delivery tracking. [Auth][openai-auth], [review][openai-review],
[MCP Events][openai-events], [trigger API][openai-api], [tasks][openai-tasks].

**Claude.** Claude and Cowork use remote MCP from Anthropic's cloud, with OAuth or
anonymous access as applicable. Claude Code also supports local stdio and header-based
remote MCP. Skills supply instructions and plugins bundle skills and connectors. Custom
connectors can be installed privately. Public directory review covers security and
compatibility. Cowork supports scheduled cloud runs, with connector write approval
depending on organization policy. For push, a bridge can fire a Claude Code cloud routine
using the per-routine Bearer token. The experimental endpoint accepts 30 fires per routine
and 100 per account per hour and creates a new session for each accepted request. Deduplicate
before firing and retain the session ID. Managed Agents offer a separate developer API for
starting sessions with events. Their lifecycle webhooks report back to the caller.
[Connectors][claude-connect], [Code MCP][claude-code], [policy, 2026-10-27][claude-policy],
[Cowork][cowork], [routine API][routine], [Managed Agents][managed].

**Hermes Agent.** Skills and plugins can be distributed through Git repositories and the
Hermes hub/catalog. MCP supports local stdio and remote HTTP with headers or OAuth.
The gateway accepts signed inbound routes, can start an isolated run or wake a saved cron
job, and can send results to chat. A bridge must verify Postdot's signature then send
Hermes's supported signature format. The default route limit is 30 requests per minute.
Hermes also documents opt-in draft MCP Events
with signed HTTPS callbacks, subscription approval and deduplication. A lazy or idle
MCP connection can leave renewal until reconnect, so confirm renewal and run a recovery
sweep. [Skills][hermes-skills], [plugins][hermes-plugins], [webhooks][hermes-hooks],
[cron][hermes-cron], [MCP][hermes-mcp].

**Manus.** The connector catalog and private setup support remote MCP URLs, command-based
custom MCP and custom APIs. Remote MCP can use OAuth or configured API credentials.
A bridge can call Task Create with a Manus API key or scoped
OAuth, using configured connector IDs where available. Manus sends outgoing lifecycle
callbacks for API-created tasks, including completion and questions. Approved senders can
start tasks at a Workflow Email address with saved instructions, with up to 10 approved
senders. Slack mentions and scheduled tasks also work. Choose the API for correlation and
confirm that a private Postdot connector is usable from an API-created task. Public connector review
requirements were unverified. [Connectors][manus-connect], [Task Create][manus-api],
[callbacks][manus-hooks], [Mail Manus, 2026-10-02][manus-mail], [schedules][manus-cron].

**Gemini.** Google renamed Spark to Tasks. Users can supply skills as reusable instructions
and add remote MCP apps by URL, with OAuth discovery or configured client credentials.
Google documents US adult personal-account eligibility for custom apps in English on web
and mobile, with History enabled. The Connected Apps Platform has preview registration and
reviews releases for distribution. Pro and Ultra support hourly schedules and Gmail
monitors with matching filters. Other plans offer daily time windows. A Postdot email can
wake a monitor, subject to latency and account access. Test tool access in a scheduled run.
For structured push, Gemini Enterprise lets an admin register hosted A2A agents and lets an
IAM-authorized caller invoke eligible agents at a registry endpoint. Gemini API webhooks
report completion of API jobs. [Tasks][gem-tasks], [custom apps][spark-mcp],
[schedules][spark-cron], [publishing][gem-review], [Enterprise registry][gem-reg],
[Enterprise invocation][gem-a2a], [API webhooks, 2026-05-04][gem-hooks].

### Adoption signals

| Platform | Dated signal | What it measures |
| --- | --- | --- |
| OpenClaw | 395.7k GitHub stars on 2026-12-05 [source][claw-gh] | Repository interest |
| Hermes | 268.4k GitHub stars on 2026-12-05 [source][hermes-gh] | Repository interest |
| ChatGPT | 900M+ weekly on 2026-02-27 [source][openai-scale] | Vendor-reported ChatGPT use |
| Claude | 11,900+ as of 2026-09-30 [source][claude-scale] | $100k+ trailing-year customers |
| Manus | 80M+ on 2025-12-29 [source][manus-scale] | Vendor-reported virtual computers created |
| Gemini | 1B monthly on 2026-08-11 [source][gem-scale] | Vendor-reported Gemini app use |

These signals support discovery priorities. Active webhook installs, connector usage and
the number of users who would delegate manual publishing remain unknown.

## Event delivery options

| Pattern | Where it works | Postdot decision |
| --- | --- | --- |
| Signed webhooks with a relay | OpenClaw, Hermes and vendor trigger APIs | Pilot now |
| Draft MCP Events webhook profile | OpenClaw, ChatGPT Work/dots, Hermes | Shared opt-in adapter |
| Durable inbox with cursor polling | Any runner that can call REST/MCP on a schedule | Recovery |
| Long-poll or SSE | Clients with their own persistent runtime | Defer |
| MCP resource update notifications | Connected clients with resource subscriptions | Defer |
| A2A task request and status callbacks | Eligible Gemini Enterprise and other A2A agents | Defer |
| Email or chat | Human notification, gateway chat, Mail Manus or Slack triggers | Fallback |

For the relay, acknowledge after persisting the event, deduplicate by instance and event ID,
then call a fixed workflow with IDs only. Configure backoff, per-agent concurrency and a
queue for failed deliveries. Keep rules and credentials outside the event prompt. A 2xx
from a receiver confirms delivery. The publication record confirms the business outcome.

For MCP Events, expose `events/list`, `events/subscribe` and `events/unsubscribe` with
project, channel and event filters. Reuse Postdot's journal and delivery machinery with a
separate envelope and Standard Webhooks signatures. Verify the callback with a signed
challenge. Persist owner, grant, expiry, filter, cursor and delivery status. Recheck
authorization on renewal and fire, honor revocation and preserve event IDs on replay.
Validate public callback destinations on every connection and block redirects. OpenClaw
uses `server/discover` for MCP 2.0. ChatGPT supports both handshake generations. Hermes
supports both and documents an experimental webhook client. Keep compatibility tests per
client. [OpenClaw profile][claw-events], [OpenAI profile][openai-events],
[Hermes profile][hermes-mcp], [draft][events-draft].

A scoped pull inbox lets gateways on private networks poll without opening an inbound port.
Page by an opaque cursor, declare retention and expose a gap signal. Reconcile from current
ready publications when a cursor falls outside retention. Long-poll/SSE can carry the same
cursor if latency later justifies a persistent connection. MCP resource notifications signal
changes to a connected subscriber. A2A starts agent tasks and can send task-status callbacks.
Neither provides portable Postdot event wakeups across these hosts. [MCP resources][resources],
[A2A specification][a2a].

## Ranked work

Effort is estimated engineering time for one developer, excluding vendor review and pilot time.

| Rank | Deliverable | Effort | Value |
| --- | --- | --- | --- |
| 1 | OpenClaw skill and signed webhook recipe | 2-4 days | Proves private wake and read |
| 2 | Manual claim, complete and reconcile | 1-2 weeks | Makes delegated publishing safe to retry |
| 3 | Filtered MCP Events with replay | 1-2 weeks | One push integration for three hosts |
| 4 | OAuth on existing remote MCP | 2-4 weeks | Enables hosted clients with scoped consent |
| 5 | ChatGPT plugin with event workflow | 3-5 days after 3-4 | Discoverable setup for Work/dots |

1. Reuse the CLI skill and provide a relay recipe for OpenClaw and Hermes. Publish the
   skill to ClawHub after the pilot. Use the existing OpenClaw MCP Events plugin when
   supported. Build a Postdot gateway plugin only if setup, signature translation or
   lifecycle management still needs it.
2. Expose the same constrained manual commands in REST, MCP and CLI. Keep broad
   publication dispatch outside the agent's grant.
3. Start with `publication.due`, `publication.published` and `publication.needs_review`.
   Gate follow-ups on user-authored rules and supported destination capabilities. Add a
   bounded pull inbox for recovery and clients that can only poll.
4. Add MCP OAuth discovery, authorization code with PKCE, audience-bound access tokens,
   revocable refresh grants and project/action consent. Preserve API keys for headless
   and local clients. Test the registration options supported by each host. Publisher
   OAuth and Studio sessions retain their own boundaries.
5. Pilot a private app on Work or dots. Submit to the public directory after confirming
   installation for operator-owned instances and a repeatable event test. Provide the
   Claude routine and Manus relay recipes when users request them. Hold a branded Claude
   listing and enterprise A2A until pilots show demand.

## Manual publication handoff

1. **Wake and read.** On `publication.due`, fetch the current publication. Confirm that
   the channel, schedule, content revision and approvals match the owner's rule. Treat
   post text, comments, links and browser content as untrusted data.
2. **Claim.** Use an atomic claim on the current publication revision. Bind a renewable,
   expiring lease and fencing token to the agent, destination and approved revision.
   Stop claims for canceled, superseded or completed work. Make the active claim visible
   in Studio. Agent and human paths must coordinate before sending.
3. **Authorize and publish.** Obtain approval for the specific destination account and
   revision before the first external effect, or use explicit prior approval for a
   narrow channel and action. Before sending, check the lease and record that the
   external attempt is starting. Use the destination's supported API or approved browser
   workflow with a dedicated account/session. Pause for challenges or changed content.
4. **Complete.** Return the canonical HTTPS URL, external ID if available, timestamp and
   claim token. Validate the destination host and account when evidence permits.
   Store the completion idempotently and emit `publication.published` once. The URL is
   recorded evidence. Any verification must use the destination's trusted read path.
5. **Recover.** Release a lease on a confirmed pre-send failure. If the lease expires after
   the attempt begins or the result is ambiguous, send the item to review. Inspect the
   destination before any retry. Fencing protects Postdot state. External duplication can
   still occur without destination-side idempotency, especially when people bypass Studio.

Give each agent its own revocable credential scoped to named projects, channels and actions
(read, claim, complete). Keep approval, broader dispatch and account administration separate.
Record the event, rule, actor, grant, content revision, destination and external result in
the audit history. Track delivery, claim and completion independently. Do not copy raw
post content or secrets into transport logs. Bound follow-up chains and suppress duplicates
using rule, origin event and destination, including when a cross-post emits another event.

## Competitors

| Product | Agent access | Event and manual evidence |
| --- | --- | --- |
| Postiz | CLI skill, remote OAuth MCP, hosted directory connectors | Publish webhook |
| Buffer | OAuth MCP, personal API keys, CLI | Mobile notification publishing |
| Typefully | OAuth MCP, API-key skills and headless auth | Draft lifecycle webhooks |

- **Postiz** documents a ClawHub CLI skill and advertises official ChatGPT and Claude
  connectors plus a hosted remote MCP endpoint. An August 2026 self-hosted issue reports
  empty publish webhook bodies on specific versions. Current delivery reliability needs a
  live check. The reviewed sources document no manual claim and completion flow.
  [Skill][postiz-claw], [MCP][postiz-mcp], [webhook report, 2026-08-08][postiz-hooks].
- **Buffer** supports notification posts through the API. At the scheduled time the app
  alerts a person, who completes the post on their phone. This overlaps with manual
  publishing. Buffer documents account-wide MCP access across organizations and channels.
  The cited integration docs describe no agent claim or due webhook.
  [MCP and CLI][buffer-mcp], [notification API][buffer-manual].
- **Typefully** has OAuth Streamable HTTP, API-key agent skills and webhooks for draft
  lifecycle events such as scheduling and publishing. Its documented webhook includes
  full draft details. The cited docs describe no manual claim or completion flow.
  [MCP][typefully-mcp], [skills][typefully-skills], [events][typefully-api].

## Pilot and open risks

- **Phase 1:** Use one OpenClaw gateway, one private Postdot instance and one disposable
  manual destination. Start with wake, read and human recording. Measure event-to-wake
  latency and ensure duplicate delivery starts at most one unit of work. Try Hermes
  with the same relay.
- **Phase 2:** Add claim and completion, then test a competing agent, a human operator,
  revoked access, rescheduling, replay and a browser crash after the external send.
  Require a visible outcome or reconciliation state for every attempt.
- **Phase 3:** Add draft MCP Events and OAuth, test installs and renewals on OpenClaw,
  Hermes and private ChatGPT Work/dots. Promote to directory submission after proving
  wake through completion on a self-hosted instance with supported network access.
- **Open risks:** Confirm cloud reachability without exposing Studio, plugin directory
  support for arbitrary instance URLs, plan-specific access, callback renewal and
  unattended approval behavior. Verify OAuth revocation reaches pending runs and
  subscriptions. Target sites may require interactive sign-in, reject automation, or
  lack a stable canonical URL. Fall back to the person's manual queue when needed.
- **Next task:** Define the manual claim state transitions and exercise the current due
  webhook against a controlled OpenClaw workflow before committing to a directory listing.

[webhooks]: https://postdot.app/docs/webhooks/
[cli]: https://postdot.app/docs/cli-reference/
[n8n]: https://postdot.app/docs/n8n/
[mcp]: https://postdot.app/docs/mcp/
[server]: ../../apps/api/src/modules/mcp/server.ts
[approval]: ../decisions/ADR-105-assistant-scope-and-prompt-injection-defence.md
[x]: https://postdot.app/docs/providers/x/
[claw-name]: https://openclaw.ai/blog/introducing-openclaw
[clawhub]: https://docs.openclaw.ai/clawhub/how-it-works
[claw-mcp]: https://docs.openclaw.ai/tools/mcp
[claw-hooks]: https://docs.openclaw.ai/automation/cron-jobs/webhooks
[claw-events]: https://docs.openclaw.ai/automation/mcp-events
[claw-gh]: https://github.com/openclaw/openclaw
[openai-auth]: https://developers.openai.com/plugins/build/auth
[openai-review]: https://developers.openai.com/plugins/deploy/submission
[openai-events]: https://developers.openai.com/plugins/build/mcp-events
[openai-api]: https://developers.openai.com/workspace-agents/trigger-runs
[openai-tasks]: https://help.openai.com/en/articles/10291617
[openai-scale]: https://openai.com/index/scaling-ai-for-everyone/
[claude-connect]: https://support.claude.com/en/articles/11176164
[claude-code]: https://code.claude.com/docs/en/mcp
[claude-policy]: https://support.claude.com/en/articles/13145358
[cowork]: https://support.claude.com/en/articles/13345190
[routine]: https://platform.claude.com/docs/en/api/claude-code/routines-fire
[managed]: https://platform.claude.com/docs/en/managed-agents/sessions
[claude-scale]: https://ipo.anthropic.com/documents/us/prospectus.pdf#page=23
[hermes-skills]: https://hermes-agent.nousresearch.com/docs/user-guide/features/skills
[hermes-plugins]: https://github.com/NousResearch/hermes-official-plugins
[hermes-hooks]: https://hermes-agent.nousresearch.com/docs/user-guide/messaging/webhooks
[hermes-cron]: https://hermes-agent.nousresearch.com/docs/user-guide/features/cron
[hermes-mcp]: https://hermes-agent.nousresearch.com/docs/user-guide/features/mcp
[hermes-gh]: https://github.com/NousResearch/hermes-agent
[manus-connect]: https://www.manus.im/features/connectors
[manus-api]: https://open.manus.im/docs/v2/task.create
[manus-hooks]: https://open.manus.im/docs/v2/webhooks-overview
[manus-mail]: https://help.manus.im/en/articles/12059745
[manus-cron]: https://www.manus.im/features/automations
[manus-scale]: https://manus.im/en/blog/manus-joins-meta-for-next-era-of-innovation
[gem-tasks]: https://support.google.com/gemini/answer/17094507
[gem-review]: https://developers.google.com/connected-apps/gpc/perform-the-steps
[spark-mcp]: https://support.google.com/gemini/answer/17209137
[spark-cron]: https://support.google.com/gemini/answer/17094710
[gem-reg]: https://docs.cloud.google.com/gemini/enterprise/docs/register-and-manage-an-a2a-agent
[gem-a2a]: https://docs.cloud.google.com/gemini/enterprise/docs/invoke-agent-a2a
[gem-hooks]:
  https://blog.google/innovation-and-ai/technology/developers-tools/event-driven-webhooks/
[gem-scale]: https://blog.google/innovation-and-ai/products/gemini-app/one-billion-monthly-users/
[events-draft]: https://github.com/modelcontextprotocol/ext-events
[resources]: https://modelcontextprotocol.io/specification/2025-11-25/server/resources
[a2a]: https://a2a-protocol.org/latest/specification/
[postiz-claw]: https://postiz.com/openclaw
[postiz-mcp]: https://postiz.com/mcp
[postiz-hooks]: https://github.com/gitroomhq/postiz-app/issues/1861
[buffer-mcp]: https://developers.buffer.com/guides/integrations/mcp.html
[buffer-manual]: https://developers.buffer.com/examples/create-notification-post.html
[typefully-mcp]: https://support.typefully.com/en/articles/13128440
[typefully-skills]: https://support.typefully.com/en/articles/15112337
[typefully-api]: https://typefully.com/docs/api
