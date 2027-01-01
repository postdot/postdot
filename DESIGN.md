# Design direction — Postdot

Status: accepted
Scope: product-wide visual direction for the authenticated app and future
public/documentation surfaces
Owner: project owner
Last accepted: 2026-11-27 (assistant workspace, SPEC-019); 2026-11-20 (editing and page scrolling); 2026-11-14 (experience principles); 2026-10-13 (visual foundations)

This contract records the direction accepted after the H-06, H-08, H-09, and
H-10 disposable calibration studies. It is a product direction, not a promise
that every surface uses the same composition. Unresolved product decisions and
future landing-page decisions remain explicit below.

## Experience principles (2026-11-14)

[ADR-103](.autonomos/decisions/ADR-103-studio-experience-principles.md) outranks
every composition, vocabulary and interaction rule below. It followed a rendered
audit (`.autonomos/reviews/2026-11-14-studio-experience-audit.md`) that the owner
accepted in full. Read it before changing any surface. In short:

- Speak the user's language: Post, Channel, Channel version, Content rules,
  Draft / Scheduled / Published / Failed / Needs attention. Never show target,
  payload, contract, profile, promotion, revision or schema, and never show or
  accept JSON anywhere: Studio is no-code, forms express the complexity.
- One page anatomy: left-aligned title with its action on the same row; no
  return control on a sidebar destination; title equals navigation label; one
  empty state, one dialog, one status component, one button scale; dialogs dim
  and never blur.
- Channel identity (mark, then name) wherever a publication appears; a post is
  shown once with its channels.
- One sidebar; settings reachable from visible entries; destructive actions in
  a danger zone on the object's settings page.
- Weight follows frequency; destructive is never the most prominent control.
- Forgiving actions: undo after one-click changes, silent restore, safe defaults.
- One time format per locale; linear time axes.
- Previews show the channel's identity and never invent people or engagement.

The visual foundations below (palette, type, geometry, surface roles) stand.
Where a later paragraph of this file disagrees with ADR-103, ADR-103 wins and
the paragraph is to be corrected, not followed.

## Current visual foundations (2026-10-13)

The owner-authorized calibration supersedes earlier palette and font guidance
below. It changes styling of existing surfaces, not page layouts or workflows.

- Host Grotesk is the shared body and heading family, self-hosted under OFL.
- Light page/field surfaces use #F4F4F4, raised/overlay surfaces #FFFFFF,
  foreground #1C1C1C, and field/panel edges #EDEDED.
- Dark page/field surfaces use #171717, raised/overlay surfaces #202020,
  foreground #F4F4F4, and field/panel edges #2E2E2E.
- Buttons, fields and ordinary panels use 3 px corners. Preserve intentional
  circles, pills and existing compact component sizes.
