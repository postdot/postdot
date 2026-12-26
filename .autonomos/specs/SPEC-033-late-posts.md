# SPEC-033: A planned post that is late

- Status: accepted (owner, 2026-12-26)
- Related: ADR-009 and ADR-090 (one effect per intent), SPEC-009 (channel cadence), ADR-107 (project
  policy)

## Why

A server that was off for a day used to send everything planned meanwhile as soon as it woke. A good
morning published at midnight, two days later, is worse than one that waits for its author.

## The rule

- A post leaves up to **6 hours** after its time. Later, it does not leave: it stops, appears in
  "Needs you", the people who follow failures are told, and somebody publishes it now, picks a new
  time or cancels it.
- Each project changes the limit in its policy: 5 minutes to 30 days, or always publish. Nothing is
  asked at installation or when a channel is added.
- The limit also speaks for a post that could not leave for another reason, such as a channel that lost
  its connection: no planned post stays in the past without a word.

## How it stops

It takes the state `failed`, with a reason of its own (`latePostErrorMessage`), and the fact
`publication.late`. Every client already shows and repairs a failed post, the phone app of 0.13
included. Studio and the phone recognize the reason and say "Too late", never "Failed". Rescheduling
accepts it, which no other failed post allows: nothing was sent, so its work simply gets a new time.

The check runs in the transaction that picks work, so nothing late can slip through between the two.

## What counts as late

The delay runs from the moment the post was last due to leave:

- **Planned time**, for a first attempt. The spacing rules of a channel do not extend it: a post its
  queue would send ten hours late waits for a person too.
- **A retry** is due at its own time, so one under way is never cut by how long ago the post was
  planned. Postdot tries three times within minutes. If the server stops between two tries and comes
  back after the limit, the post waits: two days later is two days later.
- **Interrupted work** is due again from the moment its worker stopped, not from when it was noticed.
- **A thread** partly published follows the same rule. "Publish now" goes on after the last message
  that was confirmed.

## Around it

- **Repeating posts**: the series goes on with its next future date at the usual hour; dates that went
  by are not made up for. The missed occurrence waits like any other and starts no second series.
- **Posts published by hand** never leave alone. They already wait as due.
- **First comments and replies** are not limited. They belong to a post that is already out, and a late
  link under it is better than none.
- **Archived projects**: posts whose time passed meanwhile wait for a person after the project returns.
