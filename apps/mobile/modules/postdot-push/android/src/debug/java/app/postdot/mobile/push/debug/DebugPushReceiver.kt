package app.postdot.mobile.push.debug

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import app.postdot.mobile.push.PushNotificationHandler
import app.postdot.mobile.push.PushPrefs

/**
 * Debug-builds-only proof hook (ADR-115 review round 2, N4). Lives in the
 * `debug` source set, so release builds never contain it.
 *
 * Feed it from adb exactly as FCM would deliver: optionally seed the
 * device keys, then an envelope produced by the real server encryptor:
 *
 *   adb shell am broadcast -a app.postdot.mobile.push.DEBUG_ENVELOPE \
 *     --es private_scalar <scalar-b64url> --es public_spki <spki-b64url> \
 *     --es envelope "v1...."
 *
 * The receiver runs [PushNotificationHandler] directly, the same code
 * `PostdotFirebaseMessagingService` uses, so a notification on the
 * emulator proves the asleep path end to end short of FCM transport.
 */
class DebugPushReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val scalar = intent.getStringExtra("private_scalar")
        val spki = intent.getStringExtra("public_spki")
        if (scalar != null && spki != null) {
            PushPrefs.storeDeviceKeys(context, scalar, spki)
        }
        val envelope = intent.getStringExtra("envelope") ?: return
        PushNotificationHandler.handle(context, envelope)
    }
}
