# Studio review, first pass

Every screen of the seeded demo rendered at 1440 and 390 px, light theme, plus a post opened
from the queue and a post written in the composer. Judged by use, not by the existing rules.
Not covered yet: dark theme, right-to-left, the assistant, dialogs, error states, and an
installation with much data.

## Fixed in this pass

- **S1, critical.** Each tab held two live connections. Over HTTP/1.1 a browser allows six per
  site: the third tab stopped loading data and the fourth did not open. Open tabs now share one
  connection per stream. The assistant streams are separate and still one per tab.
- **S2.** The local demo ran with the test-only open sign-up. It now closes after the first
  account, as an installation does.

## Causes behind most of the rest

1. **Planning is split in two.** Overview is a calendar and Queue is a list of the same posts.
   Nothing answers "what needs me today".
2. **The composer shows its machinery.** Two rows of channel chips, "All channels" lit with one
   channel selected, four ways to save, "Publish by hand" as an unexplained default.
3. **No shared page frame.** Content starts at three different left edges, so the page jumps
   from one entry to the next.
4. **Empty and rare things weigh as much as useful ones.** Thirteen sidebar entries at one
   level, and more settings entries than fit in 900 px.

## Findings

| Id  | Where            | What is wrong                                                                      |
| --- | ---------------- | ---------------------------------------------------------------------------------- |
| S3  | Inbox            | The channel filter fills the row and pushes the search onto a line of its own      |
| S4  | Queue            | "UTC time" on every row; previews cut at two thirds of a row with room left        |
| S5  | Queue            | Status is a colored dot with no visible meaning                                    |
| S6  | Project activity | One line per channel and step: a single post fills four lines                      |
| S7  | Performance      | Most figures say "Not collected"; figures in one row sit at different heights      |
| S8  | Performance      | Workspace table names the project column "Overview"                                |
| S9  | Workspace        | "All clients" filter placed under the channel list it filters                      |
| S10 | Media            | Trash alone on its own row                                                         |
| S11 | People           | The group form is always open, even with no group to choose                         |
| S12 | Workspace        | The new client form is always open                                                 |
| S13 | General          | Telemetry shows an "on" switch and says that it is off                             |
| S14 | Diagnostics      | A check mark is shown before any check has run                                     |
| S15 | Overview, phone  | Title, summary, dates, filters and views come before any post                      |
| S16 | Composer, phone  | Channel chips take four lines before the text                                      |
| S17 | Demo             | Posts are scheduled in 2035, so the calendar always looks empty                    |

## Order

1. Page frame, navigation and the demo dates.
2. Planning: one place for the calendar and the list, and a real Overview.
3. Composer, on desktop and phone.
4. Inbox, activity and performance.
5. Settings, workspace and people.
6. Dark theme, right-to-left, assistant, dialogs and error states.
