package app.postdot.mobile.push

import android.os.Build
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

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

        AsyncFunction("storeDeviceKeys") { input: Map<String, String>, promise: Promise ->
            promise.resolve {
                val context = appContext.reactContext ?: throw IllegalStateException("no context")
                val scalar = input["privateScalarBase64Url"]
                val spki = input["publicSpkiBase64Url"]
                if (scalar != null && spki != null) {
                    PushPrefs.storeDeviceKeys(context, scalar, spki)
                }
            }
        }

        AsyncFunction("getPushToken") { promise: Promise ->
            promise.resolve {
                val context = appContext.reactContext ?: throw IllegalStateException("no context")
                PushPrefs.pushToken(context)
            }
        }

        // Android 13+ needs the runtime POST_NOTIFICATIONS grant before a
        // posted notification is shown. Asked for exactly when push
        // registration runs (after sign-in), never at cold launch; the
        // system dialog is asynchronous, so this resolves immediately and
        // later pushes simply display once the user grants it.
        AsyncFunction("requestPushRegistration") { promise: Promise ->
            promise.resolve {
                val activity = appContext.currentActivity
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && activity != null) {
                    activity.requestPermissions(
                        arrayOf("android.permission.POST_NOTIFICATIONS"),
                        POST_NOTIFICATIONS_REQUEST_CODE
                    )
                }
            }
        }

        AsyncFunction("eraseDeviceKeys") { promise: Promise ->
            promise.resolve {
                val context = appContext.reactContext ?: throw IllegalStateException("no context")
                PushPrefs.erase(context)
            }
        }
    }
}
