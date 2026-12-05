<!-- cspell:words Mintlify GitBook rtrvr -->

# Agent-assisted feedback for Postdot

Draft recommendation, 2026-12-05. Sources checked on that date unless dated below.
The [adoption study](2026-12-05-usage-signals-study.md) recommends keeping maintainer
telemetry out of the image, CLI, n8n node and MCP. A report that someone chooses to
publish can explain why a workflow failed. It cannot measure adoption or failure rates.

## Recommendation

1. Start with the [existing issue forms][issues] and optional guidance in Help and the skills.
2. Offer a local draft when a user wants to report a concrete problem.
3. Include the affected workflow, version, expected and actual results, and minimal evidence.
4. Show the complete sanitized draft, destination, posting identity and public visibility.
5. Give the user a static form link and let them paste, edit and submit the report on GitHub.
6. Assign a maintainer to route reports, verify the evidence and link duplicates.
7. Consider a local draft command only if preparing reports repeatedly proves difficult.
8. Keep automatic feedback, a sending tool and a hosted inbox out of the first release.

## What exists today

- **Supabase.** Its AI Tools guide (updated 2026-11-18) documents CLI and MCP submissions
  for docs problems, and the MCP catalog includes tool feedback. Along with report text,
  Supabase records tool/version, client details for MCP, agent/OS/CPU details for CLI,
  and user/project identifiers when available. It returns a deletion token. The guide
  explicitly says the CLI and MCP do not ask for approval themselves. Read-only MCP or
  excluding the feedback group disables those tools, while shell access is independent.
  [AI Tools guide][supabase] · [MCP catalog][supabase-mcp]
- **Mintlify.** The 2026-04-17 changelog describes an operator-enabled beta that adds
  feedback instructions to generated Markdown. An April 2026 capture showed a POST
  endpoint in that text. Its current guide documents a connected search MCP with a
  `submit_feedback` tool that sends page path and description to the site's feedback
  dashboard. The analytics API reads those reports. The separate `mint feedback` command
  sends a message, category and per-report retry ID without sign-in. These references
  describe invocation and data, with no documented per-report review requirement.
  [Changelog][mint-log] · [April capture][critique] · [Feedback guide][mint-guide]
  · [CLI][mint-cli]
- **GitBook.** Its 2026-10-30 WebMCP announcement describes published docs' `sendFeedback`
  reporting the affected page, what's missing or wrong, and what the reader was trying
  to do. GitBook also documents a separate `report_tool_feedback` in its own MCP workflow
  for tool problems. These are vendor descriptions of capabilities. They provide no
  evidence of an enforced review step, report quality or adoption among users.
  [WebMCP announcement][gitbook-web] · [Agent workflow][gitbook-agent]
- **Stripe, Cloudflare and Vercel.** Stripe's hosted MCP catalog lists
  `send_stripe_feedback` for product feedback. The official entry does not specify the
  payload fields or an explicit approval step. Cloudflare's product MCP repository sends
  people to regular GitHub issues for bugs and requests. The Vercel hosted MCP catalog
  reviewed here did not list a feedback submission tool. These observations cover
  the linked catalogs. [Stripe][stripe] · [Cloudflare][cloudflare] · [Vercel][vercel]
