# QA-SETTINGS-R3: phone dead taps and shown-once secrets

## Outcome

Two round-3 settings majors investigated with raw-pointer diagnostics.

Settings-29 (dead taps at 390x844): no app defect found. Raw
`page.mouse.click` at true element centres opens every reported control in
development and production bundles, after fresh loads and drawer navigation.
`elementFromPoint` stacks show the button on top, with no fixed overlay, no
`inert`, and no `pointer-events: none` ancestor. Pixel measurement of the
tester screenshots shows the taps landed above the targets: the white
Create button spans y169-194 while the tap used y161, and the password
pencil box spans about y509-537 while the tap used y503. The one real
interception found is the mobile drawer backdrop during its 150 ms close
animation, which correctly takes a tap until it unmounts. A new e2e test
now taps all four reported controls with raw mouse presses at phone width.

Settings-10 (shown-once secrets): server reads never return secrets
(`userApiKeySchema` and `invitationSchema` carry no token, and
`toUserApiKey` maps no token). The API key page already dropped its banner
on leave, reload, and back-forward-cache restore. The installation invite,
project invite, and webhook signing secret did not: a back-forward cache restore
revived them. All three now clear on `pagehide` and on persisted
`pageshow`, mirroring the API key page. The project invite block also
gains the shown-once line it was missing, so its copy matches its
behaviour. Note: the QA driver F5 keypress does not reload headless
Chromium (verified with a load counter), which made the round-3 reload
observation look like persistence; a real reload always cleared state.

## Validation

- New phone raw-tap e2e test passes in dev and production-web modes. An
  earlier run failed when the tap raced the drawer close animation, which
  proves the test sees overlay interception.
- Invite pageshow assertions failed before the fix and pass after it
  (access-132, access-134). API key token text is now asserted absent
  after reload-before-Done (access-137).
- `bun run verify:changed` passes (web unit suite, types, lint, format,
  spelling, production build, affected browser scenarios).

## Open items

None for these two findings. The tester's screenshot-coordinate taps
remain prone to aim error on 28 px targets; that is a testing method
issue, not app behaviour.
