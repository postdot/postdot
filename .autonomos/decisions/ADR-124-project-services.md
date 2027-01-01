# ADR-124: Read selected GitHub repositories with a project connection

Status: proposed. Extends [project sources](ADR-119-project-sources.md) and
[bot approvals](ADR-123-bot-approvals.md).

## Who shares what

A signed-in project editor connects GitHub.com and acknowledges that every member and
bot of the project can read the repositories added from this connection. Editors can
browse the grant and add any repository it covers. Select only repositories the project
may use. Give the app or fine-grained token read access to Contents and Issues. GitHub
includes Metadata. Postdot only reads. GitHub Enterprise addresses are unsupported.

An installation administrator sets the public client ID of their GitHub App and enables
device flow on GitHub. Each flow keeps its original client ID. The editor sees the short
code once. Only that editor may poll or cancel. With no app, the editor can paste a
fine-grained token. Its permissions may be unknown. Postdot rejects reported OAuth scopes
beyond offline access and installation permissions beyond the three reads above. A null
rights field means GitHub gave us no list. Repository roles describe the person and
cannot prove token permissions.

The CLI takes a Postdot session cookie from a file for these personal steps. Use a hidden
prompt or a pipe for the GitHub token. MCP has no tool for either secret or a device code.
Project keys need `project:read` for the connection list and `project:manage` for browsing
repositories, adding a source or disconnecting. Installation settings require
`instance:admin` and an administrator.

## What survives a restart

Migration 0124 stores each pending device code or access and renewal pair in one encrypted
envelope bound to project, service and connection. Installation key rotation includes it.
The next poll time and interval survive restarts. A connection lock serializes renewal.
Listing and reading use the resulting access outside the lock. On a 401, compare the
refused access with the stored one under the lock. Retry once if another grant took
its place. Only a refusal of the current access stops scheduled reads.

Before renewal, save the next retry time and keep the encrypted grant. After a lost
response, crash, server error or rate limit, wait 30 seconds, then double the delay
up to 15 minutes. Unexpired access remains usable. A definite refusal or expiry of
the renewal grant changes the state to `reconnect` and clears the envelope. Each bot
receives one notice per loss of access, including after a later reconnection.

An editor can supply the existing project connection ID to either authorization flow
or use `github connect --connection <id>`. Success replaces the grant, account and
connecting editor in place. The pending device flow leaves the old grant alone.
Keep all sources and copies and immediately queue each visible repository for a fresh
read, including failed ones. A repository outside the new grant can report
`repository_missing` without interrupting the others.

The existing reader handles archives, releases, issues, limits and search. Only the API
host receives the bearer header. The archive can redirect to GitHub's download host
without that header. OAuth calls go directly to github.com. No relay is involved.

A connected source keeps its address. Authorized people can claim repository contents
as theirs. Issues remain outside material. The private mark reminds the bot it can
discuss the project and should keep code, keys, people and unreleased plans private
unless asked. ADR-123 applies unchanged, including permission to act alone.

The outgoing check blocks keys written in the repository and passages of twelve consecutive
words from a private copy in an open project. It ignores case, accents and punctuation.
Shorter drafts skip document reads. Short excerpts and paraphrases can pass.

Disconnecting, archiving or deleting the project or workspace, and deleting the connecting
account erase the connection and its reading copies, including hidden sources. Existing
posts and prior backups remain. Project exports contain source metadata only. Full
installation backups retain encrypted grants. Restoring without the key discards unreadable
connections and their copies. Revoke a personal token or app authorization on GitHub too.
GitHub requires the app secret to delete an app token remotely. This flow has none.

## GitHub documentation checked on 2027-01-01

- [Device codes and polling](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app)
  and [renewal without a client secret for device grants](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/refreshing-user-access-tokens)
- [Installation permissions](https://docs.github.com/en/rest/apps/installations#list-app-installations-accessible-to-the-user-access-token)
  and [repositories available to a user token](https://docs.github.com/en/rest/repos/repos#list-repositories-for-the-authenticated-user)
- [Archive redirects](https://docs.github.com/en/rest/repos/contents#download-a-repository-archive-tar)
  and [issue permissions](https://docs.github.com/en/rest/issues/issues#list-repository-issues)
- [Authentication required to delete an app token](https://docs.github.com/en/rest/apps/oauth-applications#delete-an-app-token)
