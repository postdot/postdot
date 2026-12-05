# Browser-assisted publishing for Postdot

<!-- cspell:ignore Browserbase Browserless Buren Camoufox Lightpanda Substack -->

Research snapshot, 2026-12-05. Recommendation for discussion.

## Recommendation

Start with a visible handoff to the user's browser or companion agent. Pilot one text-only
publication to a blog the operator controls. The person reviews and submits in the destination
editor, then Postdot records the published URL. Use a scoped companion integration first.
Build a local runner only if the handoff proves useful and an existing companion falls short.

Keep the main Docker image browser-free. Consider an optional Chromium sidecar only after users
show a need for a server-resident session on destinations that expressly allow the workflow.
A hosted browser adds a credential custodian and recurring cost. Evaluate it only if operating
the sidecar is the limiting factor. Defer notifications and direct messages.

A manual channel is a channel without a publisher. Its scheduled time makes a publication due,
and `publication.due` can notify a downstream tool. The current workflow records completion and
a published address after the destination action. ADR-104 and SPEC-019 restrict the Assistant
to Postdot actions with approval for delivery changes. ADR-105 treats fetched content as
untrusted and defers quarantine. A Postdot-operated browser would expand that boundary and
requires an explicit decision before implementation. [Manual channels][manual], [webhooks][hooks],
[ADR-104][adr104], [ADR-105][adr105], [SPEC-019][spec19].

## What the reference products document

Live documentation was consulted on 2026-12-05. These are documented behaviors and vendor
safety claims. The study did not test the safeguards or measure success rates.

| Product | Browser and login | Observation and control |
| --- | --- | --- |
| Claude Desktop | Local app profile | Visible panel and action checks. [Help][claude-desktop] |
| Claude in Chrome | Local Chrome profile | Clicks and screenshots. [Help][claude-chrome] |
| ChatGPT desktop | Local app or Chrome profile | Sign-in and site policy. [Help][chat-desktop] |
| ChatGPT agent mode | OpenAI cloud browser | Takeover and screenshots. [Launch][agent] |
| Atlas (historical) | Desktop profile or logged-out mode | Tabs and GUI actions. [Launch][atlas] |
| T3 Code | Local native or streamed host Chromium | Snapshots and handoff. [Docs][t3] |

- Claude Desktop keeps site sign-ins on that computer for future tasks and must be online to
  provide the browser. The extension sees the Chrome session the person already uses. Anthropic
  documents manual and automatic permission modes, administrator site controls, high-risk
  blocks and prompt-injection classifiers. Its help pages do not specify a stable DOM or
  accessibility protocol for the built-in browser. [Desktop][claude-desktop],
  [permissions][claude-perms], [safety][claude-safe].
- ChatGPT desktop can wait while the person signs in, clear local cookies and apply site policy.
  OpenAI says website instructions cannot grant authority. The cloud agent, introduced
  2025-07-17, persists cookies across tasks, pauses model screenshots during takeover, blocks
  some sites and uses confirmations, supervision and prompt-injection mitigations. The Atlas
  launch (2025-10-21) described access to signed-in sites with restricted effects. OpenAI now
  lists Atlas as retired. [Desktop][chat-desktop], [site tools][chat-tools],
  [agent help][agent-help], [system card][agent-card], [Atlas][atlas], [retirement][atlas-end].
- T3 Code documents separate cookie/storage profiles, a desktop cookie import, an environment
  or project switch for agent access, and take/release control on the same tab. Its browser
  guide specifies the accessibility snapshot interface. It does not document a general
  per-site publish approval or prompt-injection policy. [Browser][t3].

## Server runtimes and cost

These components operate at different levels. Chromium renders sites. Playwright drives it with
locators, DOM and accessibility snapshots, screenshots and input. CDP is Chromium's debugging
protocol and should stay behind the browser controller. Stagehand and browser-use add model
interpretation over a browser. Use semantic observations first and a cropped screenshot when
the interface lacks useful semantics. Both may contain hostile content.

| Option | Role | License | Source |
| --- | --- | --- | --- |
| Playwright + Chromium | Browser controller | Apache-2.0 for Playwright | [Docker][pw] |
| Chrome unified headless | Full browser engine | Review branded Chrome terms | [Chrome][chrome] |
| browser-use | Python agent library | MIT | [Source][browser-use] |
| Stagehand | TypeScript model-assisted browser SDK | MIT | [Source][stagehand] |
| Steel Browser | Self-hosted Chrome and live view | Apache-2.0 | [Docs][steel] |
| Browserless | Self-hosted/cloud WebSocket API | SSPL-1.0 or commercial | [Docker][browserless] |
| Browserbase | Hosted Chromium | Service contract | [Contexts][bb] |
| Camoufox | Anti-detection Firefox fork | MPL-2.0 | [Source][camoufox] |
| Lightpanda | Partial headless engine | AGPL-3.0-only default | [License][lp-license] |

