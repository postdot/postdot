# ADR-121: Versions of a post, and how a project speaks

- Status: proposed
- Scope: `apps/api/src/modules/voice`, `packages/core/src/post-versions.ts`, `packages/db/src/post-versions-store.ts`, migration 0120, the bots, the Assistant, Studio and the phone app
- Provenance: owner request and approved drawings, 2026-12-31; trials with two small models
- Related decisions: [ADR-106](ADR-106-assistant-memory.md), [ADR-117](ADR-117-dot-memory.md),
  [ADR-118](ADR-118-dot-life.md), [ADR-119](ADR-119-project-sources.md)

## Context

A person finds it easier to choose among texts than to describe a tone. Until now each proposal was
a card of its own, so all of them could be accepted, and nothing was learned from the choice.

## Decision

### 1. One set, one choice

Two to four versions of one post form a set of the project. Nothing becomes a draft until one is
taken. Then the post is made from it, and the same block shows it with its time and the button to
plan it. Another version may take its place until the post goes out: the publication, its channels
and its date stay, only the text changes. What somebody changed by hand stays with the version they
changed. After that the versions are only read. Refusing removes the draft the set made, never one
that was there before.

A choice names the revision it was made from and holds the set for a minute, so two people cannot
both choose. The post has a name of its own: a choice cut by a restart is finished by the next one
without a second post. Every step goes through the public API with the rights of the person who
chooses.

### 2. Words

Words count as much as buttons. A changed or mixed text joins the set and is taken. None is an
answer too: the question that follows has three short answers, and no other versions are written
before one comes.

### 3. When, and how different

A bot shows versions when somebody asks for several, or while nothing says how the project speaks: no
guideline about its tone, fewer than five public posts and fewer than three choices. In that case one
draft is sent back once, and so is an answer that brings no post. Nobody chooses when nobody is
there: a turn the bot started proposes one post.

Asked for three versions, small models write one text three times: every fact is in each. So the news
is written once for the set, and each version names one other fact, which no other tells. The server
compares what the texts tell, whatever the order and without a model, and sends back once what
repeats another version. After that a version only has to add something, because news with a day, a
place and a price takes much of a short post. Two more tries at most, then one post.

When a bot wrote from the words of the person alone, a short question to a small effort compares the
texts with those words, once in a turn. What nobody said is sent back with a request to change only
that. Jokes stay.

### 4. What is learned

The choices belong to the project, for every bot and the Assistant. One choice is no rule: it only
puts that way first next time. When three of the latest six posts took the same way, one sentence is
proposed with the posts it comes from. The same post counts once. A no is kept, and that way is not
proposed again. A yes is a guideline, with its posts as its origins, and only the people who manage
the guidelines may give it.

A language somebody asks for is kept at once, because nobody wants to repeat it. The server looks for
their exact words. "Only this post" puts back the guideline that was there.

### 5. Why a bot asks

A turn keeps, of what it read outside the sources, at most three references: the author or the title,
the post or the site, a passage of up to 200 characters for a comment, and the address. The card shows
them before its buttons.

## Consequences

- The name of a way is chosen by the model, which is given the earlier names. Two names for one way
  count apart, so a sentence may come later than it could.
- Comparing words finds the same text, not the same idea said otherwise.
- A version may still hold a detail nobody gave: the check is a model, asked once, and it is skipped
  when the bot read something, which may hold what the person did not say. The Assistant has no such
  check. The person reads the text before anything is planned.
- The Assistant cannot take a message while one of its cards waits, so "See other ways" is only on the
  cards of the bots.
