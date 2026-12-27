# LATE-POSTS: a planned post that is too late waits for a person

- What and why: SPEC-033. Migration 0111 adds one column to projects, 360 minutes by default.
- Proof: `late-posts.test.ts` on SQLite and PostgreSQL (limit to the millisecond, each way out, retry,
  outage during a retry, series, a channel that cannot send).
- Tried on a copy of the demo installation whose server "was off" for two days: Studio, an agent through
  MCP, one through the CLI.
- Found on the way: a post on a channel that cannot send stayed "scheduled" in the past without a word.
  The limit now speaks for it too.