Playwright with Chromium gives Postdot control of login, profile and isolation. Chrome unified
headless arrived in Chrome 112 and is the full engine without visible windows. Chrome 132
moved the older headless implementation to a standalone shell. Use Chromium for redistribution
and review the selected build's notices. browser-use adds a Python runtime and model loop.
Stagehand adds model-assisted observation and actions in TypeScript. Validate Bun or run it on
Node. Both inherit architecture support and most resource costs from the browser they drive.
[Chrome][chrome], [Playwright license][pw-license], [browser-use][browser-use],
[Stagehand][stagehand].

Steel's open-source service runs a single Chrome browser behind CDP and includes a live view.
Browserless manages sessions and concurrency. Check the edition for live control. Browserbase
offers interactive Live View and reusable Contexts, with browser runtime costs at the provider.
Camoufox lists Linux x86_64 and ARM64 builds and MIT-licensed wrappers around the MPL browser.
Its focus on avoiding detection excludes it from this design. [Steel][steel],
[Browserless][browserless], [Browserbase live view][bb-live], [Camoufox][camoufox].

**Image size.** Compressed layer sums in MiB from registry manifests on 2026-12-05,
AMD64 / ARM64. Unpacked disk usage is higher. Tags can move.
[Playwright][pw], [Steel image][steel-image], [Browserless][browserless], [Lightpanda][lightpanda].

| Image | AMD64 | ARM64 |
| --- | ---: | ---: |
| `mcr.microsoft.com/playwright:v1.64.1-noble` (all bundled browsers) | 944 | 920 |
| `ghcr.io/steel-dev/steel-browser:latest` | 989 | 976 |
| `ghcr.io/browserless/chromium:latest` | 1,024 | 1,025 |
| `lightpanda/browser:nightly` | 57 | 57 |

T3 documents a roughly 120 MB Chromium download. That is a browser archive, while the
table measures full images. A Chromium-only image can omit unused browsers. Lightpanda's
upstream efficiency comparisons are vendor benchmarks and do not establish compatibility
with interactive login, rich editors or screenshots. [T3][t3], [Playwright][pw],
[Lightpanda][lightpanda].

**Runtime capacity.** Browserless suggests 2 CPU and 4 GB RAM for 5 to 10 light concurrent
sessions. Steel lists 4 GB RAM and 10 GB disk as host prerequisites. Neither is a
per-publication benchmark. For an isolated pilot, budget 1 GiB and one vCPU per active session
as a starting allocation. Measure idle and peak memory, CPU time, cold start, and login stream
bitrate on both architectures. Test the chosen editor, upload and stream together. Bound tabs
and concurrency, terminate idle browsers, and store the encrypted profile while stopped.
[Browserless sizing][bl-size], [Steel Docker][steel-docker].

**Distribution.** MIT and Apache-2.0 are suitable inputs to an AGPLv3 project with upstream
notices retained. Review MPL file-level obligations and third-party browser notices if
redistributing. Lightpanda's default matches Postdot's AGPL version. Browserless's SSPL has
different service-source obligations. Keep it out of Postdot's distribution unless license
review approves the integration or a commercial license covers it. An operator-configured
remote connection has a different distribution boundary. [Postdot licensing][adr86],
[GNU compatibility][gnu], [Browserless license][bl-license].

## Remote sign-in and session custody

| Method | Practical trade-off |
| --- | --- |
| noVNC | Isolated virtual display with full dialogs streamed over WebSocket. |
| WebRTC | Responsive media transport with signaling, ICE and possible relay costs. |
| CDP screencast | Browser-tab frames plus separate input. Misses native dialogs. |
| Cookie import | Transfers live credentials. May miss site storage or device binding. |
| Local profile | Person signs in locally. Postdot receives only publication results. |

Use a dedicated profile and an authenticated, short-lived, single-controller stream. During
takeover suspend agent actions, model observation, tracing and recording. The person types
credentials and completes 2FA in the destination UI, then releases control. Limit the time
and approved origins of the login flow, including identity-provider redirects. Avoid uploading
cookies or copying a daily Chrome profile. Playwright storage state can carry cookies, local
storage and optionally IndexedDB, and must be handled like credentials. Chrome 136 tightened
remote debugging for the default profile. Prefer a dedicated browser profile or extension with
explicit site access for local work. [Playwright auth][pw-auth], [Chrome debugging][debug],
[noVNC][vnc], [CDP screencast][cdp].

A video stream does not forward the user's platform authenticator. Cross-device passkey flows
can require Bluetooth proximity to the browser host; security keys pose a similar device
access problem. Let the user complete a site-supported password, authenticator-app code,
push or other approved flow. Fall back to the local browser for passkey-only or managed-device
logins that fail remotely. Expired, revoked or challenged sessions should pause the publication
and ask the person to sign in again. [Google passkeys][passkeys].

