# LIGHTER-BROWSER: the Assistant's browser, lighter and for six people

- Full Chromium without an X server, without the pages it keeps ready for a person at its
  own window. Sleeping tabs. A memory guard. Six live sessions instead of four.
- Why, figures and what was refused: SPEC-022, "Memory: what is kept and what sleeps".
- Proof: `scripts/browser-container-verify.ts` on the built image (popups, streaming,
  sign-in archive, crash recovery, sleeping tabs) and `scripts/browser-sidecar.test.ts`.
- Twelve public sign-in pages opened without an account in both engines. The headless shell
  was refused by X. The new launch was tried on X only, which serves it.
- Not measured: a signed-in account on a real network over days, arm64, memory after hours
  of use with six people.
- Next: the phone's view of this browser (lot 6b). Later idea from the watch: tell the
  Assistant only what changed after an action, to spend fewer tokens.
