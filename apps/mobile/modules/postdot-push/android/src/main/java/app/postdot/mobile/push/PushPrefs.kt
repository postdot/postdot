package app.postdot.mobile.push

import android.content.Context
import android.content.SharedPreferences
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey

/**
 * Encrypted storage shared by the Expo module and the FCM service
 * (ADR-115 review High 1). The master key lives in the Android Keystore;
 * the file is excluded from Auto Backup by the manifest rule the config
 * plugin adds (`allowBackup=false`), and keys are device-only by design.
 *
 * Keys: `private_scalar_b64url`, `public_spki_b64url`, `push_token`.
 */
object PushPrefs {
    private const val fileName = "postdot_push"

    fun prefs(context: Context): SharedPreferences {
        val masterKey = MasterKey.Builder(context)
            .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
            .build()
        return EncryptedSharedPreferences.create(
            context,
            fileName,
            masterKey,
            EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
            EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
        )
    }

    fun storeDeviceKeys(context: Context, privateScalarBase64Url: String, publicSpkiBase64Url: String) {
        prefs(context).edit()
            .putString("private_scalar_b64url", privateScalarBase64Url)
            .putString("public_spki_b64url", publicSpkiBase64Url)
            .apply()
    }

    fun privateScalar(context: Context): String? =
        prefs(context).getString("private_scalar_b64url", null)

    fun publicSpki(context: Context): String? =
        prefs(context).getString("public_spki_b64url", null)

    fun setPushToken(context: Context, token: String) {
        prefs(context).edit().putString("push_token", token).apply()
    }

    fun pushToken(context: Context): String? =
        prefs(context).getString("push_token", null)

    fun erase(context: Context) {
        prefs(context).edit().clear().apply()
    }
}
