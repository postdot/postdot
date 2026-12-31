# ADR-120: Judgement and initiative of the bots

- Status: accepted for §1 to §3; §4 built on request, wording and thresholds open to review
- Scope: `apps/api/src/modules/dots/initiative.ts`, `apps/api/src/modules/dots/context.ts`, migration 0121, `apps/api/src/modules/projects/project-tool.ts`, `apps/api/src/modules/sources/source-manage-tools.ts`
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
4. **Initiative has three levels.** *Little* answers, warns and keeps promises; *some*, the default,
   also proposes the next useful step; *a lot* brings ideas by itself. The level changes how often a
   bot proposes, asks and writes first, never what it may do: permissions stay apart. Something false,
   broken or misplaced is said at every level.

   The server holds what it can, so the prompt only carries one sentence for each level:

   | | Little | Some | A lot |
   | --- | --- | --- | --- |
   | A message nobody asked for | only a warning or a promise, checked before it leaves | as in ADR-118 | the same |
   | A card in a turn nobody started | only from a moment set with the person, or a post that failed; one may wait | three may wait | five may wait |
   | New looks planned while they are away | none | free | free, and one look for an occasion after a quiet day, at most every other day, never in the quiet hours |
   | News of a followed site | does not wake it | wakes it | wakes it |
   | A question at the end of an answer | looked at again once | free | free |

   It moves one step at a time. With their words: "less" or "more", quoted from the message being
   answered. By itself, down only: the last three things it proposed by itself were refused without a
   word, or left for two days (a message) or three (a card). A refusal that says why is about the
   post and starts the count again; a post they asked for, a failed post, a reminder and a declared
   absence do not count. The bot says it once in the conversation, in the words of Postdot and
   without ringing, with the way back.

   A level chosen on the page or named in words stays until they say otherwise.

## Consequences

- The setting is on the page of the bot, in Studio and on the phone, beside what it may do. Bots have
  no public API, command or MCP tool yet, so neither does this.
- Small models say that they will propose less and do not write it down. The server compares the
  words of the person with a list for each language and asks for a second look; a wrong alarm costs
  one call. A wording outside the lists is left to the model.
- A request may be answered by a remark. It is said once.
- Behaviour is judged on conversations with small models: something foreign in a clear project, in a
  project already mixed, a newcomer with several activities, a fitting request which must bring no
  remark, and a person who asks for less.
