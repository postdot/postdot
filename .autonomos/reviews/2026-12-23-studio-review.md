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

## Outcome of the first night

Done: S1, S2 (#683); S3, S6, S13, S16, S17 and the shared page frame (#685); S8 to S12, S14
(settings lot). S4 is done by naming the project zone once per page. S7 is open.

Found while using the product, and fixed:

- The private assistant stream outlived the session that opened it (#684).
- Projects and workspaces could not be renamed on any surface (#685).
- The activity history stopped at its last 100 events (#685).
- Unsaved text on a post vanished on reload once someone else had saved it. It now comes back
  with the same choice an open page offers. Revisions decide, never clocks.
- The Overview counted channels where the Queue counted posts, for the same plan.
- Assistant answers showed tables as raw pipes; they could not be copied or asked again.

Found by making the server fail, wait or disappear, and fixed:

- A failed publications read was asked for again without a pause, 9,000 times in 16 seconds.
- One failed read replaced the whole application; a failed list claimed to be empty.
- Every live event refreshed an open tab four times. That hid that a changed role reached the tab
  only at the next heartbeat.
- "Publish now" (#685) never worked: its test answered in the server's place. A new action is now
  tried against the real server at least once.
- Over plain HTTP the browser withholds `crypto.randomUUID` and the clipboard. New post, then the
  whole of Studio since #683, depended on them.
- A creation repeated after a lost answer made a second post.

Found by reading every page and dialog in Arabic, in the dark theme, and by failing every write:

- The month counted its rows with the wrong entry height, so "+6 more" was cut off, or not drawn at
  all at 1920 by 1080 (#693).
- Switches, keycaps, file names and digits did not follow the direction or the digits of the
  language (#693).
- Actions started from the Queue and the calendar could fail without a word, and the message came
  out in the next dialog (#694). The other pages do tell their failures.
- The Queue row that asks for a person lost its title between a phone and a wide screen: the
  action and the state pushed it out. The title now gives way last.
- S5: the dot only marks a channel that needs attention, beside a written state. The calendar
  legend called that mark "Scheduled". S7: a channel count about engagement sat over the
  published bars, and posts without a reading offered their history.
- Most of the activity history read "Publication updated" (#696).
- A long press already moves a calendar entry on a phone, in Month and Day.

Found by sending odd requests, by failing or delaying the server, and by two people at once:

- **Since 0.9.0**, a mention, an assignment or an account alert was refused by the database and
  held back every later notice of the project (#699). The lists in the code and in the database
  are now tied by tests that store every kind.
- A null character, a blank name or an unknown channel answered 500 on fifteen routes (#699).
- Server data coming back wiped what a person had just entered in three forms (#698).
- A page cut off while it opened stayed blank, and "Retry" could not bring a lost file back (#696).
- Every page read its project twice on opening (#695).

Checked and sound: a member of another project gets nothing from any project route, and a viewer
can only read and set their own preferences (deletions were not tried); double clicks create once; no page claims to be empty while it loads; ten
pages hold in 21 languages at 360 px; typing in the phone app's composer costs 28 ms per key on a
processor slowed six times, in its web build.

Decided against:

- Hiding old tool results from a conversation once the person has lost access to a project. They
  have already read them and can still scroll to them; new calls are refused by the server.
- One queue per conversation in the assistant: the shared one also holds the limit on simultaneous
  answers, and only delays another person while a conversation opens.

Open:

- **Owner decision.** One Planning page (calendar and list) and an Overview that leads with what
  waits. It answers cause 1, but DESIGN.md records on 2026-09-28 that the owner refused an
  action-first Overview and a separate calendar route. Built and tested, left as a proposal.
- Cancelling publications says what it did but cannot be undone: cancelled is a final state.
- The assistant sends 71 tool definitions with every message. One sentence repeated sixty times is
  gone (a tenth of their size). Neither that change nor choosing fewer tools has been tried with a
  real model: the stored test key is not a valid OpenRouter key.
