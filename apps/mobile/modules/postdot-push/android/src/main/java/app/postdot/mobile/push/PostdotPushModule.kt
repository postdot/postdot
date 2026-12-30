package app.postdot.mobile.push

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.util.Base64
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.math.BigInteger
import java.security.KeyPairGenerator
import java.security.interfaces.ECPrivateKey
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import org.json.JSONObject

/**
 * PostdotPush native module (Android half of ADR-115 review High 1).
 * JS writes the device key here at registration; the FCM service reads it
 * back without JS while the app is asleep, and FCM token refresh lands in
 * the same encrypted preferences for the next JS foreground sync.
 */
class PostdotPushModule : Module() {
    companion object {
        private const val POST_NOTIFICATIONS_REQUEST_CODE = 7717
    }
    override fun definition() = ModuleDefinition {
        Name("PostdotPush")

        // JavaScript has no cryptography of its own on a phone.
        AsyncFunction("generateDeviceKeys") {
            val pair = KeyPairGenerator.getInstance("EC").apply {
                initialize(ECGenParameterSpec("secp256r1"))
            }.generateKeyPair()
            val point = (pair.public as ECPublicKey).w
            val jwk = JSONObject()
                .put("kty", "EC")
                .put("crv", "P-256")
                .put("d", coordinate((pair.private as ECPrivateKey).s))
                .put("x", coordinate(point.affineX))
                .put("y", coordinate(point.affineY))
            mapOf("publicKey" to base64Url(pair.public.encoded), "privateKeyJwk" to jwk.toString())
        }

        AsyncFunction("storeDeviceKeys") { input: Map<String, String> ->
            val scalar = input["privateScalarBase64Url"]
            val spki = input["publicSpkiBase64Url"]
            if (scalar != null && spki != null) PushPrefs.storeDeviceKeys(context, scalar, spki)
        }

        AsyncFunction("getPushToken") { promise: Promise ->
            val stored = PushPrefs.pushToken(context)
            if (stored != null || FirebaseApp.getApps(context).isEmpty()) {
                promise.resolve(stored)
            } else {
                // Firebase announces a token once. Signing out erases our copy, so ask again.
                FirebaseMessaging.getInstance().token.addOnCompleteListener { task ->
                    val token = if (task.isSuccessful) task.result else null
                    if (token != null) PushPrefs.setPushToken(context, token)
                    promise.resolve(token)
                }
            }
        }

        // Android 13+ needs the runtime POST_NOTIFICATIONS grant before a
        // posted notification is shown. Asked for exactly when push
        // registration runs (after sign-in), never at cold launch; the
        // system dialog is asynchronous, so this resolves immediately and
        // later pushes simply display once the user grants it.
        AsyncFunction("requestPushRegistration") {
            val activity = appContext.currentActivity
            // Android opens a window even for what is granted already, and closes it at once.
            if (
                Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && activity != null &&
                activity.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) !=
                PackageManager.PERMISSION_GRANTED
            ) {
                activity.requestPermissions(
                    arrayOf(Manifest.permission.POST_NOTIFICATIONS),
                    POST_NOTIFICATIONS_REQUEST_CODE
                )
            }
        }

        AsyncFunction("eraseDeviceKeys") {
            PushPrefs.erase(context)
            BotNotifications.keepOnly(context, emptyList())
        }

        // How the bots are drawn, and which ones there are: the service has no JavaScript.
        AsyncFunction("keepBots") { looks: String, bots: List<String> ->
            BotNotifications.keepLooks(context, looks)
            BotNotifications.keepOnly(context, bots)
        }

        /** The bot whose conversation is on the screen: what it says there rings nowhere. */
        Function("readBot") { bot: String? ->
            BotNotifications.reading = bot
            if (bot != null) BotNotifications.clear(context, bot)
        }

        OnActivityEntersBackground {
            BotNotifications.reading = null
        }
    }

    private fun base64Url(bytes: ByteArray): String =
        Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)

    /** 32 bytes, however many the number takes by itself. */
    private fun coordinate(value: BigInteger): String =
        base64Url(value.toByteArray().takeLast(32).toByteArray().let { ByteArray(32 - it.size) + it })

    private val context: Context
        get() = appContext.reactContext ?: throw IllegalStateException("no context")
}
