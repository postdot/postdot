# Postdot Mobile design contract

Status: owner-accepted (2026-12-15), reviewed against the merged redesign (2026-12-16).
Scope: `apps/mobile` on iOS, Android and the web preview.

This contract adapts Studio's identity (`DESIGN.md`, ADR-103) to native ergonomics. These are
decisions, not suggestions: change the code or change this file, never ignore the difference.

## 1. Shell

- Five tabs: Queue, Calendar, Inbox, Performance, Approvals. Approvals and Inbox carry a count
  badge only above zero (apple green fill with dark ink, 4 px corner, `99+` cap) and tab switches never animate.
  Composing is an action, not a tab. Media is a stack screen from the top-bar gallery control and
  the Compose library picker, never a tab.
- Top bar: the Postdot mark, then the project name (17 / 600), which opens the menu of projects. The
  chevron appears only when more than one project exists, and the settings control sits at the end.
  One flat row on the page surface with a bottom border. No `/` breadcrumb.
- The floating create button (48, radius 6) opens Compose from the bottom-end thumb zone above the
  tab bar, carrying the selected calendar day. Its fill is always `theme.action`.
- Lists that end above that button reserve its clearance (16 dp edge + 48 dp control + 24 dp), so no
  row, thumbnail or last card rests under it.
- Compose and Settings are stack screens with their own header, so no tab bar sits below them.
- One job per screen, with a title that matches its tab label (22 / 600).
- Inbox rows emphasise unreplied comments by weight, never a pill; the reply composer lives in the
  comment sheet with the publication context above it.
- Performance is the Studio delivery projection as counters, plain day bars and per-channel rows;
  an empty period states that nothing was published instead of drawing empty charts.

## 1b. Where an action happens

Agreed with the owner on 25 December 2026. Take the lightest that does the job:

| The person wants to                                        | Use                              | Code                   |
| ---------------------------------------------------------- | -------------------------------- | ---------------------- |
| change a name or a value                                   | the row itself, or a name dialog | `TextInput`, `askName` |
| choose between a few actions or options                    | a menu held to its button        | `Menu`, `MenuRow`      |
| read a few facts about what they touched                   | a popover                        | `Popover`              |
| lose something                                             | a question in the middle         | `askBefore`            |
| set something with the page in view, or search a long list | a bottom sheet                   | `BottomSheet`          |
| concentrate: write a post, retouch an image                | a screen of its own              | a route                |

- A choice followed by another one, such as the Assistant's model then its reasoning, is a page that
  stays open (`SubPage`, with its `footer` for what always stays in view).
- The chosen row of a picker is filled (`fill` on a `Menu`), without a check mark: nothing beside it
  moves.
- A popover is held to the margins of the screen, not to its button (`popoverPlace`).
- A sheet never holds two or three buttons, and never asks for a yes or a no.
- A search narrows or covers the page it was opened from. It is not a place to go to.
- Menus and dialogs are the phone's own, through `@expo/ui`: Compose on Android, SwiftUI and UIKit
  on iOS. Do not remake one in JavaScript. They take our colours, our font and Solar's glyphs
  (`scripts/mobile-menu-icons.ts`).
- A menu whose button is a whole row stands under the end of the row (`row`), clear of the edge.
- Opened while typing, a menu leaves the keyboard where it is.
- Look at the shadow and the corners of what floats, on light and on dark, before accepting it.

## 2. Type and colour

- Host Grotesk, four static instances (400 / 500 / 600 / 700); native selects the family per weight
  instead of varying a weight. Times, counters and day numbers use `tabular-nums`.
- Light: page `#f4f4f4`, surface `#ffffff`, recessed `#ededed`, selected `#e4e4e4`, border
  `#e2e2e2`, ink `#1c1c1c`, muted `#666666`, action `#1c1c1c`, action ink `#ffffff`, accent
  `#2457d6`, danger `#c62828`, attention `#1c1c1c`, highlight `#a6dc2f`, queued `#2e6b7a`, published `#1e7d46`, draft
  `#6d6d64`.
- Dark: page `#171717`, surface `#202020`, recessed `#252525`, selected `#323232`, border
  `#2e2e2e`, ink `#f4f4f4`, muted `#aaaaaa`, action `#f4f4f4`, action ink `#1c1c1c`, accent
  `#94b5ff`, danger `#f2857f`, attention `#f4f4f4`, highlight `#b7ea4e`, queued `#8fd0dd`, published `#7fd6a4`, draft
  `#b8b8ae`.
- Primary action fills stay neutral: `action` with `actionInk`. Accent marks links, selected
  controls (rings, check marks, the selected day rule), today's number and the calendar empty-day
  action. Danger, queued, published and draft only colour the state they name; attention
  is ink. `highlight` (dark ink on it) is the one bright mark, sparingly: the bell dot, a counter,
  the badge of a post that waits; never a word, a button or a large area.
- No decorative shadow. Hierarchy comes from surface value, `StyleSheet.hairlineWidth` borders and
  weight.

## 3. Radius

- `4` for avatars, thumbnails, inputs, chips, icon buttons, counter badges, segmented controls and
  day cells.
- `6` for a primary action fill, a grouped settings container and the create button.
- `12` for the top corners of a bottom sheet, `14` for a menu. A dialog keeps the shape of the phone.
- Nothing is a capsule. A `999` pill reads as generic mobile chrome, not as Postdot.

## 4. Publication row (Queue and Calendar agenda)

- Full-bleed on the surface, separated by hairlines: no card, no rounded container, no elevation.
- Leading avatar (32, radius 4) with the channel's real profile image, otherwise initials without
  `@`, taken from the first two name segments. The provider badge sits at the bottom-end (14,
  radius 3) inside a 1.5 ring of the surface colour. One identity per account: one avatar and one
  name, never a second handle line.
