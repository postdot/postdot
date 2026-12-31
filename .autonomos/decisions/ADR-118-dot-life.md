# ADR-118: How a dot lives

- Status: proposed
- Scope: `apps/api/src/modules/dots`, `apps/api/src/modules/assistant/companion.ts`, migrations 0115 and 0116
- Provenance: owner request, 2026-12-30; an accelerated trial with small models
- Related decisions: [ADR-117](ADR-117-dot-memory.md), [ADR-104](ADR-104-assistant-in-studio.md),
  [ADR-105](ADR-105-assistant-scope-and-prompt-injection-defence.md),
  [ADR-097](ADR-097-selectable-storage-profiles.md)

## Context

A dot carries the communication of a person's projects for months. It needs one conversation that
does not end, moments of its own, a way to reach the person, and hands. The Assistant already has an
engine, tools, an evaluator of actions, a budget and a stop. This record says what a dot shares with
it and what is its own. Nothing changes for the Assistant.

## Decision

### 1. One conversation, kept apart from what the model reads

The conversation is a table in the main database: every message, card, action and notice, a page at
a time. The person reads all of it and can erase any line. What the model works with is a separate
transcript in the Assistant's engine, disposable: it is renewed after 36 lines, when a request grows
past 20,000 tokens, and whenever something it holds was erased. A new one starts with the last 12
lines. Memory and recall carry the rest. No model writes a summary.

### 2. Turns

A turn starts because the dot was just created, because the person wrote, because a moment it chose
came, or because something it watches happened. One turn at a time for each dot: it is claimed in
the database with everything that waits, and what arrives meanwhile goes to the next one. The
server that holds the Assistant's conversations runs them. A turn whose server stopped goes on
where it was; after three attempts it ends and says so.

### 3. What wakes it

The dot sets its own wake-ups (once, daily, weekly) and watches (a comment, a post that went out or
could not, the results of a post after some hours, an article of a followed site), each with a
reason the person can read. It starts with three watches: comments, posts that could
not go out, and articles of the sites its projects follow. In the trial, a dot left to choose did not
watch them and missed the one event that mattered; another stopped watching to respect an
absence. Only the person can stop these three: being woken disturbs nobody, a message does.
What the person says it takes care of, in one sentence, narrows them: a small effort keeps those
that serve it, and keeps all three when no answer can be read. Without that sentence, it carries the
whole communication.
Limits: 10 wake-ups, 15 watches, 24 turns of its own a day, ten minutes apart. A moment that came
while the server was off comes once, late, and says so.

A reminder the person asked for is not one of these. It is a promise, so Postdot keeps it without a
model: at its minute, the words of the promise become a message of the dot and leave by the usual
ways. Neither a pause, an absence, a spent budget, the stop for automations nor the second look keeps
it from arriving; the quiet hours hold it only when the person did not name the hour. It may be one
minute away, once or repeated, up to 50 at a time. The person removes it on the dot's page. The dot
may only when what they have just written asks for it, which a small effort confirms: in a trial, a
dot told of an absence removed the reminder it had promised minutes before. When no channel would
ring, the dot is told so as it promises. A reminder costs no turn, and does not count as a message
left unanswered.

### 4. Silence is a normal end

When the person did not start the turn, nothing the model writes reaches them, except through one
tool, once a turn. The message is looked at again first. Without a model: did they write meanwhile,
was it dealt with, was it said already, does something newer wait, have they left messages
unanswered. Each unanswered message makes the next one wait longer: 20 hours, 3 days, 7 days,
14 days. When a doubt remains, a small effort answers one short question. What the person said they
want to hear about passes these checks and the quiet hours.

A turn the person started may end without a message too. The model answers with one mark, and the
person is shown that they were read. The server also holds back an answer that only acknowledges
("Understood", "Noted"), in the languages of Postdot, unless they had asked something. The trial
judged a third of the messages useless, most of them of this kind.

Silence reads as a breakdown when words were due. An answer to a question of the dot always gets
some. When a message without an answer taught the dot something, its memory reads it at once, and the
message shows what was kept, with the way to the memory. An answer the person stops stays as far as
it was written, and says that it was stopped.

Before an answer is kept, the server looks for three faults without a model: a reminder asked for and
not set, a post said to be planned, moved or published while its card still waits, and silence after
the dot's own question. The dot is then asked, once, to look again. The words that show the first two
are listed for the languages where they are plain; a false alarm costs one call and changes nothing.

### 5. Reaching the person

A message appears in the conversation at once. It also goes to the personal channels where the
person lets some alert through, or to those they chose for this dot, once the quiet hours are over
(21:00 to 8:00 until they change them, in their time zone). It does not ring when they have written
or answered a card since. Each delivery leaves at most once, except when a channel says it is busy.

A registered phone rings without any other alert: its person said yes to notifications on it. The
message carries the face of the dot, encrypted with the rest, and the phone draws it: a person who
writes, not an alert of an app. The phone keeps silent for the conversation on its screen.

### 6. What it may do

