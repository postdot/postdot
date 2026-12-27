# AGENT-IDENTITY: who did what, and how far an agent may go

- What and why: SPEC-032. Migration 0110 only adds columns.
- Proof: `acted-through.test.ts` and `agent-autonomy.test.ts` (API), each decision case on SQLite and
  PostgreSQL, through HTTP and MCP; the Telegram worker test checks that the agent's name is in the
  history and in no request to the network; notifications on both paths.
- Tried on a copy of the demo installation: an agent through MCP, one through the CLI, Studio.
- Two test fixtures believed they made limited keys with an unknown `permissions` field; the server
  ignored it and gave every right. The new default makes such a mistake harmless.
- Not done: the names shown on replies and first comments written in Postdot stay the person's.
