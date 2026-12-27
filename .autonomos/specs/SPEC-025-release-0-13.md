# SPEC-025: Postdot 0.13, the phone and the first quarter of an hour

- Status: accepted (owner, 2026-12-23)
- Provenance: planning conversation after 0.12.0. The owner moved every idea into this release:
  nothing waits for 0.14.
- Related: [ADR-112](../decisions/ADR-112-mobile-companion-architecture.md),
  [ADR-114](../decisions/ADR-114-expo-router-and-android-first.md),
  [ADR-115](../decisions/ADR-115-mobile-push-relay.md), `apps/mobile/DESIGN.md`

## What changes for mobile

ADR-112 kept the app behind Studio in priority and unpublished. The owner now wants it close to
Studio, as rich as a phone allows, the image editor included, and used every day. It is installed
from an APK attached to the GitHub release; stores wait.

Studio is the reference for what the app can do. A phone adds touch, the camera, the share sheet,
notifications and moments without a network. A feature is left out only when a blocking reason is
written here.

### Distance from Studio on 2026-12-23

| Studio                                                                    | App before this work                     |
| ------------------------------------------------------------------------- | ---------------------------------------- |
| Overview (what waits, next seven days, comments, drafts)                  | none                                     |
| Planning: calendar and list, bulk actions, undo                           | calendar and queue apart, no bulk action |
| Post: all channels, own text per channel, threads, first comment, preview | shared text, some fields                 |
| Image editor                                                              | none                                     |
| Ideas: list, turn into a post                                             | capture only                             |
| Inbox with suggested replies                                              | reading and replying                     |
| Channels: connect, pause, cadence, content rules                          | none                                     |
| Media: upload, search, details, delete                                    | browse and pick                          |
| Performance                                                               | delivery counters                        |
| Automations, campaigns, tags                                              | tags on a post only                      |
| Notifications inbox and settings                                          | settings in part                         |
| Activity, people, project settings                                        | none                                     |
| Assistant with approvals                                                  | present                                  |

### Only on the phone

1. **Publish by hand in two gestures.** The notification opens the post; one tap copies the text,
   saves the media and opens the network; coming back asks whether it is published.
2. **Share to Postdot** from any app: a link, a text or pictures become a post or an idea.
3. **Approve or refuse from the notification.**
4. **An idea without a network**: written or dictated, sent when the server answers.
5. A home screen widget with the next departures.

### Order

1. Toolchain: Expo SDK 58, a release build in CI, a signed APK on the GitHub release.
2. Shell and data: the same information structure as Studio (Overview, Planning, Inbox, More), one
   cache that survives a restart, live updates.
3. Post and composer at Studio's level, then the image editor.
4. The four phone features above, then the widget.
5. The remaining pages of the table.

Each step is used on an emulator with real data before the next one, in light, dark and Arabic.

### What is left to Studio on 2026-12-26

Nothing. The browser of Assistant came last, once it was lighter and open to several people: the page
live, taking over, tabs, address, sign-out ([SPEC-022](SPEC-022-assistant-browser-panel.md), "The
app"). The full report, project archives, the error reporting settings and the precise path gestures
of the image editor are in the app too; their rules are shared with Studio or compared with it by
`phone-parity.test.ts`.

## The rest of the release

| Lot           | Done when                                                                                                                                                            |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| First contact | One command installs Postdot; the first page creates the account (#704); Studio makes and restores a backup                                                          |
| Color         | The owner chose one of two or three rendered directions, and Studio, the app and the site follow it                                                                  |
| Image editor  | Groups, dropper, effects and filters (done: #717, #719); designs and templates ([SPEC-027](SPEC-027-editor-designs.md)); brush, pencil and eraser (done); pen (done) |
| Capture       | Studio installs as an app and receives shared links, texts and pictures                                                                                              |
| Past posts    | Connected accounts bring their published posts when the network allows it                                                                                            |
| Undo          | A cancelled publication can be restored                                                                                                                              |
| Performance   | The most expensive reads are measured before and after                                                                                                               |
| Links page    | A public page for a bio, fed by the posts                                                                                                                            |
| WebMCP        | Studio offers its main actions to a browser's agent, behind Labs                                                                                                     |
| Site          | Product pages, comparisons with a table, pictures in the guides, one measured article                                                                                |

## Decisions already taken

- No UI SDK, Solid or Rust: discussed on 2026-12-23. UI SDK is a beta and its own benchmark shows
  that its gain comes from the agent bridge, not from the components.
- Compiled server: measured at a third of the memory and a faster start, with the same speed on
  database routes. The reports of `--explain` are not a work list by themselves.

## Needed from the owner

- A Firebase project for notifications in the background (ADR-115), and a safe place for the
  signing key of the APK. Everything else can proceed without them.
