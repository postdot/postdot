# Native push handlers

The asleep-state halves of mobile push (ADR-115):

- `PostdotNotificationService.swift` (this directory): iOS notification
  service extension. The relay's APNs payload carries ciphertext and an
  empty placeholder alert with `mutable-content`; the extension reads the
  device key from the shared keychain access group, decrypts, and
  substitutes the real title, body and deep link before display.
- `modules/postdot-push/`: the local Expo module compiled into dev builds.
  On iOS it mirrors device keys into the shared keychain access group and
  captures APNs token changes into it. On Android it stores device keys in
  Keystore-backed encrypted preferences and ships
  `PostdotFirebaseMessagingService`, which reads those keys without JS,
  decrypts FCM data messages, posts the visible high-importance
  notification with the deep link, and stores rotated FCM tokens for the
  next JS registration sync. The module also requests the Android 13+
  `POST_NOTIFICATIONS` grant when registration runs. A debug-only
  broadcast receiver (`src/debug`, never in release builds) feeds an
  envelope produced by the server encryptor into the same handler, for
  emulator proof without FCM credentials.
- `plugins/withPostdotPush.js`: config plugin. It adds the shared keychain
  access group and APS environment entitlements, declares the FCM service
  in the Android manifest with Auto Backup disabled, and copies the
  extension source into the generated `ios/` tree.

## Turning it on

Push stays off until the owner provisions the Firebase project (Android:
`google-services.json`) and the Apple developer account (APNs key, bundle
id). Without those files the app runs exactly as before:
`EXPO_PUBLIC_PUSH_ENABLED` stays unset and every push entry point is a
no-op. To enable:

1. Android: set `POSTDOT_GOOGLE_SERVICES` to the path of your
   `google-services.json` before Expo prebuild. The release workflow takes
   it from the `ANDROID_GOOGLE_SERVICES` secret and turns push on. iOS: add
   the Apple files. The config plugin and local module apply by themselves.
2. iOS only: create the Notification Service Extension target in Xcode,
   add `ios/PostdotPushNSE/PostdotNotificationService.swift` (copied by
   the plugin) to it, and give the extension the same keychain access
   group entitlement (`app.postdot.mobile.shared`). This one target
   creation is manual because it needs the extension bundle id from the
   Apple account.
3. Set `EXPO_PUBLIC_PUSH_ENABLED=true` for the build. Registration then
   runs on sign-in and on every foreground (which is also how native
   token refresh reaches the server), and sign-out deletes the device on
   the server and erases the local keys.
4. Run the idle-delivery test from ADR-115 on real devices: install, leave
   idle for days, send each personal event, and confirm a visible
   notification with a working deep link on both platforms.

The JavaScript foreground path (`src/lib/push.ts` + `push-crypto.ts`) and
the native handlers share one envelope format; both test suites cover it.

Android proof status (2026-12-24): a release build on the emulator, signed
in with two steps, received a test alert with the app closed. It went from
a server through this relay, run locally with the real service account, and
through FCM. The device key is made natively: a phone has no WebCrypto. The
test on a real phone left idle for days is still to do.

iOS cannot be built in this environment (no macOS/Xcode): the module, its
key generation included, the extension and the entitlements are written and
unproven, and the extension target still needs its manual Xcode step.
