package app.postdot.mobile.push

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.util.Base64
import androidx.core.app.NotificationCompat
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import java.security.KeyFactory
import java.security.PrivateKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.PKCS8EncodedKeySpec
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import org.json.JSONObject

/**
 * Android FCM data-message handler reference implementation (ADR-115).
 *
 * Compiles into the provisioned dev build once the Firebase project files
 * land (see README in this directory). The relay sends high-priority data
 * messages with only `ciphertext`; this service decrypts to the device key
 * and posts the visible notification, because a data message alone shows
 * nothing and Android defers low-priority sends while the app dozes.
 *
 * Envelope: v1.<ephemeral SPKI b64url>.<iv b64url>.<ciphertext b64url>
 * (AES-GCM tag appended by WebCrypto). Keep byte-compatible with the
 * server encryptor in `apps/api/src/modules/notifications/push-crypto.ts`.
 * Token refresh is forwarded to `com.google.firebase.messaging` token
 * callbacks in the real build, which re-register via the same JS flow.
 */
class PostdotFirebaseMessagingService : FirebaseMessagingService() {

    override fun onMessageReceived(message: RemoteMessage) {
        val envelope = message.data["ciphertext"] ?: return
        val plaintext = decrypt(envelope) ?: return
        showNotification(plaintext)
    }

    private data class Plaintext(
        val title: String,
        val body: String,
        val url: String,
    )

    private fun decrypt(envelope: String): Plaintext? {
        return try {
            val parts = envelope.split(".")
            require(parts.size == 4 && parts[0] == "v1")
            val ephemeralPublic = KeyFactory.getInstance("EC").generatePublic(
                java.security.spec.X509EncodedKeySpec(base64Url(parts[1]))
            )
            val privateKey = devicePrivateKey()
            val agreement = KeyAgreement.getInstance("ECDH")
            agreement.init(privateKey)
            agreement.doPhase(ephemeralPublic, true)
            val shared = agreement.generateSecret()
            val ephemeralSpki = ephemeralPublic.encoded
            val receiverSpki = devicePublicSpki()
            val info = "PostdotPush1".toByteArray(Charsets.UTF_8) + ephemeralSpki + receiverSpki
            val derived = hkdfSha256(shared, salt = ByteArray(32), info = info, length = 32)
            val combined = base64Url(parts[3])
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(
                Cipher.DECRYPT_MODE,
                SecretKeySpec(derived, "AES"),
                GCMParameterSpec(128, base64Url(parts[2])),
            )
            val data = cipher.doFinal(combined)
            val json = JSONObject(String(data, Charsets.UTF_8))
            Plaintext(
                title = json.getString("title"),
                body = json.getString("body"),
                url = json.getString("url"),
            )
        } catch (error: Exception) {
            // Pushes that cannot be decrypted are dropped silently: showing the raw
            // ciphertext or an empty placeholder would be worse.
            null
        }
    }

    private fun showNotification(plaintext: Plaintext) {
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val channelId = "postdot-alerts"
        manager.createNotificationChannel(
            NotificationChannel(channelId, "Postdot alerts", NotificationManager.IMPORTANCE_HIGH)
        )
        val intent = Intent(Intent.ACTION_VIEW, Uri.parse(plaintext.url)).apply {
            setPackage(packageName)
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK
        }
        val pending = PendingIntent.getActivity(
            this,
            plaintext.url.hashCode(),
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val notification = NotificationCompat.Builder(this, channelId)
            .setSmallIcon(applicationInfo.icon)
            .setContentTitle(plaintext.title)
            .setContentText(plaintext.body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(plaintext.body))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(pending)
            .build()
        manager.notify(plaintext.url.hashCode(), notification)
    }

    private fun devicePrivateKey(): PrivateKey {
        // TODO(provisioning): load the PKCS#8 device private key the app
        // stored in Android Keystore at registration time.
        val spec = ECParameterSpecHolder.spec()
        return KeyFactory.getInstance("EC").generatePrivate(spec)
    }

    private fun devicePublicSpki(): ByteArray {
        // TODO(provisioning): return the registered device public key SPKI.
        return ByteArray(0)
    }

    private object ECParameterSpecHolder {
        fun spec(): PKCS8EncodedKeySpec = PKCS8EncodedKeySpec(ByteArray(0))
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
        val mac = javax.crypto.Mac.getInstance("HmacSHA256")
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
