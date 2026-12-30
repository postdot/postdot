package app.postdot.mobile.push

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.util.Base64
import androidx.core.app.NotificationCompat
import java.math.BigInteger
import java.security.AlgorithmParameters
import java.security.KeyFactory
import java.security.PrivateKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECParameterSpec
import java.security.spec.ECPrivateKeySpec
import java.security.spec.X509EncodedKeySpec
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import org.json.JSONObject

/**
 * Shared decrypt-and-notify path (ADR-115) for every inbound push entry
 * point: the Firebase messaging service in production and the debug-only
 * broadcast receiver in development builds. Both feed one encrypted
 * envelope through here, so the emulator proof exercises the same code
 * FCM delivery uses.
 *
 * Envelope: `v1.<ephemeral SPKI b64url>.<iv b64url>.<ciphertext b64url>`
 * with the AES-GCM tag appended (WebCrypto). HKDF-SHA-256 with a 32-byte
 * zero salt and info `PostdotPush1 || ephemeral SPKI || receiver SPKI`
 * derives the 256-bit message key. Keep byte-compatible with the server
 * encryptor in `apps/api/src/modules/notifications/push-crypto.ts` and
 * the JS decryptor in `apps/mobile/src/lib/push-crypto.ts`.
 *
 * Plaintext whose decryption or JSON parsing fails is dropped silently:
 * a hostile or malformed message must never produce a notification the
 * user did not earn.
 */
object PushNotificationHandler {
    // App accent (light theme, `apps/mobile/src/lib/theme.ts`); tints the
    // notification's action area and expanded-header background.
    const val POSTDOT_ACCENT = 0xFF2457D6.toInt()

    private data class Plaintext(
        val title: String,
        val body: String,
        val url: String,
        val kind: String,
        val face: String?,
    )

    /** Returns true when a visible notification was posted. */
    fun handle(context: Context, envelope: String): Boolean {
        val plaintext = decrypt(context, envelope) ?: return false
        val bot = if (plaintext.kind == "dot_message") BotNotifications.botOf(plaintext.url) else null
        // The person is reading that conversation: the message is on the screen already.
        if (bot != null && bot == BotNotifications.reading) return false
        showNotification(context, plaintext, bot)
        return true
    }

    private fun decrypt(context: Context, envelope: String): Plaintext? {
        return try {
            val parts = envelope.split(".")
            require(parts.size == 4 && parts[0] == "v1")
            val ephemeralPublic = KeyFactory.getInstance("EC").generatePublic(
                X509EncodedKeySpec(base64Url(parts[1]))
            )
            val agreement = KeyAgreement.getInstance("ECDH")
            agreement.init(devicePrivateKey(context))
            agreement.doPhase(ephemeralPublic, true)
            val shared = agreement.generateSecret()
            val info = "PostdotPush1".toByteArray(Charsets.UTF_8) +
                ephemeralPublic.encoded +
                devicePublicSpki(context)
            val derived = hkdfSha256(shared, salt = ByteArray(32), info = info, length = 32)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(
                Cipher.DECRYPT_MODE,
                SecretKeySpec(derived, "AES"),
                GCMParameterSpec(128, base64Url(parts[2])),
            )
            val data = cipher.doFinal(base64Url(parts[3]))
            // The server pads the JSON with trailing spaces to fixed size
            // buckets; org.json ignores trailing whitespace after the value.
            val json = JSONObject(String(data, Charsets.UTF_8))
            Plaintext(
                title = json.getString("title"),
                body = json.getString("body"),
                url = json.getString("url"),
                kind = json.optString("kind"),
                face = json.optString("face").ifEmpty { null },
            )
        } catch (error: Exception) {
            null
        }
    }

    private fun devicePrivateKey(context: Context): PrivateKey {
        val scalar = PushPrefs.privateScalar(context)
            ?: throw IllegalStateException("no device key registered")
        val parameters = AlgorithmParameters.getInstance("EC")
        parameters.init(ECGenParameterSpec("secp256r1"))
        val ecSpec = parameters.getParameterSpec(ECParameterSpec::class.java)
        val spec = ECPrivateKeySpec(
            BigInteger(1, base64Url(scalar)),
            ecSpec,
        )
        return KeyFactory.getInstance("EC").generatePrivate(spec)
    }

    private fun devicePublicSpki(context: Context): ByteArray {
        val spki = PushPrefs.publicSpki(context)
            ?: throw IllegalStateException("no device key registered")
        return base64Url(spki)
    }

    private fun showNotification(context: Context, plaintext: Plaintext, bot: String?) {
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val channelId = "postdot-alerts"
        manager.createNotificationChannel(
            NotificationChannel(channelId, "Postdot alerts", NotificationManager.IMPORTANCE_HIGH)
        )
        // The decrypted URL is the web URL on the user's own instance host.
        // The app only declares a VIEW filter for its own scheme
        // (`postdot`, from app.json), so an https VIEW intent would resolve
        // to nothing and the tap would silently do nothing. Convert to the
        // app scheme, keeping path and query; the JS deep-link handler
        // (`parsePushDeepLink` in `state.tsx`) validates the path and
        // opens the publication, holding the target across sign-in when
        // the tap arrives without a session.
        val intent = Intent(Intent.ACTION_VIEW, appSchemeUri(plaintext.url)).apply {
            setPackage(context.packageName)
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK
        }
        val pending = PendingIntent.getActivity(
            context,
            plaintext.url.hashCode(),
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        if (bot != null) {
            val message = BotNotifications.Message(bot, plaintext.title, plaintext.body, plaintext.face)
            BotNotifications.show(context, manager, channelId, message, intent, pending)
            return
        }
        val notification = NotificationCompat.Builder(context, channelId)
            .setSmallIcon(R.drawable.ic_stat_postdot)
            .setColor(POSTDOT_ACCENT)
            .setContentTitle(plaintext.title)
            .setContentText(plaintext.body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(plaintext.body))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(pending)
            .build()
        manager.notify(plaintext.url.hashCode(), notification)
    }

    private fun appSchemeUri(url: String): Uri {
        val parsed = try {
            Uri.parse(url)
        } catch (error: Exception) {
            return Uri.EMPTY
        }
        val scheme = parsed.scheme?.lowercase()
        if (scheme != "http" && scheme != "https") return parsed
        val path = parsed.path ?: ""
        val builder = Uri.Builder().scheme("postdot").path(path)
        parsed.query?.let { query ->
            for (pair in query.split('&').filter { it.isNotEmpty() }) {
                val parts = pair.split('=', limit = 2)
                val key = Uri.decode(parts[0])
                val value = if (parts.size > 1) Uri.decode(parts[1]) else ""
                builder.appendQueryParameter(key, value)
            }
        }
        return builder.build()
    }

    private fun base64Url(text: String): ByteArray =
        Base64.decode(text, Base64.URL_SAFE or Base64.NO_WRAP)

    private fun hkdfSha256(
        ikm: ByteArray,
        salt: ByteArray,
        info: ByteArray,
        length: Int,
    ): ByteArray {
        // HKDF-Extract + Expand with HMAC-SHA256 (RFC 5869).
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(salt, "HmacSHA256"))
        val prk = mac.doFinal(ikm)
        val output = mutableListOf<Byte>()
        var block = ByteArray(0)
        var counter = 1
        while (output.size < length) {
            mac.init(SecretKeySpec(prk, "HmacSHA256"))
            mac.update(block)
            mac.update(info)
            block = mac.doFinal(byteArrayOf(counter.toByte()))
            output.addAll(block.toList())
            counter++
        }
        return output.take(length).toByteArray()
    }
}
