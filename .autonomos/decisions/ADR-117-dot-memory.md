# ADR-117: What a dot remembers

- Status: proposed
- Scope: `apps/api/src/modules/dots`, the dot store and migration 0115 in `packages/db`
- Provenance: owner request, 2026-12-30; an accelerated trial of ten simulated months with small
  models, and a replay of 90 simulated days with this code
- Related decisions: [ADR-106](ADR-106-assistant-memory.md),
  [ADR-105](ADR-105-assistant-scope-and-prompt-injection-defence.md),
  [ADR-104](ADR-104-assistant-in-studio.md),
  [ADR-097](ADR-097-selectable-storage-profiles.md)

## Context

A dot is a companion a person creates in Postdot. It has a name, a face and the projects it may
open, and it carries their communication for months in one lasting conversation. The Assistant
answers questions in separate conversations and keeps a short list of preferences, each saved with
a card. Nothing in this record changes it.

In the trial, the dot wrote its own notes. They turned into a diary, and when the person wrongly
denied something they had said, small models erased the true note. A direction (who the project is
for, what the person hopes) changed the quality of the work more than detailed rules did.

## Decision

### 1. No card for each fact

The Assistant asks before it saves a preference; a dot does not. A card for each fact would
interrupt a relationship of months many times a week, and people would stop reading the cards. What
a card protects is protected another way:

- the server keeps a fact only when it finds the quoted words in a message the person wrote;
- each fact is shown with those words, its date and what it replaced;
- the person can correct it, erase it, erase everything, export it or turn learning off.

A fact gives no right. Permissions, approvals and budgets are checked elsewhere, as before.

### 2. Entries

An entry holds one fact: its kind (`about`, `preference`, `decision`, `promise`, `result`), its
project or none, whether it is private, when it became true, when it expires, and its source. The
source is a message with an exact quote, an event of the server, or the person's own wording.

- **Without a model**, the server keeps decisions on cards, permissions, and what became of a
  publication, read from the event journal. A later event about the same thing takes the place of
  the earlier one.
- **With a model**, once the conversation has been quiet for ten minutes, only the person's own
  messages are read. Quoted lines and pasted blocks are left out. The model proposes; the server
  checks the message, the quote, the project, credentials and the exclusions of ADR-106. The dot can
  ask to keep a fact at once, through the same check.
- The dot's own words and outside content are never a source by themselves. When the person clearly
  says yes to the one thing the dot had just asked, their yes and the words of that question are
  kept together as the source.

### 3. Truth stays

A new fact closes the old one and is linked to it. A fact about one project never closes a general
one: it is an exception. An older message never closes a newer fact. When the person denies having
said something that has a source, the entry is marked as disputed and stays in view with its quote,
even when the model proposes to close it. A denial marks one entry at most: the one its words name,
or the one the dot had just spoken of. When nothing tells which, none is marked and the dot asks. It
leaves the view when the person asks to drop it.

Once a day at most, and only after a change, a tidying pass closes what expired and lets the model
merge or shorten. The server refuses a wording that loses a name or a number, or adds something. The
originals stay, closed, and the pass can be undone.

### 4. What the model reads

Three parts, in this order, so that a provider can cache what does not change: who the dot is and
how it works; the direction and the active entries, within 6,000 characters; what the past says
about the subject at hand, within 2,400.

The last part is found without a model or embeddings: words, names, numbers and dates, where a rare
word counts for more and some room is kept for the newest mentions. The Assistant's search returns
one result for each conversation and needs every word to match, which does not suit one conversation
of months. Dots use its text rules and its index design on their own table.

### 5. Private words

A private entry carries the words that would give it away. A check without a model tells whether a
public text holds one of them, whatever its accents, case or spacing. It covers every project of the
dot, and facts that expired. It recognizes words, not hints: the instructions of the dot cover the
rest.

### 6. Erasure

- Forgetting an entry erases it, everything it replaced, and the copies of the messages that hold
  it. A quote of a word or two, such as "no", takes only its own message with it. The visible conversation is the
  person's: it stays, unless they ask in the same gesture to erase the messages that speak of it.
- Losing access to a project erases what the dot held about it. When the person only takes the
  project away from the dot, the entries stay closed to it and come back with the project.
- Deleting the dot, the account or the project erases everything in the same transaction.
- When an administrator erases Assistant memory (ADR-106), for one person or for everybody, what the
  dots of the same people remember is erased too, in the same transaction and under the same record,
  which holds no text. The dots, their conversation and their permissions stay.
- A person who creates a dot asks it to remember, so a dot learns until an administrator switches
  memory off. The installation tells "never chosen" (dots learn, the Assistant keeps its rule of
  ADR-106) from "switched off" (no dot learns, and its screen says so). Turning the switch on then
  off, or choosing off for dots too, is a decision; saving the settings for something else is not.
  What is said while it is off is not read afterwards.

### 7. Cost

The work on memory counts in the person's Assistant budget as background work, and stops with it.
Unread messages wait for the next budget. It uses the dot's model at its lowest effort; another
model can be chosen for it.

## Consequences

- A person who never opens the list may have a wrong fact about them kept for a while. The quote
  limits what can be invented, not what can be misread.
- A yes counts only when the dot had asked one thing, without a choice. A yes to two questions, or
  one the list of words does not know, teaches nothing: the dot has to ask again.
- Words are compared by their beginning, so recall is weaker in languages written without spaces.
