# Native push handlers (reference, not yet compiled)

These two files are the asleep-state halves of mobile push (ADR-115):

- `PostdotNotificationService.swift`: iOS notification service extension.
  The relay's APNs payload carries ciphertext and an empty placeholder
  alert with `mutable-content`; the extension decrypts to the device key
  and substitutes the real title, body and deep link before display.
- `PostdotFirebaseMessagingService.kt`: Android `FirebaseMessagingService`.
  FCM data messages show nothing by themselves, so the service decrypts
  and posts the visible high-priority notification with the deep link.

Neither file is compiled yet. They join the build when the owner
provisions the Firebase project (Android: `google-services.json`) and the
Apple developer account (iOS: APNs key, extension target, shared keychain
group), then a development build is made with Expo prebuild. Until then
the app runs without push: `EXPO_PUBLIC_PUSH_ENABLED` stays unset, the
token provider in `src/lib/push.ts` returns no token, and registration is
a no-op. The JavaScript foreground path (`src/lib/push.ts` +
`push-crypto.ts`) is complete and tested; these handlers reuse the same
envelope format and must stay byte-compatible with the server encryptor.

Provisioning TODOs when the owner creates the accounts:

1. iOS: add the extension target with `PostdotNotificationService.swift`;
   store the device private key and public SPKI in the shared keychain
   access group at registration; request notification permission and
   register the APNs token with the server (`src/lib/push.ts` flow).
2. Android: add Firebase dependencies and `google-services.json`, declare
   the service in the manifest, store the device key in Android Keystore,
   and forward FCM token refresh to the same registration flow
   (`handlePushTokenRefresh` in `src/lib/push.ts`).
3. Replace `unconfiguredPushTokenProvider` in `src/lib/state.tsx` with the
   native token provider and set `EXPO_PUBLIC_PUSH_ENABLED=true`.
4. Run the idle-delivery test from ADR-115 on real devices: install, force
   stop / leave idle for days, send each personal event, and confirm a
   visible notification with a working deep link on both platforms.
