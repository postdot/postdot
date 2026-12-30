package app.postdot.mobile.push

import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.net.Uri
import androidx.core.app.NotificationCompat
import androidx.core.app.Person
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.graphics.PathParser
import androidx.core.graphics.drawable.IconCompat
import java.io.File
import org.json.JSONObject

/**
 * What a bot says, as a message from somebody: its name, its face, and its messages gathered in one
 * notification. It leaves when the conversation is opened.
 */
object BotNotifications {
    class Message(val bot: String, val name: String, val text: String, val face: String?)

    /** The bot whose conversation is on the screen now. */
    @Volatile
    var reading: String? = null

    private const val PREFERENCES = "postdot_bots"
    private const val LOOKS = "looks"
    private const val PICTURES = "bot-pictures"
    private const val PICTURE_FACE = "picture:"

    /** Every bot shares this number: the tag tells them apart. */
    private const val NUMBER = 1
    private const val SIZE = 216
    private val address = Regex("^/dashboard/bots/([A-Za-z0-9_-]{1,128})/?$")

    private fun tag(bot: String) = "bot:$bot"

    fun botOf(url: String): String? =
        runCatching { Uri.parse(url).path }.getOrNull()?.let { address.find(it) }?.groupValues?.get(1)

    /** How the faces are drawn, as the app knows them. */
    fun keepLooks(context: Context, looks: String) {
        context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)
            .edit().putString(LOOKS, looks).apply()
    }

    fun show(
        context: Context,
        manager: NotificationManager,
        channelId: String,
        message: Message,
        open: Intent,
        pending: PendingIntent,
    ) {
        val tag = tag(message.bot)
        val icon = IconCompat.createWithAdaptiveBitmap(draw(context, message))
        val person = Person.Builder().setKey(message.bot).setName(message.name).setIcon(icon).build()
        // Android shows a face in large only to a conversation it can lead back to.
        ShortcutManagerCompat.pushDynamicShortcut(
            context,
            ShortcutInfoCompat.Builder(context, tag)
                .setShortLabel(message.name)
                .setIcon(icon)
                .setPerson(person)
                .setLongLived(true)
                .setIntent(Intent(open).setData(open.data?.buildUpon()?.clearQuery()?.build()))
                .build(),
        )
        val shown = manager.activeNotifications.find { it.tag == tag }?.notification
        val style = shown?.let(NotificationCompat.MessagingStyle::extractMessagingStyleFromNotification)
            ?: NotificationCompat.MessagingStyle(Person.Builder().setName("Postdot").build())
        style.addMessage(message.text, System.currentTimeMillis(), person)
        val notification = NotificationCompat.Builder(context, channelId)
            .setSmallIcon(R.drawable.ic_stat_postdot)
            .setColor(PushNotificationHandler.POSTDOT_ACCENT)
            .setStyle(style)
            .setShortcutId(tag)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(pending)
            .build()
        manager.notify(tag, NUMBER, notification)
    }

    /** What a bot said is read. */
    fun clear(context: Context, bot: String) {
        manager(context).cancel(tag(bot), NUMBER)
    }

    /** Nothing stays of the bots that are gone; of none, once signed out. */
    fun keepOnly(context: Context, bots: Collection<String>) {
        val kept = bots.map(::tag).toSet()
        val manager = manager(context)
        for (shown in manager.activeNotifications) {
            val tag = shown.tag ?: continue
            if (tag.startsWith("bot:") && tag !in kept) manager.cancel(tag, shown.id)
        }
        val gone = ShortcutManagerCompat.getDynamicShortcuts(context).map { it.id }
            .filter { it.startsWith("bot:") && it !in kept }
        if (gone.isNotEmpty()) ShortcutManagerCompat.removeLongLivedShortcuts(context, gone)
        for (file in File(context.filesDir, PICTURES).listFiles().orEmpty())
            if (tag(file.name.substringBefore('.')) !in kept) file.delete()
    }

    private fun manager(context: Context) =
        context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

    /** The face on a plain square, which Android cuts to its own shape. */
    private fun draw(context: Context, message: Message): Bitmap {
        val bitmap = Bitmap.createBitmap(SIZE, SIZE, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        canvas.drawColor(Color.WHITE)
        val face = message.face ?: ""
        val drawn = runCatching {
            if (face.startsWith(PICTURE_FACE)) picture(context, message.bot, canvas)
            else shape(context, face, canvas)
        }.getOrDefault(false)
        if (!drawn) initial(message.name, canvas)
        return bitmap
    }

    /** The app keeps the picture of a bot here when it shows it. */
    private fun picture(context: Context, bot: String, canvas: Canvas): Boolean {
        val file = File(context.filesDir, "$PICTURES/$bot.webp")
        val picture = BitmapFactory.decodeFile(file.path) ?: return false
        // Only the middle two thirds of an adaptive icon are sure to be seen.
        val edge = SIZE / 6f
        val whole = RectF(edge, edge, SIZE - edge, SIZE - edge)
        canvas.drawBitmap(picture, null, whole, Paint(Paint.FILTER_BITMAP_FLAG))
        return true
    }

    private fun shape(context: Context, face: String, canvas: Canvas): Boolean {
        val looks = context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)
            .getString(LOOKS, null) ?: return false
        val look = JSONObject(looks).optJSONObject(face) ?: return false
        val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        val across = SIZE * 0.44f
        canvas.translate((SIZE - across) / 2, (SIZE - across) / 2)
        canvas.scale(across / 64, across / 64)
        paint.color = Color.parseColor(look.getString("color"))
        canvas.drawPath(PathParser.createPathFromPathData(look.getString("shape")), paint)
        paint.color = Color.parseColor(look.getString("eye"))
        val eyes = look.getJSONArray("eyes")
        val top = eyes.getDouble(2).toFloat()
        for (index in 0..1) {
            val left = eyes.getDouble(index).toFloat()
            canvas.drawRoundRect(RectF(left, top, left + 5, top + 9), 2.5f, 2.5f, paint)
        }
        return true
    }

    private fun initial(name: String, canvas: Canvas) {
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.rgb(0x1c, 0x1c, 0x1c)
            textSize = SIZE * 0.3f
            textAlign = Paint.Align.CENTER
        }
        val letter = name.trim().take(1).uppercase()
        canvas.drawText(letter, SIZE / 2f, SIZE / 2f - (paint.ascent() + paint.descent()) / 2, paint)
    }
}
