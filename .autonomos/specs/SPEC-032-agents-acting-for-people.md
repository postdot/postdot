# SPEC-032: Agents acting for people

- Status: accepted (owner, 2026-12-26)
- Related: ADR-012 and ADR-063 (keys and access), SPEC-023 (sign-in of agents), SPEC-019 (Assistant),
  SPEC-031 (extension)

## Why

Postdot gives agents arms; it does not hold them back. An agent is a category of user of its own: its
person may limit what it sees and does, or give it every right, administration included. Neither is
imposed, and the history tells the truth, so that people can understand and correct.

## Who did it

- The actor of a fact stays the person. Beside it, `via_kind` and `via_name` name what acted for
  them: an API key (`api_token`), a connected client or the Assistant (`agent`). Shown as "Claude,
  for Hakim" wherever a history already existed: activity, audit, post history, comments, approval
  requests; in Studio, the phone, the API, the CLI and MCP.
- Why not an actor of its own: actors decide what is yours, who is told and who may approve. A second
  actor per person would have split all of that, and old rows would have had to be guessed.
- The name comes from the key or the client. It is cleaned of control and direction characters,
  bounded, and only ever displayed. No right depends on it.
- It is carried by the context of the request (`packages/db/src/acting-through.ts`) and written only
  when the actor is the person acted for, so background work and other people are never labelled.
  Rights never read that context: a route says explicitly that an agent is calling.
- Entries written before 0.14 have nothing, which means "not recorded" and is shown as before.
- Postdot adds no signature to what it publishes, and outside reviewers never see the agent's name.
  It does not read, filter or correct what an agent writes.

## Who decides

| Request made by        | The person, signed in                        | Their agents | Somebody else with approval rights |
| ---------------------- | -------------------------------------------- | ------------ | ---------------------------------- |
| the person             | no                                           | no           | yes                                |
| an agent of the person | yes, with approval rights, unless their own posts need approval | no | yes            |

The person is told when their agent asks and the decision is theirs.

## How far it goes

Chosen when a key or a connection is made, and changed later:

- **Drafts only**: `publication:draft`, a part of `publication:manage`. It cannot ask.
- **Prepares and asks**: `publication:manage`. The default, everywhere, also when an API call names
  no level. Before 0.14 such a call silently gave every right.
- **Plans and publishes**: everything but administration.
- **Administration** is offered beside the level and never selected in advance: people, keys,
  workspaces, the installation, deleting for good. With full autonomy it is every right, those of later
  releases included, as an unlimited key always was.

Rights chosen one by one stay possible. Existing keys keep exactly what they had; they are only
described in these words. An agent can never give a key more than it holds, and never holds more than
its person. A refusal names the missing right, over HTTP and MCP. `postdot doctor` tells what the key
may do, not what its owner may do.

A client signing in from a browser can only receive what an installation lets such clients ask for
(SPEC-023); the person chooses the level there too, and a client that asked to read only stays there.
