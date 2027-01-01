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
The next poll time and interval survive restarts. A database lock covers each exchange.
Before sending a renewal, the holder commits `renewing`. If it loses the response or dies,
the next holder requires reconnection and clears the envelope. A rejected access token
also stops scheduled reads. Each affected bot receives one event per connection. To start
over, remove the old connection, connect again and select the repositories again.

The existing reader handles archives, releases, issues, limits and search. Only the API
host receives the bearer header. The archive can redirect to GitHub's download host
without that header. OAuth calls go directly to github.com. No relay is involved.

A connected source keeps its address and cannot be marked as ours. A bot keeps a private
flag with each reading reference, even if the source disappears. The optional shell
counts all private sources mounted for it. A private read in view requires review before
scheduling, submitting or replying. The leak check compares outgoing words with copies
in the bot's open projects. It blocks four consecutive words, individual words of at
least twelve characters and words of at least eight containing a digit, ignoring case
and accents. It can block common phrases and miss short names or paraphrases. Human
review remains necessary.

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
