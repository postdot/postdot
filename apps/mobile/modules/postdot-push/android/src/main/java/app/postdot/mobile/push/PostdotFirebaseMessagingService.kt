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
import java.math.BigInteger
import java.security.AlgorithmParameters
import java.security.KeyFactory
import java.security.PrivateKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECParameterSpec
import java.security.spec.ECPrivateKeySpec
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import org.json.JSONObject

/**
 * Android FCM data-message handler (ADR-115 review High 1).
 *
 * The relay sends high-priority data messages carrying only ciphertext,
 * because a data message shows nothing by itself and Android defers
 * low-priority sends while the app dozes. This service runs without JS:
 * the device key comes from [PushPrefs] (Keystore-backed encrypted
 * preferences written by the Expo module at registration), the envelope
 * is decrypted here, and a visible notification is posted on a
 * high-importance channel with the decrypted deep link. Title and body
 * arrive already localized in the account language from the server.
 *
 * Envelope: v1.<ephemeral SPKI b64url>.<iv b64url>.<ciphertext b64url>
 * with the AES-GCM tag appended (WebCrypto). Keep byte-compatible with
 * the server encryptor in `apps/api/src/modules/notifications/push-crypto.ts`.
 */
class PostdotFirebaseMessagingService : FirebaseMessagingService() {

    override fun onMessageReceived(message: RemoteMessage) {
        val envelope = message.data["ciphertext"] ?: return
        val plaintext = decrypt(envelope) ?: return
        showNotification(plaintext)
    }

    /** Token rotation: store it for the next JS foreground sync to register. */
    override fun onNewToken(token: String) {
        PushPrefs.setPushToken(this, token)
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
            val agreement = KeyAgreement.getInstance("ECDH")
            agreement.init(devicePrivateKey())
            agreement.doPhase(ephemeralPublic, true)
            val shared = agreement.generateSecret()
            val info = "PostdotPush1".toByteArray(Charsets.UTF_8) +
                ephemeralPublic.encoded +
                devicePublicSpki()
            val derived = hkdfSha256(shared, salt = ByteArray(32), info = info, length = 32)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(
                Cipher.DECRYPT_MODE,
                SecretKeySpec(derived, "AES"),
                GCMParameterSpec(128, base64Url(parts[2])),
            )
            val data = cipher.doFinal(base64Url(parts[3]))
            val json = JSONObject(String(data, Charsets.UTF_8))
            Plaintext(
                title = json.getString("title"),
                body = json.getString("body"),
                url = json.getString("url"),
            )
        } catch (error: Exception) {
            // Pushes that cannot be decrypted are dropped silently: showing
            // the raw ciphertext or an empty placeholder would be worse.
            null
        }
    }

    private fun devicePrivateKey(): PrivateKey {
        val scalar = PushPrefs.privateScalar(this)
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

    private fun devicePublicSpki(): ByteArray {
        val spki = PushPrefs.publicSpki(this)
            ?: throw IllegalStateException("no device key registered")
        return base64Url(spki)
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
