# Companion agent integrations

<!-- cspell:ignore Clawd Clawdbot Cowork iMessage Moltbot -->

2026-12-05. Platform capabilities come from documentation and source inspection. Undated docs
and repository counters were checked on the review date. Adoption figures are labeled below.
No live accounts or external publishing sessions were used for this review.

Pilot Grok Bot with a relay from Postdot's signed webhook to a saved Bot routine. Next,
use OAuth and MCP Events to let a ChatGPT dot subscribe directly. Then bring the same
manual publication handoff to OpenClaw and Hermes. The product test is whether an agent
can claim a due publication and return a confirmed URL without a duplicate send.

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
| Grok Bot | Custom MCP, skills or marketplace plugin | Bearer-authenticated routine webhook |
| ChatGPT dots | Shared ChatGPT remote MCP plugins | MCP Events and schedules |
| OpenClaw | Skill/CLI or MCP | Gateway webhook bridge or opt-in MCP Events |
| Hermes Agent | Skill/CLI or MCP | Gateway webhook bridge or experimental MCP Events |
| ChatGPT Work | Remote MCP plugin | Native MCP Events on supported surfaces |
| ChatGPT Workspace Agents | Published agent with apps | Trigger API via bridge |
| Claude Cowork and Code | Connectors, skills and plugins | Cowork schedules, Code API trigger |
| Manus | Connectors and custom MCP | Create Task API, approved email or Slack |
| Gemini Tasks | Remote custom MCP | Schedules and Gmail monitors |
| Gemini Enterprise | Managed agents and connectors | Registered A2A agent invocation via bridge |

### Grok Bot

SpaceXSI (xAI) launched Grok Bot on 2026-08-11. The owner was referring to this product.
A user signs in with a Cursor account, chooses New Bot, and assigns a name, job, sources
and approval boundaries. The Bot keeps role memory, runs on a persistent cloud computer,
and can coordinate with other Bots. It continues when the user's laptop closes. Users
can teach a browser task by demonstration and save the method as a skill. Delegating by
message, seeing work in the tool where it belongs, and intervening only at a decision
are the practical appeal. The vendor's launch testimonials illustrate that experience.
They provide no comparable productivity measure. [Launch][grok-launch], [setup][grok-setup],
[skills and routines][grok-skills], [FAQ][grok-faq].

| Question | Documented behavior |
| --- | --- |
| Direct push | Authenticated POST to a saved routine with per-routine Bearer key and JSON. |
| Other triggers | Time, Gmail, Bot email, Slack, Teams, GitHub, and selected apps. |
| Polling | Personal Bot watch checks a connected app or web page for changes. |
| MCP | Remote Streamable HTTP, legacy SSE, and stdio on the cloud computer. |
| MCP auth | Static headers or OAuth 2.1 with PKCE and refresh. |
| MCP Events | The Bot docs explicitly list subscriptions and MCP Events as unsupported. |

Ask the Bot to create a webhook routine and copy its URL and key from the routine.
HTTP 200 means acceptance. A filter may still suppress a run. The webhook docs specify
neither a completion callback nor request deduplication. Use the Postdot event ID and
track completion through Postdot. The 2026-12-01 trigger docs list 50 routines per Bot,
a five-minute schedule floor, 20 run records per routine, and 200 runs/hour per routine
or 300 across the user's routines. Runs rejected at those limits require a resend.
The separate Grok chat automation uses Standard Webhooks signatures. Use the Bot routine
endpoint for this integration. Bot OAuth supports pre-registered clients, dynamic
registration and Client ID Metadata Documents.
[Routine triggers][grok-triggers], [Bot MCP][grok-mcp],
[Grok chat webhooks][grok-chat-hooks].

Gmail and Calendar use the connected user account. Public X search is built in. The X
plugin provides private account reads such as DMs and bookmarks with X developer credits.
X Chat can reach the same Bot on eligible accounts, and tagging `@bot` on X can hand a
post to the primary Bot. Neither channel is needed for Postdot event delivery. The cloud
browser can sign in to a destination through Vault, 1Password or human takeover.
Browser sessions, files and command-line credentials on the personal cloud computer
are shared across the user's Bots. Use a dedicated test account and a connector header
instead of placing the Postdot key on that shared computer. Test the Bot's approval
behavior. Its docs say approvals from background runs expire after about 30 minutes.
[Computer and apps][grok-computer], [X plugin][grok-trouble], [X chat][grok-chat],
[X tag][grok-tag], [approval controls][grok-approvals].