- Primary action buttons are neutral: #1C1C1C with white text in light mode,
  #F4F4F4 with #1C1C1C text in dark mode. Blue remains the link/selection
  color (#2457D6 light, #94B5FF dark), separate from action fills.
- Colour marks the way (chosen by the owner on 2026-12-23). The neutral
  theme does not change. Each main destination has one stable colour for its icon:
  Overview slate, Planning blue, Ideas amber, Inbox rose, Performance teal,
  Channels violet, Media cyan, Automations green. Planning's blue follows a post
  into the calendar and the next seven days; published turns green and what waits
  for a person is said in ink, with one apple green badge. Labels, action fills, page foundations and selected surfaces
  stay neutral. A colour that repeats must keep its meaning.
- Postdot has one theme, light and dark. No palettes, radius or font choices to set:
  one identity people recognise is worth more than settings (owner, 2026-12-23).
- Solar icons are linear. Bold marks where the person is, in the main navigation, or
  another state worth seeing at a glance; never a whole toolbar. Bold Duotone is
  for a rare large illustration. If Solar lacks a glyph, ask the owner before filing
  an issue in its repository: they draw it.
- Icons stay bare: never a glyph wrapped in a circle or square
  (no `*Circle` or `*Square` imports), except where the shape is the meaning.
- Field focus stays against the edge: a one-pixel inset ring, a lighter version
  of the same blue in light mode and #647897 in dark mode. Invalid fields retain
  their destructive indication.
- Do not add motion without an explicitly discussed interaction. Existing motion
  is not redefined by this styling pass. No repository/product rename is implied.
- Distinguish adjacent hosts: shell/sidebar #EAEAEA light / #101010 dark,
  page #F4F4F4 / #171717, raised containers #FFFFFF / #202020. Equal role
  values are acceptable only where no boundary or state depends on them.
- Recessed/group backgrounds use #EDEDED / #252525; selected neutral controls
  use #E4E4E4 / #323232. Calendar cells have dedicated one-pixel inset edges
  (#DEDEDE / #303030), independent of field elevation or decorative shadows.
- Preserve existing page composition and density. Private calibration layouts
  do not authorize rebuilding the application or changing product behavior.

## Product truth

- Audience: people operating a self-hosted publication workflow who need to
  coordinate automated and manual destinations without losing the source of
  truth.
- Primary job: prepare, review, schedule, and publish one source post into
  accountable destination publications.
- Product objects and relationships: a `Workspace` owns `Channel` connections
  and attaches them to projects; a `Post` is the shared source; each
  `Publication` is a destination-specific version with its own state, schedule,
  draft, and execution history; media may be shared by the source and adapted
  for a destination.
- Content/data shape: content fans out from one source into several targets;
  target copy and capabilities can differ; the workflow includes queued,
  draft, published, due-manual, failed, and recovery states.
- Platform and input: browser SPA with pointer, keyboard, and narrow-screen
  use. The authenticated app is an operational workspace, not a centered
  marketing canvas.
- Known constraints: React/TanStack Router/Vite, Tailwind and `@postdot/ui`,
  Base UI, Host Grotesk, Solar Icons Linear, native-first motion policy,
  localized product copy (`en`, `fr`, `es`, `de`), and the existing `Post` /
  `Publication` and `Channel` boundaries.
- Assumptions to validate: the exact first-run workflow, right-context surface,
  public audience, landing-page proposition, and primary conversion action.

## Direction thesis

- Thesis: Postdot is a quiet dispatch desk where one source becomes several
  accountable publications, so the interface should make routing, state, and
  the next human decision visible without becoming a control-room stereotype.
- Emotional register: attentive, technical, calm, and deliberate; never
  sterile or theatrically futuristic.
- Domain anchor: a dispatch desk or routing board that tracks an instruction
  from its source to several destinations and records what still needs a human
  hand.
- Amplify: the source-to-publications relationship and the distinction between
  automated delivery and human-required work.
- Deliberately prohibit: interchangeable dashboard shells, universal rounded
  cards, borders used only to fill space, colored page foundations, arbitrary
  metric tiles, and the repeated `uppercase + wide letter-spacing` treatment
  when it is not required by the content or product vocabulary.
- Signature: the source post remains a first-class visible object whose
  destination publications and divergent states can be followed across
  Calendar, Queue, and Compose.
- Deliberate risk: a restrained dark workspace with Cobalt signals may become
  too familiar or too quiet. Revisit the hierarchy when real data shows that
  state, urgency, or category recognition is being lost; do not add decoration
  as the first remedy.

## System contract

- Composition and hierarchy: the desktop app uses the available viewport
  width and height. A product navigation rail, project/channel context, and a
  dominant task surface may coexist; a right contextual surface appears only
  when the current task gives it a concrete job. Calendar favors overview,
  Queue favors prioritization, and Compose favors source editing plus target
  review. Operational sections default to one clear title with compact
  metadata or an action; an overline, icon, and explanatory paragraph are
  optional content, not a heading formula.
  The page title is left-aligned with its action at the right of the same
  row. Sidebar destinations have no return control; an object page (post,
  publication) has one above its title that names the parent (ADR-103 §2).
- Page widths (owner review, 2026-12-23): a rich work surface (Planning, Media,
  Performance) fills the window; every other page is one centered column of 80, 64
  or 48 rem (`PageColumn`), title and action included. Never align a bounded page to
  the left edge: on a wide screen it leaves a void on the right. Pages of one area,
  such as the tabs of Project settings, share one width.
- Menus and shapes (same review): an overflow menu is a three-dot icon button with
  an accessible name, never a text button. The Assistant uses the same radii,
  borders and surfaces as the rest of Studio, not those of a chat product. A neutral
  button keeps a fill that shows on the page and on a raised card.
- Configuration composition: personal, installation, workspace and project settings
  use the 48 rem column. Group related
  fields and actions without enclosing every section and row in another box.
- Current shell candidate: the authenticated navigation uses the accessible
  shadcn/Base UI Sidebar primitive for project context, workspace navigation,
  channels, account actions, and a mobile drawer. Its default width, collapse
  behavior, and final information density remain subject to rendered review.
  The sidebar and opaque sticky header share the canvas surface.
  The page fills the remaining width and scrolls with the browser window.
- Workspace routing: the authenticated shell is shared, with project-scoped
  routes for Overview, Compose, Planning, Channels, and Media. Planning holds the
  calendar and the list as two views of one page; Overview says what waits and
  what goes out next.
  `/dashboard` resolves to the first available project overview,
  while `/dashboard/projects/:projectId/...` is the URL-authoritative context
  for a selected project. The publication editor remains nested under its
  project and returns to that project's Queue. Queue remains the lifecycle and
  human-action prioritization surface; the calendar does not replace
  it or become a second scheduler.
  Queue reads as an agenda (UX-774, owner request 2026-12-02): rows are grouped
  by when they happen (Needs attention, Today, Tomorrow, This week, Later, No
  date yet, then Published and Cancelled); a list of published work reads back in
  time and an edit or creation sort stays one list. By post (the default) shows
  one row per post with the loaded, filtered channels; By channel one row per
  channel. A row is its time, title, an excerpt, a thumbnail, and its channels as
  marks with a state dot that open each channel version; it carries at most one
  visible action, the one that needs doing (Mark published, Retry, Check status),
  and everything else in its menu (channel actions in a submenu per channel).
  Checkboxes appear on hover and focus, and on every row once something is
  selected; "Select all" sits in the floating selection bar. Sections skip layout
  off screen so long lists stay fast. The view is URL-addressable and changing it
  preserves the current selection.
  The explicit Queue link to `/dashboard/projects/:projectId/posts/:postId`
  opens the post editor (SPEC-013) on its "All channels" tab; a publication link
  opens the same editor on that channel's tab. Both keep Queue as their navigation
  context. Source review is an explicit per-channel action, separate from
  publication or scheduling. Editing preserves historical targets and leaves
  channels with their own text unchanged.
- Calendar planning contract (provisional): show one Monday-first month at a
  time on desktop and tablet, with previous/next/today controls. Scheduled
  publications are grouped by their local date and link to the post
  editor on that channel's tab; unscheduled work remains explicit outside the
  date grid. On narrow screens, replace the compressed seven-column grid with
  an agenda grouped by day. Manual and automatic destinations share the same
  calendar, while delivery state and due-human work remain visible as state.
  An event opens a quick view (UX-774): the post title, its channels each with
  mark, time and a state chip (selecting one switches the preview), the selected
  channel drawn by its platform preview, one contextual action (Edit, Mark
  published, Retry, View) and the rest in the post menu, the day add control is the create entry point, and overflow
  opens a popover anchored to the day listing every publication. The grid
  itself never changes size: rows keep a stable height that fills the viewport
  (ADR-103 §2, §7). Events carry their channel mark and time; a post going to
  several channels at once is drawn once with its channel marks (ADR-103 §3).
  Month and agenda are distinct reading
  modes: month scans distribution, while agenda reads ordered work. The exact
  responsive transition remains provisional until it is reviewed with dense
  realistic data.
  Week and Day use a data-aware initial vertical position: when timed work is
  visible, the first frame opens near the earliest timed publication with a
  small context lead; when no timed work is present, the existing `00:00`
  baseline remains. This only chooses the initial position, never hides hours,
  and must not repeatedly override manual scrolling.
- Route job contract: Overview leads with what waits for a person, then the next
  seven days and the next departures; it never becomes a second Planning page.
  Compose creates and reviews one source fan-out; Queue prioritizes lifecycle
  and human-action work; Channels manages channel identity and connection
  readiness on one list surface, where each row states its platform or
  account, one status word (`StatusText`) and its single next action (connect,
  reconnect, or set up the platform for an administrator); Media manages
  reusable verified assets. These surfaces must not
  converge into interchangeable publication-empty dashboards.
- Composer interaction contract: `Publish to` controls only destination
  inclusion; a separate editor scope chooses shared or channel-specific copy.
  Selected destinations and muted available destinations remain visible as
  distinct adjacent groups, stacking on narrow screens. One activation moves a
  channel between groups; motion may clarify that transfer, but focus and the
  resulting selected state must remain clear without animation. Delivery and
  schedule controls start as a compact summary and expand when requested or
  when a connection problem needs attention.
  Adding a destination must not change that scope or delivery defaults. Removing
  the active destination returns to shared copy while preserving remaining
  selections and overrides. Recovery restores the exact editing scope. Quiet
  composition autosave remains distinct from creating a persistent draft, and
  final actions name the outcome and scheduled publication count. Successful draft
  and scheduled creation open the shared post page, with each created destination
  on its own channel tab (SPEC-013). Refused creation stays in Compose
  with the working content preserved.
  An interrupted composition is restored silently when the composer reopens,
  with a visible `Start over` action; a blocking question is reserved for a
  genuine conflict between two versions (ADR-103 §6). Recovery errors remain
  visible beside the editor.
- Publication detail candidate (UX-250): superseded by ADR-103 (Studio never shows
  storage terms such as target payload, provider contract or source revision) and
  SPEC-013 (see "Post text and channel versions" and "Editing an existing post" below).
- Progressive disclosure contract: hide complexity through ordering, grouping,
  contextual detail, and meaningful iconography rather than removing capability.
  Keep required state, accessibility names, recovery guidance, and destructive
  action consequences available. Repeated explanation is optional; the next
  meaningful action is not. When invocation already establishes the context,
  the contextual surface should lead with the invoked object instead of adding
  a label that merely says what the surface is. A dismissible contextual
  surface uses the primitive's close behavior and does not add a second close
  action without a distinct task reason. One fact should have one visual
  marker; a status component that owns its marker must not receive a second
  decorative dot.
- Sidebar menu buttons that render a trailing status badge reserve the badge's
  width before the channel label truncates. Collapsed icon mode overrides that
  reservation so the icon control remains centered in the rail.
- Component source versus visual system: shadcn/Base UI supplies accessible
  behavior and composable primitives; it is not Postdot's visual default. The
  shared UI package owns the final radius, surface, typography, control, and
  shadow tokens. Consuming pages should express product hierarchy rather than
  repeatedly undoing generic component styles with local overrides.
- Brand mark: the owner-supplied Postdot bird is the shared product mark. Its
  source belongs in `@postdot/ui` under `src/assets/brand`, while the reusable
  inline `PostdotLogo` component uses `currentColor` so the mark follows the
  surrounding theme and surface. Since 2026-12-02 the mark is flat and two-tone:
  a solid head and a tail at 42% opacity of the same color, so every placement
  needs one color only. Brand placements must not fall back to an
  invented lettermark. In the app rail, the mark is standalone and uses the
  semantic brand color; a filled container is not part of the default chrome
  treatment.
- Geometry: surfaces establish boundaries before lines. Use restrained,
  low-radius geometry; do not turn every region into a rounded rectangle. A
  line is allowed when it expresses an axis, relation, control grouping,
  focus/selection, or state. A shadow is rare and should communicate a layer
  or focal object rather than decorate every card.
- Density: density follows the reader's task. Calendar can be spacious enough
  to scan a month; Queue can be denser for comparison; Compose gives the
  source and destination versions room to be edited and checked.
- Type roles: use Host Grotesk for body and headings with system fallbacks.
  Preserve existing operational text sizes; action labels use weight 500.
  Type supports calm operational reading. Do not use all-caps tracking as the
  default hierarchy device.
- Color roles: use the neutral light/dark foundations specified above. Blue
  identifies links and selections, while main action fills remain neutral.
  Preserve existing semantic state colors pending a separate visual decision.
- Surface/material: use value, spacing, and occasional depth to establish
  zones. Keep the main source object visually distinct because it carries the
  product's central relationship. Avoid gradients, glow, and shadow quotas
  unless a real content or interaction need earns them. Use explicit semantic
  roles for canvas, raised surfaces, inset surfaces, fields, and overlays; a
  restrained surface shadow or overlay shadow may distinguish levels without
  turning every region into a bordered card.
  Surface separation is evaluated against the actual adjacent host, including
  translucent layers. Near-black shades and black shadows alone must not be
  relied on to separate navigation from the work page. A restrained structural
  edge is permitted at that boundary, with the same geometry and placement
  in both themes; only its contrast follows the theme. It does not imply borders around every
  content region. Numerical token differences supplement visual review rather
  than establishing perceptual clarity by themselves.
- Transient feedback: use a toast for a short confirmation of an explicit action
  when the initiating context has closed or the result otherwise lacks feedback.
  Keep validation and recovery errors beside the relevant fields or task. Quiet
  autosave does not need a toast. Durable notifications record events worth finding
  later, not every UI action; combining both requires a purpose rather than an
  automatic copy. Toast text must not contain credentials.
- Popup sizing: menus and option panels use their content width, at least the
  trigger width, bounded by available screen space. Ordinary action labels should
  not wrap merely because the trigger is a small icon; exceptionally long content
  wraps at the available-space boundary.
- Controls: fields use the field surface and its inset shadow as their default
  boundary. A visible border is reserved for focus, invalid state, or a real
  control grouping. Repeated form controls in one row share the same control
  height and must not be vertically displaced by optional helper copy. A field is
  40 px, so the button beside it is `size="lg"`; every browser audit fails on a
  row that differs (`e2e/support/accessibility.ts`). A
  secondary action should use the same shared control geometry as its peers;
  media-library actions use a padded, rounded region rather than a border-only
  strip.
- Control geometry: express related dimensions and offsets in the same units,
  or derive offsets from the rendered sizes. Use rem for parts that scale
  together. Keep fixed pixels for hairlines and use measured pixels for
  pointer coordinates and layout calculations.
- Desktop density: prioritize the current authoring or review task and keep
  secondary management surfaces compact. Reduce explanatory repetition before
  reducing readable input space; mobile may stack the same information when
  the viewport requires it.
- Motion principles: follow ADR-024's native-first motion policy. Animate
  state or spatial change only when it improves orientation or feedback, and
  preserve the same meaning with reduced motion enabled.
- Loading shapes (audit S19): a read never announces itself with a line of
  "Loading…" text. The shape follows the job. A first paint of content whose
  layout is known is a skeleton that reproduces the rows, columns and panel it
  replaces, measured against the real thing so the page does not move when the
  data lands. A refresh of content already on screen keeps that content and adds
  at most a quiet indicator. A blocking action keeps its own label and reports
  that it is working, rather than renaming itself. A read that resolves within a
  frame or two shows nothing. All three pieces live in one place,
  `@postdot/ui/components/skeleton`: `Skeleton` is one block, `SkeletonText` a
  paragraph, and `SkeletonRegion` the container that marks the region busy and
  announces it once through a polite live region, so a placeholder row is never
  its own announcement. No placeholder animates when the person asked for
  reduced motion. A surface composes a shape from those pieces; it does not
  invent a fourth.
- Component rules: promote primitives only when a pattern recurs across
  surfaces. Cards, pills, badges, dividers, tables, and panels are semantic
  tools, not universal grammar. Product composition stays in the consuming
  surface; shared primitives belong in `@postdot/ui` only when their role is
  stable.
- Shared-foundation implementation checklist: a new or materially changed
  shared primitive must preserve a visible or programmatic name, keyboard
  focus and activation, dark/light semantic roles, and English/French copy
  boundaries. Its default geometry must tolerate long labels through a
  deliberate wrap, scroll, or truncation strategy; `min-w-0` and truncation
  are preferred to viewport overflow, while the complete value remains
  available to assistive technology or an intentional affordance. Product
  pages own the meaning and copy of a control; the shared primitive should
  not add explanatory prose by default.
- Progressive-disclosure implementation checklist: keep the first layer to
  the current task, its required state, and the next meaningful action. Put
  per-destination overrides, provider details, media metadata, and other
  secondary choices behind an explicit action or contextual surface. Do not
  hide validation, recovery, destructive consequences, or capability limits.
  A shorter screen is not a successful simplification if the operator loses
  the reason for a state or the path to recover it.

## App viewport and responsive contract

- Desktop: the authenticated app is full-bleed within the browser viewport;
  do not constrain the operational shell to a marketing-style `max-w-*`
  container. The work surface should benefit from additional width instead of
  leaving a large unused margin.
- Tablet: preserve the primary task surface and readable content measure;
  collapse or temporarily hide secondary navigation/context before squeezing
  four columns into an unusable strip. The exact drawer and breakpoint
  behavior remains an implementation decision.
- Mobile: one task at a time remains primary. Product navigation, channels,
  and contextual details may become explicit drawers or stacked regions, but
  they must remain discoverable and retain the source/publication relationship.
  Do not treat a shrunken desktop dashboard as the mobile design.
- Evidence required: render the actual dashboard at a wide desktop, an
  intermediate tablet width, and a narrow mobile width before accepting the
  production migration.

## Public and documentation surfaces

The future landing page and documentation site inherit the system roles, not
the dashboard shell. They must not reproduce the sidebar, calendar grid, or
operational card stack as a marketing template. The landing page should make a
proposition, audience, proof, and next action legible through a more narrative
composition while retaining Cobalt as a signal, neutral foundations, and the
source-to-destinations mental model as its product-specific anchor.

Transactional email is a compact public-surface adaptation of the same system:
the Postdot mark and Recursive Variable remain recognizable, while Ash and the
near-flat raised surface provide the quiet canvas and Cobalt is reserved for the
mark and primary action. It deliberately avoids a decorative dark banner,
oversized depth, and rounded notice cards. Email clients that do not support the
webfont or inline SVG must still receive a deliberate, readable fallback rather
than an unbranded default template.

The landing-page audience, proposition, proof assets, and conversion action
are open questions. A separate direction comparison is required before
building it; the current app contract must not silently decide those choices.

## Content and state contract

- Vocabulary and voice: direct operational language in the ADR-103 glossary:
  `Post`, `Publication`, `Channel`, `Channel version`, `Content rules`,
  `Draft`, `Scheduled`, `Published`, `Needs attention`. Not `Source`,
  `Destination`, `Queued` or invented marketing labels.
- Required content: show the source post, destination channel, publication
  state, schedule, and the next meaningful action wherever the surface's job
  requires them.
- A failed read is never an empty one (2026-12-23): "No share links" after a
  failed request hides a link that is still public. A list says it could not be
  read and offers the retry (`ListErrorNote`, `QueryErrorState`); a page says so
  inside the frame, with the menu still there. Nothing asks a failing server again
  without a pause.
- Empty/loading/error/partial-failure states: explain what is missing and how
  to recover. A missing project, channel, publisher, media asset, or target
  capability is a product state, not an empty decorative card.
- Long-content and high-density behavior: preserve source and target content
  distinctions; wrap or truncate with an intentional affordance; never hide a
  state or action only because copy is long.
- Settings that reveal or hide navigation, a panel, or a sidebar entry refresh
  the affected surface after a successful save.
- User feedback and destructive actions: show save, recovery, conflict,
  publish, and failure states with explicit status and reversible paths where
  the domain allows them.
- Surfaces (owner review, 2026-11-15): content that people read or act on
  (lists, panels, stat groups, settings blocks) sits on `surface-raised` with a
  1 px `border`, never on an inset fill close to the page colour. A row under
  the pointer uses `surface-hover`. Fields are white with an `input` border in
  the light theme.
- Tabs: underline page tabs (`TabsList variant="line"`) switch what a page
  shows (queue states, channel scope, Engagement/Publishing, members/groups);
  a segmented control only switches how the same content is displayed (by
  post/by channel, month/week). Counts in tabs are plain muted numbers.
- No orange and no brown (owner, 2026-12-25). What asks for a person is written in ink
  (`--state-attention`). Apple green (`--highlight`, with dark ink on it) is the one bright
  mark, used sparingly: the dot of something new, a counter, the small filled badge of a post
  that waits for a person. Never text, a button, a background or a chart, and at most one
  badge in a row. `scripts/theme-colors.test.ts` keeps the orange out.
- The logo says what the Assistant is doing: thinking, reading, searching, writing, waiting
  for you, done, failed, listening. An accessory gives the action, the face the mood, and the
  word always stands beside it. Shapes and timings live once in
  `packages/core/src/assistant-gestures.ts`, for every client; with reduced motion the logo
  keeps a still pose. No spinner there.
- Reading sizes
  are a half step above Tailwind (`text-sm` 14.5 px, `text-xs` 12.5 px);
  sidebar rows are 36 px with 18 px icons.
- A selection never reshapes a toolbar: selection actions float at the bottom
  of the viewport, as on the calendar.
- Settings pages (owner review, 2026-11-15, after Twenty CRM): build them only
  from `components/settings-layout.tsx`. A page is a stack of sections; a
  section is a short heading (extra detail behind its info tooltip), then a
  card of rows. A row is an icon, a title, a short description and its control on
  the right, or a chevron (internal) / arrow (external) when it opens
  something. Long forms open inside the card below their switch or in a
  dialog. Reference pages: personal General, installation Sign-in and security,
  Help and community.
- Minimum copy (WEB-288): say only what the control next to the words needs. A
  self-explanatory control gets no description; optional detail goes behind the
  section info tooltip or a disclosure. Warnings, irreversible consequences,
  current state and source, and anything the person must act on stay visible,
  short (`SettingsStatusLine`). The copy-length check enforces budgets by key role.
- Patterns to hunt (owner review, 2026-11-15). Each is a defect wherever it
  appears; fix it with the rule above rather than locally:
    1. Content on a fill indistinguishable from the page, or a hover nobody can see.
    2. Two tab styles on one page, or segmented controls used to switch content.
    3. A compact one-line empty state where the whole page or tab is empty.
    4. A wall of zeros, disclaimers or technical identity where nothing exists yet.
    5. A toolbar that changes shape when something is selected (a selection toggle keeps
       its label and shows only its pressed state; actions float in the selection bar).
    6. Badges, prefixes, icon boxes or "Active" labels that state nothing new.
    7. Rows of outline selects as the only filters, or controls shown with nothing to act on.
    8. Menus whose items mix icons and no icons; a lone icon button among text buttons
       (a date stepper joins its arrows and `Today` in one bordered control).
    9. Pages of one area with different widths or header positions.
    10. Places where people cannot tell where they are (shell, scope, settings).
- Empty states (audit S12, 2026-11-15): one `EmptyState` component, two
  contexts. A page whose content is missing uses the default layout: centred,
  no surface, an illustration when one fits, and an action only when the page
  header does not already offer it (SPEC-010 JRN-04). A section inside a page
  uses the compact row with an icon; it never carries an illustration. Callers
  pick the context; they do not restyle it.
- Time (audit S13): twelve-hour locales show and accept `1:41 PM`; twenty-four
  hour locales `13:41`; the current year is implied. Use the helpers in
  `apps/web/src/lib/date-time.ts`, never a local `Intl` formatter.
- Filters (owner review, 2026-11-15): a list offers one `Filter` menu and one
  `Sort` menu, quiet text buttons at the end of its toolbar
  (`components/filter-controls.tsx`). A facet with fewer than two choices is not
  offered; a menu with no facet is not shown. Conditions in force appear on
  their own line under the toolbar, each removable, with `Clear filters` when
  there are several. A period is not a filter: it keeps its own control. Rows
  of outline selects are not used to filter.
- Actions sit with what they act on (owner review, 2026-11-16; revised
  UX-774, 2026-12-02): on a channel of a post, the next action (Mark published,
  Retry, Reconnect, Edit) sits on one line above its content only when there is
  one; the rarer ones (Change channel, Reset to the post text, cancel, Not
  published after all, Delete on the platform) live in the channel menu; actions about the post's channels (update channel versions, add
  a channel) end the channel row as quiet text, as `New channel…` does in the
  composer; tags close the content column. No free-floating row of mixed
  outline buttons.
- Identity images (owner feedback, 2026-11-16): a staged image change always
  offers `Undo` until it is saved, the row says what saving will do, and the
  way back to the generated image is named for its result (`Use the default
  image`), offered only when there is an image to replace.
- Configuration saves once (audit H4, 2026-11-15): a settings dialog has one
  `Save`. A preview or impact step appears only when the change affects
  existing work (for content rules, a publication that would need review), and
  then as a confirmation of that consequence, never as a mandatory stage.
  Limits read as sentences with units (`At most _ posts per day`), numbers use
  the locale's grouping, and every invalid field shows its own message beside
  it, all at once. Switches apply at once; text fields use the save bar.

## Anti-default tests

- Subject-swap test: replacing Postdot with an unrelated SaaS dashboard should
  make the source-to-destinations composition feel wrong.
- Necessity test: every border, shadow, card, label treatment, metric, and
  effect must clarify content, hierarchy, state, continuity, or interaction.
- Distinction test: a generic project-management or analytics product should
  not naturally produce the same focal relationship or vocabulary.
- System-purity test: Calendar, Queue, Compose, the landing page, and future
  documentation should share role tokens and the source/publication mental
  model while changing composition to fit their jobs.
- Known exceptions: lines are allowed for real temporal axes, control groups,
  focus/selection, and semantic status markers; a contextual right surface is
  allowed only when its content gives it a concrete operator job.

## Evidence and change record

- Reference surfaces: owner-provided captures of Omarchy Plugin Marketplace
  and Tala Web; the useful evidence was the difference between a coherent
  domain-specific material system and a personal product rendered with common
  AI-era surface vocabulary.
- Calibration artifacts: H-06 identity-first study, H-08 role-based palette
  atlas, H-09 surface grammar study, H-10 multi-surface holdout, and H-11
  landing transfer holdout. The static HTML references are archived under
  `.autonomos/archive/root-documentation-2026-10-25/source/docs/design/examples`; the associated renders and observations are
  recorded in the Autonomos DESIGN-02 worklog.
- Rendered checks: disposable local browser studies at 1280 × 720, with dark
  primary and light companion checks; the first authenticated production
  candidate has desktop, collapsed-sidebar, mobile-drawer, and light-theme
  evidence in the DESIGN-35 worklog. The current shared-token revision still
  requires a fresh owner visual checkpoint before it is treated as accepted.
- Open visual questions: the right-context surface's product value, the future
  calendar composition, font-axis and weight fine-tuning, status treatment,
  landing-page audience/proposition/action, and whether the Cobalt accent needs
  a secondary brand companion.
- Owner review note: the first authenticated shell candidate is directionally
  valid but visually unfinished. A shared token/primitive correction is
  required before treating its spacing, type, header, sidebar, and surface
  treatment as a stable design-system expression.
- Owner review note: the latest dashboard review rejected the repeated
  marketing-style overline/icon/title/description stack as a default for an
  operational app. The channel creation form also exposed inconsistent
  surface corners, visible field borders, mismatched control heights, and
  alignment caused by uneven helper text. These are system rules, not isolated
  page exceptions.
- Owner review note: 2026-09-12 — the owner rejected redundant preview labels,
  duplicate dismissal affordances, and a second status marker. For the
  project calendar, day inspection must remain in the calendar flow: the
  selected cell grows with its week row and reveals all scheduled publications,
  while the add control remains the singular create entry point. _Superseded
  2026-11-14 by ADR-103: the growing cell moved the grid; overflow now opens a
  popover anchored to the day and the rows keep their height._ Mobile
  density and the final month/agenda transition remain open for the WEB-156
  checkpoint.
- Owner review note: 2026-12-23 — the owner approved an Overview that leads with
  what waits for a person, then the next seven days and the next departures, with
  comments and drafts beside them. Calendar and list are two views of one Planning
  page. This replaces the 2026-09-28 note, which kept Overview calendar-led.
- Accepted changes: 2026-09-01 — Cobalt accent, neutral surface-led
  foundation, purposeful lines, rare depth, and task-dependent density —
  accepted after H-10 owner review; 2026-09-02 — Graphite/Ash low-chroma
  surface palette accepted as the neutral refinement; 2026-09-02 — Recursive
  Variable as the owner-selected type family, Solar Icons Linear as the shared
  icon weight, and reserved sidebar badge space to prevent channel labels from
  overlapping their status; 2026-09-02 — the owner-supplied Postdot bird mark
  accepted as the product logo, with an inline current-color implementation for
  themed application surfaces and standalone app-rail treatment; 2026-09-11
  — the transactional email adaptation accepted as a compact brand surface
  with the shared mark, Recursive Variable progressive enhancement, a near-flat
  Ash/raised composition, restrained surface depth, Cobalt action, and
  client-safe fallbacks.

## Calibration

- Scenarios: disposable H-06 through H-11 records in the Autonomos DESIGN-02
  worklog; future production records belong in `.autonomos/worklogs/`.
- Baseline: the pre-direction Tailwind dashboard and the H-09 linework
  comparison, using the same Postdot fixture and wide viewport.
- Current candidate: this contract plus neutral surface-led roles with blue link/selection
  accents, Host Grotesk (Recursive Variable in transactional email templates), Solar Icons
  Linear, the Postdot bird mark, and task-dependent composition.
- Observable rubric: product category is clear; source/publication relation is
  visible; each surface has one primary task; shared identity survives layout
  changes; borders and depth have a reason; wide and narrow layouts remain
  usable.
- Known corrections: generic card/border grammar → surface-led primitive and
  visual review; colored foundations → neutral role tokens; abstract panel
  choice → task-specific contextual content; single-screen validation →
  multi-surface holdout.
- Holdout result: H-10 passed the owner checkpoint for cross-surface identity;
  H-11 showed that the identity can transfer to a non-dashboard composition.
  Production application evidence remains provisional and is refined through
  the DESIGN-35 owner checkpoint.
- Reference boundary: the archived HTML is calibration evidence, not a
  production route or component specification. Real landing proof, audience,
  proposition, and conversion decisions remain open.
- Next experiment: render the corrected authenticated shell against real
  publication data, then separately recompose the long workflow forms to
  reduce unnecessary scroll while preserving the source-to-destination
  relationship. Compare landing-page compositions only after the public
  proposition and audience are known.

## Action hints and authoring focus

Icon-only application actions use shared UI tooltips and explicit accessible
names, without native `title` tooltips. Tooltips supplement the action; they
are not the only way to identify it, especially on touch devices. Compose
actions form one toolbar above the content, with distinct attachment and
external-image glyphs. The writing area uses the caret without an enclosing
focus ring; retain visible keyboard focus on toolbar controls and shared field
styles for popup inputs. Emoji loading reserves the final panel dimensions.

## Global dashboard search

The header search uses a Command palette, opened by its explicit control or
Ctrl/Cmd+K. It is navigation only: pages/settings, projects, workspaces, channels, media and
source posts have consistent icon/title/context rows. Scope chips under the input (All,
Settings, Posts, Channels, Media, Projects) narrow by kind; they form one radio group, so
Tab reaches them and arrows move between them. Pages and settings sections come from a
static index (`apps/web/src/lib/settings-search.ts`) with localized titles and synonyms, so
"SMTP" or "dictation" find their section with no API call. The index lists only what the
viewer can open, using the roles Studio already holds. A section result opens its page at
the section's heading anchor; the page scrolls it below the header, focuses the heading and
gives the section a short halo. Assistant conversations stay out of this search. Content
search defaults to all currently accessible
projects; the current-project scope is an explicit alternative. Source posts
appear once regardless of destination count and open their shared-post page;
channels open their existing row in Channels. Ready, non-archived media are
matched by filename or accessibility text. Images have visual thumbnails, while
other result kinds retain appropriate icons. Media results open the existing
viewer; information is a secondary inspection surface. Closing consumes the
inspection parameter so a later selection reopens it. Search errors and retry stay inside
the palette. Search does not publish, modify content or replace Queue filters.

The search trigger pairs its button (icon, accessible name and shortcut metadata)
with adjacent decorative shortcut text and a shared tooltip so the accessible name
matches visible button text (ISSUE-230). The input has its own inset surface and a
short placeholder. A compact footer shows result navigation shortcuts.
The palette keeps its input anchored near the top of the viewport and reserves a
stable, viewport-bounded result area across loading, populated and empty states.
Use spacing rather than separator lines; keep the dark palette close to the
raised workspace surface. A direct All projects switch controls scope when a
current project exists and the scope includes content; on phones it sits in the footer,
which drops the keyboard hints. Empty results use the shared illustration vocabulary.

## Dialog scrolling (owner direction, 2026-10-16)

Keep the dialog header and action footer visible. Long content scrolls inside
a bounded body; the popup itself must not become the scrolling document. Apply
this to content-heavy dialogs at desktop and mobile widths. Keep explanatory
copy for consequences, constraints and recovery; routine controls must not turn
into tutorials. Secondary configuration belongs behind explicit disclosure.

## Publication title availability (owner direction, 2026-10-16)

A destination can have no title field, an optional title or a required title.
Derive this from its profile rather than provider-name heuristics. Optional does
not mean hidden; absent removes the destination field. Keep the title separate
from the body when the destination supports it. Configuration previews should
reuse the New publication writing surface, including its attachment-before-emoji
toolbar and borderless body. Sharing a field renderer alone does not establish
visual parity. Any deliberately disabled actions must remain recognizable and
explain their disabled state.

## State reconciliation

A tool that reconciles state appears only when there is something to reconcile.
It names what it acts on in the user's words, such as channel versions that still
use the post's previous content.

## Post text and channel versions (owner review, 2026-11-16; SPEC-013, 2026-11-18)

A post is created and edited in one composer. "All channels" holds the post text; each channel
tab shows that channel's version. Its chip is a tab: mark, name, state, a mark when it has its own
text and its schedule control; the selected chip also shows the time and the channel menu, so several
channels stay on one line. "Reset to the post text" sits in that menu (UX-774). Typing on "All channels" carries
every following channel along in the same save; a channel with its own text is left alone.
Channel-only fields sit in "Content options" under the editor; the channel's next action sits
above it, its outcome, comments and activity below. How changes are saved follows
"Editing an existing post" below (owner decision, 2026-11-20), which replaces the earlier
pending-changes and local-copy rule. A channel published by hand (once scheduled), published or
locked opens in a read view, drawn as the platform shows it, with an explicit Edit; a draft opens
in its editor. A channel published by hand is copied from that preview, one text block or image
at a time (UX-774). A locked channel shows its content once, as the channel shows
it. Content languages are picked by name; the BCP 47 tag stays out of sight.

## Page scrolling and sticky navigation (ISSUE-224, ISSUE-238)

Each page has one scrolling container. In Studio and settings, the browser window
scrolls the page beneath an opaque sticky header. The header shares the sidebar
canvas, and the page uses its own surface. Keep decoration below sticky navigation.

Bounded surfaces, such as a dialog body or the panes in the desktop Assistant
split view, can scroll independently. In the split view, the page pane is the
page's sole scrolling container. On phones, opening a page from Assistant uses
window scrolling. Keep important actions visible while the page scrolls.

## Editing an existing post (owner decision, 2026-11-20, ISSUE-221)

- A publication's time and delivery mode apply as soon as they are chosen, with an undo toast
  ("Scheduled for Sun 22 Nov, 10:00, Undo").
- A draft's text saves itself to the server while the person writes: a draft goes nowhere, so
  nothing needs applying.
- Text changes to a publication that is already scheduled change what will be sent: only these
  wait, in a bar fixed to the bottom of the screen that names them ("2 channels changed, not
  applied yet") with "Apply" and "Discard changes". Each changed channel tab carries a dot.
- The browser copy is only a safety net after a crash: Studio restores it without asking and
  says so with an undo toast. A conflict appears only when someone else changed the post, in one
  sentence with two actions ("Sam changed this post at 14:05, keep your changes or see
  theirs").
- The same rule holds for every form whose save action could leave the screen: the action
  stays visible while there are unsaved changes.

## Popovers and icon buttons (2026-11-20, ISSUE-222)

Popovers have inner padding by default. Use `padded={false}` when the content meets the edges.
Use `IconButton` with a localized action label for its accessible name and tooltip.
Use the linear Close glyph for dismiss, clear, and remove actions. Reserve the bold CloseCircle
glyph for error status.

## Separators in copy (owner rule, 2026-12-17)

Studio never joins two parts of a line with a decorative middle dot (U+00B7). The mark reads as
machine output, it means nothing to a reader, and it carries no weight of its own. Pick what the
line actually says:

- a colon when the first part names the second: "LinkedIn page: Field Notes";
- a comma when the two parts are facts of equal weight: "Edited 12 May, created 3 May";
- two elements with their own weight when the second part is secondary text: a line break into
  the value and a muted detail, or a flex row whose gap separates the parts.

Every locale follows the rule with its own punctuation (a full-width colon and ideographic comma
in Japanese and Chinese, " : " in French). `apps/web/src/lib/middle-dot-guard.test.ts` fails on
the mark in any catalog value or in Studio source; the one allowance is the avatar glyph an
identity shows when its name has no letters, which joins nothing.