It has the tools of the Assistant, behind an API that knows only its own projects. The same
evaluator decides, with permissions given to this dot, project by project. One rule differs: a dot
that was given the leave to reply may answer a comment nobody asked it to answer. Words from outside
widen nothing else: once some are in view, only what the person asked for goes without a card. The
card says so, with the source when one is the reason, and a source its person called theirs does not
count ([ADR-119](ADR-119-project-sources.md) §5).

A card does not hold the turn. It is stored with what it showed and waits as long as needed. When
the person accepts, the action runs on exactly that, or stops and says what changed. A newer card on
the same post takes the place of the older one, and three cards at most wait after turns nobody
started.

A refused card takes its draft with it when the dot made that draft and nobody changed it since. The
card keeps it, and gives it back when the person wants it.

A private word stops a draft, a card, a publication, a reply and a web search, and is looked for
again when a card is accepted.

Asked to show a post, a picture, a comment or results, it draws them in the conversation with the
blocks of the Assistant, on a line of their own. When nobody is there, nothing is drawn. A reply
Postdot cannot post is not a dead end: the comment appears with the text under it, a button that
copies the text and the way to the comment.

Its browser is a session of its own in each project, `bot-` and its id. Only its person may watch it
or take over, whatever roles others have in the project, and no list names it. Reading and typing go
on during the turn; words are checked against private ones before they reach a page. What would send
something waits on a card, like any action, without holding the turn. The page must still be the one
the card described when the person accepts, and anything the dot does on it meanwhile takes the card
back. Removing the dot signs it out everywhere.

Pictures and videos cost money, so they ask. What was made appears in the conversation, and the dot
goes on with it. When a tool is missing on the installation, the dot knows which, and who can add
it: it says so once, when it is needed.

### 7. What was said in public stays true

A turn receives the posts of its projects, public or planned, that share words with what the turn
is about. It gets the material, not a scenario.

### 8. Stopping, pausing, erasing

A pause stops the turn under way, the wake-ups and the watches, and forgets what waited; a paused
dot still answers. What happened during the pause is not news afterwards. The stop for automations
of the installation (ADR-105) covers every turn nobody started. Removing a dot erases its
conversation, memory, cards and permissions.

### 9. Cost

Everything counts in the person's Assistant budget. What a dot does by itself also has a monthly
ceiling of its own, 2 million tokens until the person changes it. When it is reached the dot says so
once, stops its own turns until the next month, and still answers.

### 10. How it speaks

It writes the way a colleague texts: one to three sentences, the main point first. Said this way,
with two short examples, answers were half as long in the trial, where a list of forbidden words
changed little. Long dashes become commas or full stops without a model, in the messages and in the
posts, while an answer arrives as once it is kept. Ranges, code, links and quotes stay, and so do
the languages where a long dash is grammar. A project whose posts or guidelines use them keeps them.

Tools give exact dates; people read them the way they are said, "at 3:21" today and the day's name
otherwise, whatever the model copied. The dot is told what the screens of Studio are called in the
language of the person.

The person changes its manner by asking. The dot writes it down in one or two sentences, it wins
over the default voice from the next message on, and the person reads and edits it on its page.

### 11. What the person sees

The conversation is a page on the Assistant's side of Studio, at `/dashboard/bots`. On screen the
word is "bot", held by one message of the catalogs; the code and the tables say dot.

A page the dot leads to opens beside the conversation, as for the Assistant; on a narrow screen it
takes the place, with the way back to the same line. The frame of Studio draws the conversation, not
the page, so it stays when the page changes.

A card shows what each channel receives now. When the person changed the text since, they agree to
what they see: the action goes with that, as long as the posts, channels and time are the same. A
picture nobody described, or a draft its channel would refuse, is sent back to the dot before a card
is made. An accepted card that could not be done is explained at once: whoever accepted it is there.

### 12. The bots it proposes

The Assistant and the dots can propose another dot. Creating one gives an access, so it is a card at
every level. The person reads who it would be and may change everything on the card, within what its
author has: its projects, and never more than the drafts nobody sees. The server checks this again
when the card is accepted, against what the author has then. Its name is never the one of somebody
who comments or is in the team. A person may have five, or what an administrator sets, from 1 to 50.
The new dot
writes first, and its first turn holds the words that called for it. Dots do not talk to each other.

## Consequences

- The model forgets the details of its work between two transcripts: tool results are not kept.
- Comments are known when Postdot has read them from the network, not before.
- A dot works only while the Assistant is configured and the server that leads is running.
- Similarity between two messages is measured on words. The same thing said otherwise can pass the
  first look and is left to the small effort, when a doubt was raised at all.
- A bot belongs to one person. Their keys, CLI and MCP clients can read it with `bot:read`
  and change it with `bot:write`. A key must cover all its projects. Only a signed-in person
  can change what it may do alone, including through an approval card.
- A clip that takes minutes is looked at with the rest, so it is told up to a minute late.
- The browser of a dot has one page, without a strip of tabs.
