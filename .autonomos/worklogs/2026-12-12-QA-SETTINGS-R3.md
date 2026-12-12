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
pencil box spans about y509-537 while the tap used y503. The drawer
backdrop takes taps only during its 150 ms close animation. A new e2e test
now taps all four reported controls with raw mouse presses at phone width.

Settings-10 (shown-once secrets): server reads never return secrets
(`userApiKeySchema` and `invitationSchema` carry no token, and
`toUserApiKey` maps no token). The API key page already dropped its banner
on leave, reload, and back-forward-cache restore. The installation invite,
project invite, and webhook signing secret did not: a back-forward cache restore
revived them. All three now clear on `pagehide` and on persisted
`pageshow`, mirroring the API key page. The project invite block also
gains the shown-once line it was missing, so its copy matches its
behaviour. The QA driver F5
does not reload headless Chromium (verified by load counter), so round 3
looked like persistence; a real reload cleared state.

## Validation

- New phone raw-tap e2e test passes in dev and production-web modes. An
  earlier run failed when the tap raced the drawer close animation, which
  proves the test sees overlay interception.
- Invite pageshow assertions failed before the fix and pass after it
  (access-132, access-134). API key token text is now asserted absent
  after reload-before-Done (access-137).
- `bun run verify:changed` passes all 12 steps.

Review follow-up on PR #332 swept the same guard to the 2FA setup
key, regenerated backup codes, and the agent-connect minted token,
scoped invite notice clearing to the owned confirmation, and gave
the webhook and API key flows persisted pageshow proofs.

## Open items

None for these two findings. The tester's screenshot-coordinate taps
remain prone to aim error on 28 px targets; that is a testing method
issue, not app behaviour.
