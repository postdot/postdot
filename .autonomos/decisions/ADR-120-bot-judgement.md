# ADR-120: Judgement and initiative of the bots

- Status: accepted for §1 to §3; §4 proposed, not built
- Scope: `apps/api/src/modules/dots/context.ts`, `apps/api/src/modules/projects/project-tool.ts`, `apps/api/src/modules/sources/source-manage-tools.ts`
- Related decisions: [ADR-117](ADR-117-dot-memory.md), [ADR-118](ADR-118-dot-life.md), [ADR-119](ADR-119-project-sources.md)

## Context

The owner gave a bot two sites of theirs which had nothing to do with its project. It added both
without a word, wrote a post for one of them under the wrong name, and only called this
inconsistent when asked, one site at a time. It could not offer a way out: no tool opened a
project. People do not know what Postdot can do, by lack of time or of interest. A companion that
obeys and explains leaves them with the work.

Two different things are needed. **Judgement** is seeing that something does not fit. **Initiative**
is what the bot does about it without being asked.

## Decision

1. **Judge before doing.** What does not fit the project or its readers is said in the same message,
   with a way out. What can be undone is still done at once; a post for another activity waits for
   its own project. When the person insists, the bot does it and drops the subject.
2. **A project is opened by talking.** `create_project` is always a card, whatever the bot may do
   alone. Accepted, the bot that proposed it works there too, and the card says so.
3. **The reminder sits where it is needed.** The result of `add_source` asks the model to compare the
   source with the project. Small models follow this much better than a general rule alone.
4. **Initiative has three levels** (proposed): *little* answers and warns only; *some*, the default,
   also proposes the next useful step; *a lot* brings ideas by itself and does what it is allowed to
   do. The level changes how often a bot proposes, never what it may do: permissions stay apart. It
   moves with the exchanges: refused, ignored or unwelcome proposals lower it by one step, a request
   for ideas raises it, and the bot says so once, in a sentence. The person can set it, and a level
   they set themselves is not moved without their word.
   Warnings are not initiative: something false, broken or misplaced is said at every level.

Until §4 is built, the prompt asks the bot to watch how its ideas are received, and `set_manner`
keeps an explicit wish.

## Consequences

- A request may be answered by a remark. It is said once.
- Behaviour is judged on conversations with small models: something foreign in a clear project, in a
  project already mixed, a newcomer with several activities, a fitting request which must bring no
  remark, and a person who asks for less.