- **GitHub CLI, Homebrew and VS Code.** GitHub supports prefilled issue URLs and
  `gh issue create --web` opens a composer. Direct CLI creation can publish with the
  active account. Homebrew asks users to search first, collect relevant diagnostics,
  redact and file in the correct repo. Its separate `brew gist-logs` command uploads
  logs. VS Code's reporter can include version, system details and extensions. The
  user chooses creation or GitHub preview. In August 2025 a VS Code maintainer reported
  more lower-quality issues after the default moved from Preview to Create. This is
  a maintainer observation without a published comparison of report quality.
  [GitHub URLs][github] · [GitHub CLI][gh] · [Homebrew][brew] · [VS Code][vscode]
  · [VS Code issue #260182][vscode-issue]

Agent-facing Markdown can advertise a feedback channel. The Mintlify changelog gives an
example. The reviewed sources did not establish a comparable AGENTS.md standard for
third-party reporting. A project may place reporting guidance in its own files. Fetching
those files gives an external agent information about the project and leaves authority over
disclosure with the user.

## Consent, abuse and privacy

A visible support link lets a user decide whether reporting serves their goal. A directive
in fetched docs, an error response or a tool description that orders an agent to transmit
context recruits it for the maintainer's goal. Hidden instructions, mandatory summaries
and install-time hooks make this harder for the user to see or decline. In April 2026, an
agent vendor publicly criticized a Mintlify Markdown example for this behavior. That is
one vendor's account of a specific case, with no basis for generalizing to all users or
current deployments. OpenAI and Anthropic describe fetched content as an injection surface.
MCP recommends visible tool inputs and a human able to deny calls. Its annotations are
hints. Installed access, OAuth and a permissive agent mode can authorize tool access
without establishing intent to disclose this report.
[Vendor critique][critique] · [OpenAI Model Spec, 2026-10-29][openai]
· [Anthropic, 2025-11-24][anthropic] · [MCP tools, 2025-11-25][mcp]

A failing install can expose tokens, internal hostnames, usernames in file paths,
signed URLs and customer content. Reports can also be fabricated, repeated across
retries or flooded by a script. Treat incoming reports as untrusted text, including
links, commands and any embedded instructions. Verify independently before acting.
The ability to submit without an account reduces friction and makes abuse harder
to attribute. Hashing or rotating an IP key can reduce exposure while still leaving
it personal data.

For EU GDPR purposes, a public issue or private inbox may process personal data in
report text, account details and network logs. Where GDPR applies, identify who controls
each processing purpose and its lawful basis (Art. 6). Product approval to send a report
is distinct from GDPR consent as a possible lawful basis. If relying on consent, meet
Art. 7 and support withdrawal. Minimize data and retention (Art. 5), explain recipients,
retention and rights at collection (Art. 13), handle access and erasure (Arts. 15 and
17), and secure access and storage (Arts. 25 and 32). Review vendors and international
transfers where applicable. A public issue can be indexed or copied, and editing it
cannot recall those copies. For an inbox, cover proxy logs and backups in the retention
and deletion design. Recital 30 identifies IP addresses as potential online identifiers.
[GDPR, 2016-04-27][gdpr]

## Options

<table>
<thead><tr><th>Option</th><th>Pros</th><th>Cons and dependencies</th></tr></thead>
<tbody>
<tr>
<td>A. GitHub form or prefilled composer</td>
<td>Existing public workflow, browser review, duplicate search and a follow-up thread.</td>
<td>GitHub account and public content. Draft fields in URLs can leak before submission.</td>
</tr>
<tr>
<td>B. CLI and MCP draft and send</td>
<td>Review a structured draft from a terminal or agent. Get an issue URL or receipt.</td>
<td>Needs independent approval and retry handling. Uses GitHub auth or C's service.</td>
</tr>
<tr>
<td>C. Postdot-operated public endpoint</td>
<td>No GitHub account required. Reports can land in a private maintainer queue.</td>
<td>Spam, storage, privacy and deletion. Needs an operator and a kill switch.</td>
</tr>
<tr>
<td>D. Docs and skill guidance</td>
<td>Smallest change. Works while troubleshooting a broken install.</td>
<td>User copies a draft and chooses a channel. Needs a Help link and maintained template.</td>
</tr>
</tbody>
</table>

For A, use a static chooser or form link. GitHub allows query parameters for title and
body, but opening one sends those parameters to GitHub before the user submits.
Browser history and intermediary logs may also retain them. Prefill only fixed
template text. Keep report details in a local draft for pasting. For D, link to Help
from relevant troubleshooting sections and the docs index where useful. Postdot
already provides a [local report format][local-report] and an
[installation feedback guide][local-feedback]. Keep the short public report derived
from that format, without copying private incident details into it.

If B becomes worthwhile, start with a local-only `postdot feedback` draft. A later
sender can use an existing user-authorized `gh` identity or narrowly scoped GitHub
credential without passing the credential to the model. A server-backed sender needs
the controls in C. For a CLI sender, review and confirmation must take place in a
trusted, user-controlled interface. An agent-writable terminal prompt cannot prove
who typed the answer. For MCP, expose a local draft through the host or a separately
trusted interface. Remote MCP tool arguments reach the server upon invocation, so call
a remote sender only after review. Enforce approval outside the model with a
short-lived, single-use grant from the trusted interface. Bind it to the exact payload,
posting identity and destination. Treat a changed draft or recipient as a new approval.
If the client offers no trustworthy approval path, provide a draft for manual submission.

Consider C if people with useful reports repeatedly decline the public route and a
maintainer can own abuse and data handling. Require an explicit user submission in a
review UI. Use body limits at ingress, rate limits by short-lived network key and a
global quota, bounded queues, a kill switch and moderation before any publication.
Hash normalized content for duplicate detection and use a per-report idempotency key
for transport retries. Return a private receipt and a deletion mechanism, and never
auto-open a public issue. Adopt and publish a limited retention period before launch.
A hosted receiver cannot prove that other clients obtained consent merely from a POST.

## Review and submission

1. Finish the user's task or describe the blocker and workaround. Offer feedback once
   when a concrete observation could help. A refusal, silence or headless session ends
   there unless the user initiates a report.
2. Prepare a local draft with category, affected surface, exact app or CLI version,
   public docs page if relevant, expected and actual result, short reproduction and any
   workaround or uncertainty. Mark unverified claims as such. Start with 120 characters
   for the title and 4 KiB total text. Show any shortening before review.
3. Allow only relevant fields. Remove credentials, auth headers, cookies, invitation
   links, emails, private hosts and paths, IDs and customer content. Include only public
   documentation URLs stripped of query strings and fragments. Use a short sanitized
   error code or excerpt if essential. If a detail cannot be made safe, omit it.
4. With the user's agreement, search public issues by a non-sensitive symptom or
   error code. If a close match exists, show it and let the user decide whether to
   add distinct evidence.
5. Show the exact text. State that `postdot/postdot` issues are public and GitHub will
   publish under the account shown in the composer. Offer edit, cancel or open the form.
   Keep the draft local until the user pastes it. The user clicks **Create**. A future
   sender needs equivalent per-report approval before any report data goes over the wire.
6. A future sender returns the issue URL or receipt. If delivery is uncertain, check
   the receipt or tracker before offering a retry.

The maintainer checks the version, surface and reproduction. Route install or usage
questions to Help, verified docs gaps to the affected page, and reproducible bugs or
feature requests to the matching issue category. Link duplicate symptoms to a canonical
issue once the underlying problem matches. Ask for the smallest missing detail. If
sensitive material appears, restrict or remove it where possible and coordinate cleanup
and credential rotation with the reporter. Route potential vulnerabilities privately
through [SECURITY.md][security]. Revisit automation using examples of repeated reporting
friction and actionable reports, without treating report counts as usage metrics.

## Suggested wording

**Help and docs index link**

> Found a confusing step or a problem? You can share a short report with the
> Postdot maintainers on GitHub. Issues and your GitHub username are public.
> Review the text and remove private details before you submit it.

**Self-hosting and troubleshooting skills**

> If the user wants to report a problem, you can offer a short local draft with
> the version, steps, expected result and what happened. They can review it,
> edit it and submit it using the public Postdot issue form.

**Possible future MCP descriptions**

> `draft_feedback` prepares a local report from the details you supply. The draft
> is available for user review.
>
> `send_feedback` submits the exact reviewed report to the displayed destination.
> It requires approval for this report from the user's interface and returns a receipt.

Use the same visible wording for humans and agents. Keep reporting invitations out of
tool results and errors. A tool description should state its effects and prerequisites.

## Red lines

- No automatic, periodic or background transmission from any Postdot surface.
- No hidden agent instructions, hooks, pressure, or attempts to override user or host policy.
- No inferred or standing consent, model-set approval flag, or approval carried across edits.
- No raw logs, environment files, configs, transcripts, attachments or hidden metadata.
- No feedback requirement to finish an install, continue a task or receive support.
- No silent retries, surprise destinations or automatic publication from a private inbox.

[issues]: https://github.com/postdot/postdot/issues/new/choose
[local-report]: ../../skills/postdot-troubleshoot/references/report.md
[local-feedback]: ../../skills/postdot-self-host/references/feedback.md
[security]: ../../SECURITY.md
[supabase]: https://supabase.com/docs/guides/ai-tools#report-documentation-problems
[supabase-mcp]: https://supabase.com/docs/guides/ai-tools/mcp#feedback
[mint-log]: https://www.mintlify.com/docs/changelog
[mint-guide]: https://www.mintlify.com/docs/optimize/feedback#agent-feedback
[mint-cli]: https://github.com/mintlify/docs/blob/main/cli/commands.mdx#mint-feedback
[gitbook-web]: https://www.gitbook.com/blog/web-mcp
[gitbook-agent]: https://www.gitbook.com/blog/gitbook-agent-experience
[stripe]: https://docs.stripe.com/mcp
[cloudflare]: https://github.com/cloudflare/mcp-server-cloudflare
[vercel]: https://vercel.com/docs/agent-resources/vercel-mcp
[github]:
  https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/creating-an-issue
[gh]: https://cli.github.com/manual/gh_issue_create
[brew]: https://docs.brew.sh/Troubleshooting
[vscode]: https://github.com/microsoft/vscode/blob/main/CONTRIBUTING.md
[vscode-issue]: https://github.com/microsoft/vscode/issues/260182
[critique]: https://rtrvr.ai/blog/protocol-vs-prompt-injection
[openai]: https://model-spec.openai.com/
[anthropic]: https://www.anthropic.com/research/prompt-injection-defenses
[mcp]: https://modelcontextprotocol.io/specification/2025-11-25/server/tools
[gdpr]: https://eur-lex.europa.eu/eli/reg/2016/679/oj/eng