Private installs can start with one custom MCP URL. Public distribution can use a reviewed
MCP URL or plugin repository submission. Marketplace links can install an app and prompt
for sign-in. Template links copy skills and routines into the recipient's account.
Keep routine credentials, instance URLs and account data out of public templates.
Team Bots require Team or Enterprise. Current unified X plans include Bot access from
Premium up, with pooled usage, and eligible legacy entitlements remain.
[Marketplace review][grok-submit], [templates][grok-setup], [1.0][grok-one],
[X plans][grok-plans].

### ChatGPT dots

OpenAI introduced dots on 2026-09-29 and announced expanded Plus, Pro, Business and
Enterprise access on 2026-12-02. Create one at `chatgpt.com/dots` or in the ChatGPT app,
name it, connect apps, and set a responsibility and action boundaries. A dot remembers
context, has its own cloud computer and browser, and can continue authorized tasks when
the user is away. It also does proactive research with read-only capabilities and can
suggest actions. Users review or pause background work through Activity. Optional local
computer access requires permission, an online device, and the desktop app.
[Launch][dots-launch], [December rollout][dots-rollout], [setup and limits][dots-help],
[privacy][dots-privacy].

| Question | Documented behavior |
| --- | --- |
| Direct push | Filtered MCP Events webhook subscriptions in eligible dot conversations. |
| Time | One-off reminders and recurring tasks, subject to account usage. |
| Messaging | ChatGPT, eligible Slack, voice and eligible Pro iMessage or RCS. |
| Tool access | Shared ChatGPT plugins, connected accounts, and cloud browser. |
| Public install | Reviewed plugin package with a stable public HTTPS MCP endpoint. |

A user installs or enables the Postdot plugin, authorizes the project, and asks the dot
to monitor a specific event and channel. The dot calls Postdot's MCP Events methods and
provides a signed callback destination. Postdot verifies the challenge and sends matching
events. The service can batch receipts, with a 256 KiB cap per delivery, and refreshes
subscriptions with a cursor. Inbound email at the dot's own address was still announced
as upcoming on 2026-12-02. Slack messages or mentions by people other than the owner
do not start work for their dot. Keep the Workspace Agents API scoped to that separate
product. Plus has a daily work allowance and delegated Work or Codex tasks draw on their
normal usage. Verify eligibility and runtime approvals on the pilot account.
[MCP Events][openai-events], [workspace controls][dots-admin], [rollout][dots-rollout],
[limits][dots-help], [Workspace Agents][openai-api].

Plugins share permissions across ChatGPT, Work, Codex and dots. Users can connect their
Gmail, calendar and other supported accounts. Browser sign-ins are separate from the
user's local browser, with optional approved password-manager fill or takeover. The
cited dot docs do not establish native private X access. For Postdot use OAuth with a
narrow project/action grant, even when the same app is used in other ChatGPT surfaces.
A private custom plugin can use remote HTTPS or test via Secure MCP Tunnel. Confirm
tunnel-backed event subscriptions in a real dot before recommending them. Public review
requires a stable public endpoint and a test account. Confirm how a directory listing
could serve operator-owned URLs before funding a public proxy.
[Plugin permissions][dots-faq], [plugin packaging][openai-package], [custom testing][openai-test],
[OAuth][openai-auth], [review][openai-review].

### Operator-run alternatives

**OpenClaw.** Formerly Clawdbot (Clawd) and then Moltbot.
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

**ChatGPT Work and Workspace Agents.** Work on web and desktop Work in Cloud mode can
also subscribe to filtered MCP Events. The Workspace Agents API queues a published
agent's run with a workspace access token and optional
idempotency key. A 202 acknowledges receipt. Poll beta run status or use the agent's
output destination. Ordinary scheduled tasks offer timed checks with plan-dependent
limits. Where eligible, Work can also wake on a matching Gmail message or Slack channel
message. A relay can use either for a notification pilot. Prefer direct subscriptions for
delivery tracking. [MCP Events][openai-events], [trigger API][openai-api], [tasks][openai-tasks].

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

