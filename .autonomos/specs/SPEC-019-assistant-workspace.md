# SPEC-019 The assistant workspace

Status: accepted, 2026-11-27; steps 1 to 4 implemented (AI-718, AI-719, AI-720 shipped in 0.1.0-alpha.10; AI-725 completed on milestone/alpha-11). Owner took recommendations 3a to 3c of the
[editing and assistant proposal](https://claude.ai/artifact/THqQftHjBXsQ3eqkhjcZtF). Owner:
Product. Source: ISSUE-211. Builds on [SPEC-018](SPEC-018-assistant-in-studio.md) and
[ADR-104](../decisions/ADR-104-assistant-in-studio.md); amends ADR-104 decision 5.

## Problem

The first panel (AI-709, AI-710) treats the assistant as a drawer beside a page. For some people
the assistant will be the main way to use Postdot. It needs a place of its own, as in Cursor 2,
Claude and ChatGPT on desktop or Twenty's AI view, without ever covering the classic Studio.

## Principles

1. **Two modes of equal rank.** "Studio" and "Assistant" sit at the top of the sidebar. Neither is
   secondary; switching keeps each mode's state (page, scroll, open conversation, draft message).
2. **Side by side, never over.** The assistant never overlays a page. Studio pages open beside
   a conversation in a split view; a conversation stays beside Studio pages as a pane.
3. **Real pages, not copies.** "Open beside" shows the actual Studio page, fully usable, so a
   person can edit a post while the assistant waits for an approval.
4. **Studio draws, the model asks.** Rich answers are typed blocks that Studio renders with its
   own components. No code or markup from a model is executed or injected.
5. **Same access, same checks.** Everything from SPEC-018 holds: the person's own access, the
   assistant's own tools, approval before any change to delivery, deletion or sharing.

## Layout

- **Assistant mode.** The sidebar lists conversations (New conversation, search, groups Today,
  This week, Older; a pending approval shows on its row). The conversation takes the centre with
  a reading width of about 46rem.
- **Split view.** "Open beside" on a block or a link opens the page in a second pane. A separator
  resizes it (keyboard: arrow keys, Home and End; minimum width per pane); a control swaps the
  page pane to the left or right. Width and side are kept per person in the browser. Closing the
  page pane returns to the conversation alone.
- **Studio mode.** The current conversation can stay as a right pane beside any page, or collapse
  to a thin rail showing activity: an answer in progress, the number of approvals waiting. The
  rail opens the pane; it is keyboard reachable and named for screen readers.
- **Phone (under 768 px).** Assistant mode takes the full screen; "Open" goes to the page with a
  back link to the conversation. No split view and no rail; a pending approval shows as a badge
  on the Assistant mode switch.
- The window still scrolls the page (DESIGN.md, Page scrolling); each pane of the split view is a
  bounded frame with its own scroll, which is the stated exception.

## Composer

Multi-line text (Enter sends, Shift+Enter adds a line), Send turns into Stop during an answer,
the model picker of the conversation, and mentions with `@` for a project, post, publication or
channel (inserted as a reference the tools resolve, not as pasted text). Attachments, in order:

1. Postdot objects through `@` (step 2).
2. Media from the project library and files uploaded into it, passed as references (step 4).
   Sending images to a model waits for the image brick and a model that accepts them.
3. Dictation (step 4) through a transcription model the administrator enables; hidden when none
   is set. The browser's own speech recognition is not used: it sends audio to a third party.

## Conversations (decision 3a)

- Several conversations per person, replacing ADR-104 decision 5. Each has a title (named from
  the first exchange by the conversation's model, editable), a model, created and updated
  times, and an optional pin.
- Stored in the person's existing durable store (SPEC-018), with a small index table for listing
  and search on titles. Search covers titles first; message text search is a later addition.
- Delete one conversation, or all of them from account settings. The administrator's retention
  (90 days by default) applies per conversation, counted from its last message.
- A conversation opened in two tabs shows the same messages; only one answer runs at a time per
  conversation, and a second send waits or is refused in plain words.

## Models (decision 3b)

- The administrator enables a list of models for the installation (per provider connection) and
  marks one as the default. Studio, API, MCP and CLI expose the same setting; environment
  variables only seed it.
- A person picks a model per conversation from that list; a new conversation uses the
  person's last choice, else the default. If a model is later disabled, its conversations show
  that in one sentence and continue with the default after the person confirms.
- The picker shows each model's name and a short note the administrator may add ("fast",
  "best for long posts"); no prices or token counts in Studio.

## Rich blocks (decision 3c)

The assistant gets display tools; each returns data checked against a schema and Studio renders
it with existing components. First set:

| Block             | Shows                                                         | Opens beside        |
| ----------------- | ------------------------------------------------------------- | ------------------- |
| Post preview      | a channel version as that channel will show it                | the post page       |
| Publication list  | publications with channel, state and local time               | the Queue, filtered |
| Calendar extract  | a week or month with scheduled publications                   | the calendar        |
| Performance chart | one metric over time from saved engagement history            | Performance         |
| Approval card     | before and after for a change awaiting approval (exists)      | the affected page   |
| Choices           | two to five options as buttons; the choice is sent as a reply | none                |

Answers render Markdown (paragraphs, lists, emphasis, links to Studio pages) through a safe
renderer with no raw HTML. Free HTML in an isolated frame, MDX and generated-interface formats
are studied after this set.

## Steps

1. **Workspace shell**: the two modes, Assistant mode with the current single conversation,
   split view with Open beside, the Studio pane and rail, phone layout, Markdown answers.
2. **Conversations and models**: several conversations, sidebar history and title search, the
   model list in settings (Studio, API, MCP, CLI, docs), the picker, `@` mentions.
3. **Rich blocks**: the display tools and blocks above, evaluated with free models as in
   SPEC-018.
4. **Attachments and dictation**: library media and uploads as references, transcription model
   setting.

Each step ships complete: four languages, light and dark, 1440 and 390 px, keyboard and screen
reader paths, unit and e2e tests, docs. The Assistant mode is always reachable. When no model
is configured, it shows setup guidance in place of the composer.

## Not in scope

Documentation tools and installation context (later, without sensitive data), image generation,
event-started runs (SPEC-018 step 3), sharing conversations between people, message search.
