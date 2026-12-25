package app.postdot.mobile.share

import android.app.Activity
import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Parcelable
import android.provider.OpenableColumns
import android.webkit.MimeTypeMap
import androidx.core.content.FileProvider
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.util.UUID
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** More files than this at once is not a post, and would only fill the phone. */
private const val MAX_FILES = 20

/** Among the requests of this app only: Android hands the answer back with it. */
private const val SAVE_REQUEST = 7341

/** A file waiting for the person to say where it goes. */
private class Saving(val source: Uri, val promise: Promise)

/**
 * Both ways of Android's share sheet: a post and its files leave for another
 * app, and what another app shares arrives here.
 */
class PostdotShareModule : Module() {
    /** The intent not read yet. Read once: a rotation would otherwise bring it back. */
    private var pending: Intent? = null

    private var saving: Saving? = null

    private val context: Context
        get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

    override fun definition() = ModuleDefinition {
        Name("PostdotShare")

        Events("onShared")

        OnActivityEntersForeground {
            val activity = appContext.currentActivity ?: return@OnActivityEntersForeground
            if (isShare(activity.intent)) {
                pending = activity.intent
                // The activity forgets it, so the same share is never read twice.
                activity.intent = Intent(Intent.ACTION_MAIN)
                sendEvent("onShared")
            }
        }

        OnNewIntent { intent ->
            if (isShare(intent)) {
                pending = intent
                appContext.currentActivity?.intent = Intent(Intent.ACTION_MAIN)
                sendEvent("onShared")
            }
        }

        AsyncFunction("send") { text: String?, files: List<String>, mimeType: String ->
            val activity = appContext.currentActivity ?: throw Exceptions.MissingActivity()
            val authority = "${context.packageName}.FileSystemFileProvider"
            val uris = files.map { file ->
                FileProvider.getUriForFile(context, authority, File(Uri.parse(file).path!!))
            }
            val several = uris.size > 1
            val intent = Intent(if (several) Intent.ACTION_SEND_MULTIPLE else Intent.ACTION_SEND)
            intent.type = if (uris.isEmpty()) "text/plain" else mimeType
            if (!text.isNullOrEmpty()) intent.putExtra(Intent.EXTRA_TEXT, text)
            if (several) {
                intent.putParcelableArrayListExtra(Intent.EXTRA_STREAM, ArrayList<Parcelable>(uris))
            } else if (uris.size == 1) {
                intent.putExtra(Intent.EXTRA_STREAM, uris[0])
            }
            if (uris.isNotEmpty()) {
                val clip = ClipData.newRawUri(null, uris[0])
                uris.drop(1).forEach { clip.addItem(ClipData.Item(it)) }
                intent.clipData = clip
                intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            activity.startActivity(Intent.createChooser(intent, null))
        }

        /** Android's own "Save as". False when it was closed without a place. */
        AsyncFunction("save") { file: String, name: String, mimeType: String, promise: Promise ->
            val activity = appContext.currentActivity ?: throw Exceptions.MissingActivity()
            // One at a time: the first question is still on the screen.
            if (saving != null) {
                promise.resolve(false)
                return@AsyncFunction
            }
            val intent = Intent(Intent.ACTION_CREATE_DOCUMENT)
                .addCategory(Intent.CATEGORY_OPENABLE)
                .setType(mimeType)
                .putExtra(Intent.EXTRA_TITLE, name)
            saving = Saving(Uri.parse(file), promise)
            try {
                activity.startActivityForResult(intent, SAVE_REQUEST)
            } catch (error: Exception) {
                saving = null
                promise.reject(CodedException("This phone has no place to save a file", error))
            }
        }

        OnActivityResult { _, (requestCode, resultCode, data) ->
            if (requestCode != SAVE_REQUEST) return@OnActivityResult
            val asked = saving ?: return@OnActivityResult
            saving = null
            val target = data?.data
            if (resultCode != Activity.RESULT_OK || target == null) {
                asked.promise.resolve(false)
                return@OnActivityResult
            }
            try {
                context.contentResolver.openOutputStream(target, "wt")!!.use { output ->
                    File(asked.source.path!!).inputStream().use { it.copyTo(output) }
                }
                asked.promise.resolve(true)
            } catch (error: Exception) {
                asked.promise.reject(CodedException("The file could not be written", error))
            }
        }

        /** The name a person knows a picked file by; its address often holds only a number. */
        Function("nameOf") { uri: String -> displayName(Uri.parse(uri)) }

        AsyncFunction("take") Coroutine { ->
            val intent = pending
            pending = null
            if (intent == null) null
            else withContext(Dispatchers.IO) { read(intent) }
        }
    }

    private fun isShare(intent: Intent?): Boolean =
        intent?.action == Intent.ACTION_SEND || intent?.action == Intent.ACTION_SEND_MULTIPLE

    private fun read(intent: Intent): Map<String, Any?> {
        val streams = streamsOf(intent)
        val files = streams.take(MAX_FILES).mapNotNull { uri ->
            // One unreadable file does not lose the others.
            runCatching { copy(uri, intent.type) }.getOrNull()
        }
        return mapOf(
            "text" to intent.getStringExtra(Intent.EXTRA_TEXT),
            "subject" to intent.getStringExtra(Intent.EXTRA_SUBJECT),
            "files" to files,
            "missed" to streams.size - files.size
        )
    }

    private fun streamsOf(intent: Intent): List<Uri> {
        if (intent.action == Intent.ACTION_SEND_MULTIPLE) {
            val several = if (Build.VERSION.SDK_INT >= 33) {
                intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java)
            } else {
                @Suppress("DEPRECATION")
                intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM)
            }
            return several?.filterNotNull() ?: emptyList()
        }
        val one = if (Build.VERSION.SDK_INT >= 33) {
            intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
        } else {
            @Suppress("DEPRECATION")
            intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM)
        }
        return listOfNotNull(one)
    }

    private fun displayName(uri: Uri): String? = runCatching {
        context.contentResolver
            .query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
            ?.use { cursor -> if (cursor.moveToFirst()) cursor.getString(0) else null }
    }.getOrNull()

    /**
     * The other app lends its file for a moment, so it is copied. Only `content:`
     * is read: a `file:` address could name a private file of this very app.
     */
    private fun copy(uri: Uri, fallbackType: String?): Map<String, Any?>? {
        if (uri.scheme != "content" || uri.authority?.startsWith(context.packageName) == true) return null
        val resolver = context.contentResolver
        val mimeType = resolver.getType(uri) ?: fallbackType ?: return null
        if (!mimeType.startsWith("image/") && !mimeType.startsWith("video/")) return null
        val name = displayName(uri)
        val extension = MimeTypeMap.getSingleton().getExtensionFromMimeType(mimeType) ?: "bin"
        val folder = File(context.cacheDir, "shared").apply { mkdirs() }
        // Named here: a name given by another app is shown and never used as a path.
        val target = File(folder, "${UUID.randomUUID()}.$extension")
        resolver.openInputStream(uri)?.use { input ->
            target.outputStream().use { output -> input.copyTo(output) }
        } ?: return null
        return mapOf(
            "uri" to Uri.fromFile(target).toString(),
            "fileName" to (name ?: target.name),
            "mimeType" to mimeType,
            "size" to target.length()
        )
    }
}