- First line: channel name (12 / 500, muted), a state word only when a person must act, then the
  time at the end (tabular). Tap opens the sheet and fires one light haptic; press scales to 0.99.
  Rows carry no swipe actions.
- Title 15 / 600 on one line, then the excerpt 13 / 400 muted on one line, replaced by the concrete
  error reason in danger.
- A 44 thumbnail (radius 4) appears only with media, carrying `+n` when there are more.

## 5. Publication sheet

- Order: header, one state line, content with media, one action row, destructive action last.
- The header names the channel once (avatar, name, platform or delivery mode, close). No row repeats
  that identity, and no chevron marks a row that does not navigate.
- The state line says one thing: published or scheduled with its time, or the failure reason in
  danger.
- The action row holds the contextual primary (retry, mark published, reschedule, undo), one copy
  icon, and an overflow `⋯` for the second copy action. Cancel publication is red text at the end.
- A time in the project zone reads `16 Dec, 10:00, Paris time`. The `, <City> time` suffix appears
  only when that zone's offset differs from the device's at that instant, so a reader in the same
  offset never sees a redundant label.

## 6. Queue

- Groups in this order: Needs attention, then one group per day, then No date, then Published.
- Needs attention holds failures, ambiguous outcomes, review-required work and manual posts whose
  time has come. A day heading reads Today, Tomorrow, or weekday and date.
- Rows keep time order and show the time only; the Published group adds the date, and an undated
  draft shows no time at all.
- Filter tabs are underlined text with plain muted counts. An empty group emits no heading, and an
  empty view states the situation and offers one action.
- Under the title, figures with a nonzero count (Scheduled, Planned, Failed) open the matching
  filter; a zero figure never shows. Right-to-left locales put the count before its label.
- A 3 px start bar marks failed, ambiguous, review-required and due manual rows. A healthy row
  carries no colour beyond its hairline.

## 7. Calendar

- One surface carries the month label, the date stepper (previous, Today, next), the Week | Month
  control and the day strip, attached under the top bar. Stepper segments are 36, toggle options 32,
  both inside one bordered control at radius 4.
- Selected day is a filled `action` square (radius 4) with action ink, today is a 600 accent number,
  and out-of-month days sit at 45 percent.
- A 12 x 2 mark under a day means work: danger for a failure, accent while the day is selected,
  muted otherwise.
- Undated drafts never appear in Calendar. A day with nothing reads "Nothing scheduled" and offers
  an accent "Schedule a post" action that opens Compose on that date.

- The filter sits at the end of the header and opens the List's own menu: channels, state, assignee,
  campaign. What is chosen reads in words on one line under the days, with one way to clear it.
- Time another project takes on a shared channel is listed after the day's own posts: muted, with a
  lock, never pressed, and never a mark under a day.

## 8. Compose

- The channel picker is a row of 40 avatars: a selected one carries a 2 px accent ring, an unselected
  one sits at 40 percent opacity. Preselect the channel the composer was opened from, else the
  last-used selection for this project, else none. Never every channel.
- The counter reads `n / limit` against the strictest limit among the selected channels, plain `n`
  when none publishes one, and turns danger past the limit.
- The docked toolbar holds media, schedule and the primary action, and owns the bottom inset because
  no tab bar sits below. The primary action schedules at the chosen time when a schedule is set, and
  saves a draft otherwise.

## 9. Approvals

- The same full-bleed surface and hairline as Queue at a larger scale: a 40 avatar, the channel name
  at 15 / 600, the proposed time at 13 muted, then the title and excerpt with a 64 thumbnail.
- One inline action row: the contextual primary (approve, or schedule a new time when the proposed
  one has passed), reject, and an overflow `⋯`.
- A proposed time already past shows as a warning chip.
- Reject opens a sheet with an optional note and its red confirm action at the end. Errors and
  confirmations stay inside the row.

## 9b. Bots

- They stand beside the Assistant wherever it opens: in the menu of the top bar and at the top of the
  drawer, by their faces. Without a bot, that key opens the Assistant at once.
- The conversation is one page for months: it opens at the end, at the first line that was not read,
  or where the person was. Its days are quiet words, and why the bot speaks stands above what it says.
- What the bot says has no bubble; what the person says has one. A message held opens what can be
  done with it, under the finger.
- A card shows the real text and pictures of each channel, then what happens to it in words. Why it is
  refused is asked in the middle of the screen, and may stay empty.
- A sentence of its page is written over where it is read. A picture in a line that wraps has no
  height on Android: put pictures in lines of their own.
- A bot rings by its name and face, one notification for each bot. Nothing rings for the conversation
  on the screen, and opening it takes the notification away.

## 10. Wording and accessibility

- The language picker shows each language's country flag beside its native name. The flag is
  decoration, hidden from screen readers, because the row is named by the language itself.
- No middle dot `·` separator in UI text. Separate with a line break, a comma or a period. A time
  zone is written `, <City> time`.
- No uppercase with letter-spacing on labels or headings, no coloured state pill repeated on every
  row, no stacked 16 to 20 px floating cards in Queue or Calendar.
- Light, dark and RTL are all required. Use logical properties (`marginStart`, `paddingEnd`), set
  `direction` at the root and in a sheet, and mirror directional glyphs.

## 11. Review a surface before accepting it

- Render it with realistic data: several channels, one post fanned out, long names, both themes and
  both text directions.
- A passing test or a satisfied line in this file is not evidence that a screen reads well. When a
  rule here makes the product worse, report it and propose the revision instead of complying.