The hosted products supply browser compute, identity, approvals and distribution. The
operator controls gateway placement, credentials and session isolation with OpenClaw and
Hermes. Both can run next to a private Postdot instance. Grok Bot's per-routine webhook
gives Postdot a push path before implementing MCP Events. Dots, OpenClaw and Hermes share
a draft event profile, with different discovery and callback requirements. A hosted
browser's access to a destination, or permission to post there after a background wake,
still needs a pilot for either hosted product.

### Adoption signals

| Platform | Dated signal | What it measures |
| --- | --- | --- |
| Grok Bot | 1M+ on Google Play on 2026-12-05 [source][grok-play] | Android download band |
| Dots | Expanded Plus and business access on 2026-12-02 [source][dots-rollout] | Eligibility |
| OpenClaw | 395.7k GitHub stars on 2026-12-05 [source][claw-gh] | Repository interest |
| Hermes | 268.4k GitHub stars on 2026-12-05 [source][hermes-gh] | Repository interest |
| ChatGPT | 900M+ weekly on 2026-02-27 [source][openai-scale] | Vendor-reported ChatGPT use |
| Claude | 11,900+ as of 2026-09-30 [source][claude-scale] | $100k+ trailing-year customers |
| Manus | 80M+ on 2025-12-29 [source][manus-scale] | Vendor-reported virtual computers created |
| Gemini | 1B monthly on 2026-08-11 [source][gem-scale] | Vendor-reported Gemini app use |

No comparable official active-user counts were found for Grok Bot and dots. OpenAI's
reported 10,000+ plugins reflect the shared ChatGPT directory. Download bands, eligibility,
directory size and parent-app reach measure different things. Grok Bot ranks first here
on owner priority and the documented direct wake path. [OpenAI rollout][dots-rollout].

## Event delivery options

| Pattern | Where it works | Postdot decision |
| --- | --- | --- |
| Signed webhooks with a relay | Grok Bot, OpenClaw, Hermes and vendor APIs | Pilot now |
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

Estimates are for one developer and exclude pilot time and vendor review. Rank reflects
product priority. Shared prerequisites can ship earlier than the integrations that use them.

| Rank | Deliverable | Effort |
| --- | --- | --- |
| 1 | Grok Bot custom connector and routine relay | 2-4 days |
| 2 | Private ChatGPT dots plugin with MCP Events | 1-2 weeks after OAuth |
| 3 | Shared manual claim, complete and reconcile | 1-2 weeks |
| 4 | OAuth on existing remote MCP | 2-4 weeks |
| 5 | OpenClaw and Hermes setup and recovery recipes | 2-4 days after 2 |

1. Use Grok Bot's static Bearer header with the existing Postdot MCP endpoint. Match
   `publication.due` in a verified relay and send IDs to one user-authored routine.
   Keep the trigger key and Postdot credential separate. Start with read-only access.
   Offer a reviewed marketplace plugin or template after setup and approval testing.
2. Ship a private plugin with OAuth and filtered `publication.due` subscriptions.
   Build the common MCP Events adapter here. Begin with notifications and review links,
   then add claim and completion. Validate the public endpoint model before listing.
3. Enforce the manual handoff below in REST, MCP and CLI. Give each agent claim and
   completion scope only for its configured destination. Keep the rule and approval
   in Postdot and check them again before the send.
4. Implement OAuth discovery, code with PKCE, audience-bound tokens and revocable
   refresh grants with project/action consent. Keep API keys for headless clients and
   the Grok Bot pilot. Keep Studio login and publisher OAuth separate.
5. Reuse the CLI skill and test both gateways against the same events. Use the OpenClaw
   bundle where available and Hermes's experimental client when renewal is reliable.
   Use the existing webhook relay or scheduled reconciliation when push is unavailable.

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
  connectors plus a hosted remote MCP endpoint. Postiz also advertises a Grok Bot
  marketplace plugin that installs its CLI skill and uses a Bot secret, and describes
  dots using its shared ChatGPT connection. These vendor guides document scheduling and
  account access. They do not establish a Postiz due-event subscription in either host.
  An August 2026 self-hosted issue reports
  empty publish webhook bodies on specific versions. Current delivery reliability needs a
  live check. The reviewed sources document no manual claim and completion flow.
  [Skill][postiz-claw], [MCP][postiz-mcp], [Grok Bot plugin][postiz-grok],
  [webhook report, 2026-08-08][postiz-hooks].