Treat profile contents, live-view links and control endpoints as credentials. Bind each profile
to an installation, workspace, person and destination account. A shared channel grants no
right to a colleague's live session. Use one profile lease and an isolated browser process
and filesystem per active principal, with container or VM isolation across tenants. Run
unprivileged with the browser sandbox enabled. Separate the browser from the API, database
and media mounts. Block access to private networks, metadata and Postdot administration from
browser egress, including redirects and DNS changes.

Encrypt stored profiles with separate, revocable keys and context binding. Limit decrypted
state to isolated runtime storage. Exclude profiles, credential pages and raw browser traces
from backups, logs, model inputs and shared media. Define idle and absolute expiry, purge on
disconnect or membership revocation, and tell users how to revoke the upstream session.
A host administrator can access an active decrypted session. Keep third-party custody an
explicit deployment choice.

## Platform permission and enforcement

Detection combines browser and network signals. Typical inputs include browser/API and TLS
fingerprints, automation indicators such as WebDriver and observable effects of debugger-driven
sessions, IP and hosting network reputation, timing, volume and navigation patterns. Sites can
challenge a real signed-in browser or a datacenter IP. Unified headless runs the full engine,
and detection remains possible. Vendor documentation describes categories of signals. Individual
platform scoring is private. [Cloudflare, 2026-11-05][cf], [MDN][webdriver], [Chrome][chrome].

Consent and human-paced, low-volume actions are appropriate on an owned site or where the
operator permits that action. They do not override site terms. Use ordinary browsers and
respect rate limits, CAPTCHA challenges and blocks. Keep fingerprint spoofing, stealth patches,
proxy rotation for evasion, CAPTCHA solvers and undocumented private endpoints out of Postdot.
Stop on denied access. Prefer an approved API or a person completing the workflow in the site's
UI. An absent API or expensive plan gives no permission to automate the website.

| Destination | Terms and practical stance (checked 2026-12-05) |
| --- | --- |
| LinkedIn | Section 8.2 bars unauthorized posting and messaging by bots. [Terms][linkedin] |
| X | Explicitly bars non-API automation such as website scripting. [Rules][x] |
| Instagram | Express permission required for automated access or collection. [Terms][ig] |
| Medium | Broad automated-access restriction covers browser add-ons. [Rules][medium] |
| Substack | Bars scraping. Permission for automated UI posting is unclear. [Terms][substack] |
| Reddit | Restricts data access and abusive automation. [Agreement][reddit] |

Use approved APIs or manual publishing for LinkedIn, X and Instagram. Instagram's rule applies
even to signed-in sessions. Keep Medium manual absent authorization. Substack's 2026-10-06 terms
incorporate the Publisher Agreement. Keep Substack manual pending permission for the specific
posting action. Reddit's agreement effective 2026-07-01 also incorporates other policies.
Use approved API flows and respect community rules, or use manual completion.
[LinkedIn][linkedin], [X][x], [Instagram][ig], [Medium][medium], [Substack][substack],
[Reddit][reddit].

Account suspension, access revocation and content removal are material risks, alongside
contract claims. A site's rules and the operative jurisdiction matter. The U.S. Supreme
Court's 2021 *Van Buren* decision construes one computer-access provision narrowly.
It leaves contract, privacy and other access-control questions to their own rules. Direct
messages add third-party privacy obligations and employer or customer confidentiality.
Obtain platform permission and jurisdiction-specific legal review before supporting disputed
uses. [Court opinion, 2021-06-03][court].

## Postdot architecture and phased plan

| Rank and approach | Value | Risk | Effort |
| --- | --- | --- | --- |
| 1. Companion or local runner | Signed-in handoff | Low custody | Low to medium |
| 2. Optional Chromium sidecar | Server sessions | High custody | High and ongoing |
| 3. Hosted browser service | Managed capacity | Vendor custody | Medium plus spend |

The local route needs an available device and operator. The sidecar needs browser patching
and capacity planning. A hosted vendor processes live sessions and page data.

1. **Validate the handoff.** Surface one due manual publication and scoped media links to a
   companion. Use the existing API/CLI/MCP and signed webhook through a trusted consumer.
   For a runner, use an outbound authenticated connection and a short-lived, single-use task
   bound to the person, installation, project, revision and destination. Fetch only that
   publication and its attachments. Have the user do the final submit. Record the canonical
   URL through the existing completion workflow. Measure completion time, abandoned handoffs,
   account selection errors and user demand for server execution.
