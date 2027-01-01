# ADR-125: Share selected Notion pages with a project

Status: proposed. Extends [project connections](ADR-124-project-services.md).

## Access and choice

An editor connects from their own installation. Before they continue, explain that
Notion MCP may grant access to everything they see. Only the connecting editor can
search the grant and choose pages. Other editors can remove or replace a connection.
Replacing it authorizes the existing selection under the new grant and queues a fresh
read. Every member and bot can read the selected pages and their child pages.

Postdot registers a public client directly at Notion once per installation callback
address. The database keeps the public ID across restarts. Authorization uses the
publisher OAuth helpers for the configured address, random state, S256 challenge,
state digest, lifetime and response validation. A publisher attempt needs a channel.
Here the pending project service holds the digest in its client ID field and encrypts
the verifier, original state, session ID, callback and public client ID. The matching
person and session consume it once under the service lock within ten minutes.
The exchange repeats the exact redirect and checks project rights before saving.

Use HTTPS. HTTP loopback can work if the browser reaches the installation on its own
machine and Notion accepts the redirect. Plain HTTP on a LAN cannot use this flow.
With no usable return address, create an internal connection in Notion, give it only
Read content and share specific pages with it. Paste its secret in Postdot. This path
needs outbound HTTPS only. Postdot cannot verify all permissions on a pasted secret.

## Reading

Each selection is one existing page source. The connection ID distinguishes it from
a public page. This preserves the source screens, refresh, outside reading rules,
search, private passage checks, removal and approval settings. No new kind or schema
is needed. No grant or workspace search goes to the bot.

Hosted requests use only `notion-search` and `notion-fetch`. The picker returns page
IDs, names and canonical addresses. A read keeps only page content and checks a
candidate child's parent in its own response before copying it. Ordinary links do
not extend the selection. The internal connection uses page metadata and paginated
block children. It follows child pages and nested text blocks, skipping linked
databases and synced blocks. Both paths apply the existing crawl, document, time and
character limits. A lost page affects its source. A refused grant stops all its
sources until reconnection. Removing a connection erases its copies locally. Revoke
remaining permissions in Notion.

## Notion documentation checked on 2027-01-01

- [Public registration, PKCE, transport and renewal](https://developers.notion.com/guides/mcp/build-mcp-client)
  and [authorization server metadata](https://mcp.notion.com/.well-known/oauth-authorization-server)
- [Search and fetch](https://developers.notion.com/guides/mcp/tools-search-reference)
- [Internal connections and page access](https://developers.notion.com/guides/get-started/authorization),
  [bot identity](https://developers.notion.com/reference/get-self),
  [title search](https://developers.notion.com/reference/post-search) and
  [block children](https://developers.notion.com/reference/get-block-children)
