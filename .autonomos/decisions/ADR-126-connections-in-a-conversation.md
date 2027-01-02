# ADR-126: Connect an account or a service in a conversation

Status: proposed. Extends [project connections](ADR-124-project-services.md),
[Notion pages](ADR-125-notion-project-pages.md) and connection links.

The Assistant and the bots have one tool for this, `ask_connection`. It changes nothing
and asks for no approval. It draws a `connect` block: the project, what to connect
(GitHub, Notion or a network), the repository or the handle the person named, and when it
was asked. The block never holds a secret.

The client draws the steps and the fields. What the person types goes from the card to the
route that already stores it, encrypted, exactly as on the page of the project. No message,
tool result or model request contains it. The card hides a secret while it is typed and
clears it once it is accepted. A new kind of connection needs its own route and a card,
never a general store for secrets that a tool could read back.

The card reads the connections of the project, so it says the same thing later and when
somebody connected elsewhere. A channel is created when the person goes on, not before.
For a network that approves on its own page, the card opens a connection link and can copy
it for the owner of the account. This replaces the unreleased `connect_channel` tool, whose
link a bot could announce without showing it.

A bot is told by the server, from its own line and what was connected since: when the source
was read, or when the account is active. In a conversation with the Assistant, the card
sends one short message as the person, once the thing can be used.

Shared conversations do not offer the tool: a key is typed by one person, in their own
conversation. Notion on the phone uses a restricted key, because its authorization returns
to the browser where the person is signed in.