2. **Pilot one permitted connector.** Use a controlled blog and text-only drafts. The Assistant
   gets typed Postdot actions such as prepare, request approval and record outcome. A fixed
   destination adapter handles browser steps. Exclude generic JavaScript, raw CDP, arbitrary
   navigation and ambient browser access. Keep page text and images outside the privileged
   model context unless quarantined. Enforce origin, action and account policy in code.
   Pin approval to revision, destination, account, operation and expiry. Recheck on execution.
   Keep the final destination click with the person initially. Require a decision amending
   ADR-104 before adding Assistant-operated external effects.
3. **Prove recovery, then assess server custody.** Bind completion to the publication and
   attempt. Verify signed-in account and resulting canonical HTTPS proof URL. Where permitted,
   offer a cropped screenshot with access control and short retention. Store actor, approval,
   timestamp and attempt status. On timeout after submission, mark outcome uncertain and
   reconcile before retrying. Check for duplicate deliveries, revoked or expired sessions,
   cross-tenant access and page-driven instruction injection. If measured demand warrants
   a sidecar, add a browser panel in Studio for streamed sign-in and profile controls.
   Use Playwright with Chromium in an isolated container on an owned destination first.
4. **Consider managed hosting and inbox access separately.** For hosted use, verify region,
   processing terms, operator access, recordings, retention, deletion and session export.
   For notifications, start with an authorized read-only API and explicit purpose. Require a
   separate permissions and privacy decision for private messages.

[manual]: ../../apps/docs/content/features/manual-publishing.mdx
[hooks]: <../../apps/docs/content/docs/(developers)/(clients)/webhooks.mdx>
[adr104]: ../decisions/ADR-104-assistant-in-studio.md
[adr105]: ../decisions/ADR-105-assistant-scope-and-prompt-injection-defence.md
[spec19]: ../specs/SPEC-019-assistant-workspace.md
[adr86]: ../decisions/ADR-086-agpl-only-distribution.md
[claude-desktop]: https://support.claude.com/en/articles/16607400
[claude-chrome]: https://support.claude.com/en/articles/12012173
[claude-perms]: https://support.claude.com/en/articles/12902446
[claude-safe]: https://support.claude.com/en/articles/12902428
[chat-desktop]: https://help.openai.com/en/articles/20001277
[chat-tools]: https://help.openai.com/en/articles/20001423
[agent]: https://openai.com/index/introducing-chatgpt-agent/
[agent-help]: https://help.openai.com/en/articles/11752874-chatgpt-agent
[agent-card]: https://openai.com/index/chatgpt-agent-system-card/
[atlas]: https://openai.com/index/introducing-chatgpt-atlas/
[atlas-end]: https://help.openai.com/en/articles/20001371
[t3]: https://t3.codes/docs/browser
[pw]: https://playwright.dev/docs/docker
[pw-license]: https://github.com/microsoft/playwright/blob/main/LICENSE
[pw-auth]: https://playwright.dev/docs/auth
[chrome]: https://developer.chrome.com/docs/chromium/headless
[debug]: https://developer.chrome.com/blog/remote-debugging-port
[cdp]: https://chromedevtools.github.io/devtools-protocol/tot/Page/#method-startScreencast
[vnc]: https://novnc.com/info.html
[browser-use]: https://github.com/browser-use/browser-use
[stagehand]: https://github.com/browserbase/stagehand
[steel]: https://steel.dev/docs/self-hosting/steel-browser
[steel-image]: https://github.com/steel-dev/steel-browser/pkgs/container/steel-browser
[steel-docker]: https://steel.dev/docs/self-hosting/docker
[browserless]: https://docs.browserless.io/enterprise/open-source
[bl-license]: https://github.com/browserless/browserless/blob/main/LICENSE
[bl-size]: https://docs.browserless.io/enterprise/docker/best-practices
[bb]: https://docs.browserbase.com/platform/browser/core-features/contexts
[bb-live]: https://www.browserbase.com/blog/what-is-a-browserbase-browser
[camoufox]: https://github.com/daijro/camoufox
[lightpanda]: https://github.com/lightpanda-io/browser
[lp-license]: https://github.com/lightpanda-io/browser/blob/main/LICENSING.md
[gnu]: https://www.gnu.org/licenses/license-list.html
[passkeys]: https://developers.google.com/identity/passkeys/use-cases
[webdriver]: https://developer.mozilla.org/en-US/docs/Web/API/Navigator/webdriver
[cf]: https://developers.cloudflare.com/bots/concepts/bot-detection-engines/
[linkedin]: https://www.linkedin.com/legal/user-agreement
[x]: https://help.x.com/en/rules-and-policies/x-automation
[ig]: https://help.instagram.com/581066165581870/
[medium]: https://policy.medium.com/medium-rules-30e5502c4eb4
[substack]: https://substack.com/tos
[reddit]: https://redditinc.com/policies/user-agreement
[court]: https://www.supremecourt.gov/opinions/20pdf/19-783_k53l.pdf
