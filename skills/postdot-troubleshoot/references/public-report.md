# Public report draft

Optional. The same flow, templates and checklist appear on
https://postdot.app/docs/help#report-with-your-agent, so the user reads what you read.

## Flow

1. You can offer it once, after you finish the task or describe the blocker and its
   workaround. A refusal, silence or a session without a person ends it there.
2. With the user's agreement, write the draft locally. Mark unverified claims as such
   and write "unknown" or "not tested" instead of a guess. Keep the title under 120
   characters and the whole draft under about 4 KiB; show any shortening.
3. Remove everything on the checklist below. If a detail cannot be made safe, omit it.
4. If the user agrees, search public issues by a non-sensitive symptom or error code
   and show a close match. The user decides whether to comment there instead.
5. Show the exact text, the destination (a public issue on github.com/postdot/postdot)
   and the posting identity (the GitHub account the user signs in with). Issues and
   GitHub usernames are public.
6. Give the matching form link. The user edits, pastes and submits the report. Open
   the form without prefilled fields: URL parameters reach GitHub before submission.

A possible security problem never goes in a public issue. Point the user to
https://github.com/postdot/postdot/security/advisories/new and SECURITY.md.

## Pick the form

- Failing install step, version mismatch or bug:
  https://github.com/postdot/postdot/issues/new?template=bug_report.yml
- Missing network, format, action or setting:
  https://github.com/postdot/postdot/issues/new?template=feature_request.yml
- Missing guide or unexplained step:
  https://github.com/postdot/postdot/issues/new?template=question.yml

## Templates

Each heading matches a form field.

```markdown
Title: <short symptom>

## What happened?

I did: <the action>
I expected: <the result>
I saw instead: <what happened, with the exact error message if there is one>

## Steps to reproduce

1. <first step>
2. <next step>

## Postdot version

<for example 0.1.0-alpha.16>

## How do you run Postdot?

<Docker Compose with SQLite, Docker Compose with PostgreSQL, Kubernetes, Docker Swarm,
built from source, or something else>

## Anything else

<workaround, uncertainty, one short sanitized error line>
```

```markdown
Title: <the work the user is trying to do>

## What do you need?

<what the user is trying to do, and where Postdot stops them today>

## What would good look like?

<how they would know it works>

## Anything else

<Postdot version, a link to the platform's public API docs, examples from other tools>
```

```markdown
Title: <the question in one line>

## Your question

<what the user wants to do, or the guide they looked for>

## Context

<Postdot version, how they run it, what they tried, the public docs page they read>
```

## Checklist

Remove before showing the draft:

- API keys, passwords, tokens, cookies, authorization headers, encryption keys and
  invitation links.
- Any `.env` content or full configuration.
- Private hostnames, internal URLs, signed media links, identifiers and file paths
  with usernames. Keep public docs URLs only, without query strings or fragments.
- Email addresses, names and other personal details.
- Raw logs, transcripts and attachments. Keep one short sanitized error line or code
  if it matters.
- Post content, media and customer data.