- **Buffer** supports notification posts through the API. At the scheduled time the app
  alerts a person, who completes the post on their phone. This overlaps with manual
  publishing. Buffer documents account-wide MCP access across organizations and channels.
  The cited integration docs describe no agent claim or due webhook.
  [MCP and CLI][buffer-mcp], [notification API][buffer-manual].
- **Typefully** has OAuth Streamable HTTP, API-key agent skills and webhooks for draft
  lifecycle events such as scheduling and publishing. Its documented webhook includes
  full draft details. The cited docs describe no manual claim or completion flow.
  [MCP][typefully-mcp], [skills][typefully-skills], [events][typefully-api].

## Grok Bot pilot and open risks

1. **Wake and read.** Use one disposable Postdot project, one personal Bot and one test
   CMS. Publish nothing in this phase. Expose only the authenticated MCP endpoint through
   the test reverse proxy. Create a read-only Postdot key scoped to the test project.
   Save a Bot routine that reads by publication ID and returns a summary and review link.
2. **Prove delivery.** Send a signed `publication.due` event to the relay, verify and
   persist it, then POST IDs to the routine with its stored Bearer key. Keep the routine
   trigger unconditional and filter events at the relay. Record event-to-wake and
   event-to-read latency and correlate the Bot's report with Postdot. Repeat with the
   user's device closed, a duplicate, a paused routine and a revoked key. If a timeout
   leaves acceptance ambiguous, reconcile before another wake. A 200 is a receipt only.
3. **Prove the handoff.** After claim and completion land, authorize one revision for
   one test account. Have the Bot use its cloud browser, then return the URL. Test
   competing claims, edited content, approval expiry, and a crash after the external
   send. Pass when each test item has one verified URL or an explicit review state,
   with no second external post and no work outside the assigned project.
4. **Transfer to dots.** Connect the private OAuth plugin and subscribe on the same
   project. Test renewals, duplicates, cancellation, limits and a pending browser
   approval before adding any public listing. Compare with gateway delivery using the
   same test events. See the [browser-assisted publishing study][browser-study].

Confirm the actual cloud egress and target site access, trigger plan limits, approval
resumption, and safe use of any shared browser login. A site may block automation or
require takeover. Keep Studio's manual queue as the recovery path. The next task is the
read-only Grok Bot wake pilot using an operator-owned routine.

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
[grok-launch]: https://x.ai/news/introducing-grok-bot
[grok-one]: https://x.ai/news/grok-bot-1-0
[grok-setup]: https://docs.grok.com/grok-bot/bots
[grok-faq]: https://docs.grok.com/grok-bot/faq
[grok-skills]: https://docs.grok.com/grok-bot/skills-routines-and-automations
[grok-triggers]: https://docs.grok.com/grok-bot/routine-triggers
[grok-mcp]: https://docs.grok.com/grok-bot/mcp
[grok-chat-hooks]: https://docs.grok.com/grok/automations/webhooks
[grok-computer]: https://docs.grok.com/grok-bot/computer-and-apps
[grok-trouble]: https://docs.grok.com/grok-bot/troubleshooting
[grok-chat]: https://docs.grok.com/grok-bot/chat-and-collaboration
[grok-tag]: https://docs.grok.com/grok-bot/tag-on-x
[grok-approvals]: https://docs.grok.com/grok-bot/approvals-security-and-privacy
[grok-submit]: https://x.ai/bot/marketplace/submit-a-plugin
[grok-plans]: https://docs.grok.com/x-subscription/grok-bot
[grok-play]: https://play.google.com/store/apps/details?id=ai.x.grok.bot
[dots-launch]: https://openai.com/index/introducing-dots/
[dots-rollout]: https://openai.com/index/bringing-dots-to-more-people-in-chatgpt/
[dots-help]: https://help.openai.com/en/articles/20001530
[dots-privacy]: https://openai.com/security-and-privacy/dots-privacy/
[dots-faq]: https://help.openai.com/en/articles/20001529
[dots-admin]: https://help.openai.com/en/articles/20001554
[openai-package]: https://developers.openai.com/plugins/build/plugins
[openai-test]: https://developers.openai.com/plugins/deploy/connect-chatgpt
[postiz-grok]: https://postiz.com/grok-bot
[browser-study]: ./2026-12-05-agent-browser-study.md
