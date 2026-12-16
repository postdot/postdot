package app.postdot.mobile.push

import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

/**
 * Android FCM data-message handler (ADR-115 review High 1).
 *
 * The relay sends high-priority data messages carrying only ciphertext,
 * because a data message shows nothing by itself and Android defers
 * low-priority sends while the app dozes. This service runs without JS
 * and delegates decryption and display to [PushNotificationHandler];
 * title and body arrive already localized in the account language from
 * the server.
 */
class PostdotFirebaseMessagingService : FirebaseMessagingService() {

    override fun onMessageReceived(message: RemoteMessage) {
        val envelope = message.data["ciphertext"] ?: return
        PushNotificationHandler.handle(this, envelope)
    }

    /** Token rotation: store it for the next JS foreground sync to register. */
    override fun onNewToken(token: String) {
        PushPrefs.setPushToken(this, token)
    }
}
