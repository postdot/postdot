# ADR-122: Methods, and what a model is not asked twice

- Status: proposed
- Scope: `apps/api/src/modules/methods`, `packages/core/src/project-methods.ts`, `packages/db/src/project-methods-store.ts`, migration 0122, the bots, the Assistant, Studio and the phone app
- Provenance: owner request and approved drawings, 2026-12-31; trials with two small models
- Related decisions: [ADR-118](ADR-118-dot-life.md), [ADR-119](ADR-119-project-sources.md),
  [ADR-120](ADR-120-bot-judgement.md), [ADR-121](ADR-121-versions-and-project-voice.md)

## Context

A few well written lines about how to go about a post change what a model writes more than any
analysis given to it. People do not know that they could ask for one, and nobody should need to
study Postdot to use it well.

## Decision

### 1. One object

A method is a name, when it serves, and two to eight lines. It is text: it gives no right, and the
guidelines of the project win over it. Ours, those drawn from accounts, those made from the posts of
the project and those a person dictates are the same object, on the same card. A project uses up to
four at once. A model reads their names and when they serve; it opens the text when it writes, as it
opens a guide. A no and a removal are kept, so the same method is not proposed again.

Our methods are written in English for the model and read in 21 languages by people. A line never
asks for an information: it says what to do with what there is, and names the wordings to avoid. No
person and no brand is named.

### 2. Who decides

Whoever may change the guidelines keeps, corrects and removes methods. A bot or the Assistant
proposes one and never answers for the person.

### 3. Without and with

The first time a method would serve, the person sees the same post without and with it. These are two
proposals, not a demonstration:

- the text without is written first, by a request that does not know a method exists;
- the text with is written by another request, which does not see the first;
- both hold the same facts, guidelines, examples of the voice and model, and neither holds the
  conversation;
- facts that repeat the name or a line of the method are refused, because the first text would know;
- when both texts are the same, nothing is shown: there is nothing to choose.

The two texts are a set of versions (ADR-121). The answer about the method takes the matching text,
which becomes the usual draft. Such a choice says nothing of how the project speaks.

### 4. Drawn from accounts

The server reads what is public: Bluesky, Mastodon, the feed of a site, the releases of a GitHub
repository, posts somebody pastes, and the posts of the project itself, channel by channel. It
counts; a model never does. Each account is its own part, in this order: how it goes about it, how
it sounds, what one never sees there, two or three posts that show it, then the figures and what they
measure. A kind of post with fewer than three posts is named, not compared.

Few posts are enough to hear a voice: the method is made, and says what so little cannot tell. A
silent account is said to be silent there, since when, with the places it points at. A network that
cannot be read is said to be so, with another way: pasted posts, or a browser where the person is
signed in.

Their way of doing is taken, never their sentences. A line of a method, or a post written while the
method is in use, that repeats eight words in a row of what was read is sent back. No model takes
part, and a quote the person asked for passes. The posts that were read leave with the method.

### 5. A model is not asked to check a model

A repeated mistake of a weak model is not a reason to add a check. Good results take a good model,
people know that a model errs, and checks slow down the best ones. So no text is given to another
call to be verified. What costs nothing when all is well may stay: a comparison made by the server,
or a second look the server asks for on a sign it can name.

Removed, because they ran when nothing was wrong: the search for added facts in each set of versions,
the check that a person had really asked to hear about something, the check of each message at the
lowest initiative, the second look at an answer that ends on a question at that level, and the one at
a question asked before a post.

Kept, because they protect the person: whether they really ask to cancel a reminder, and whether a
message leaves when the server knows a reason for it to wait, such as an absence. The second looks at
a reminder asked for and not set, at something said to be done that waits, and at a question left
without an answer only run on those signs.

### 6. One page

*Assistant and bots* answers two questions: what they read, and how they write. It takes the place of
Sources and of the guidelines in the settings. Their addresses lead there.

## Consequences

- A trial costs two calls, only when a method is proposed or when somebody asks to see one on their
  latest post.
- A model may still invent a detail, more often when a method asks for a livelier text. The person
  reads it before anything is planned.
- A small model may forget to propose a method. The library is one press away.
- Public readings depend on what each place shows: Bluesky and Mastodon give likes, feeds do not.
- Connections to other services are not decided here.
