package app.postdot.mobile.push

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

        AsyncFunction("eraseDeviceKeys") { promise: Promise ->
            promise.resolve {
                val context = appContext.reactContext ?: throw IllegalStateException("no context")
                PushPrefs.erase(context)
            }
        }
    }
}
