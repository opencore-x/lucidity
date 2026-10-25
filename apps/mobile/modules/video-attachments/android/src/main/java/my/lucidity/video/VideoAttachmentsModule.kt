package my.lucidity.video

import android.content.Intent
import android.graphics.Bitmap
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Handler
import android.os.Looper
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.UnstableApi
import androidx.media3.effect.FrameDropEffect
import androidx.media3.effect.Presentation
import androidx.media3.transformer.*
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.util.UUID
import kotlin.math.*

@UnstableApi
class VideoAttachmentsModule : Module() {
  private val handler = Handler(Looper.getMainLooper())
  private data class Job(val transformer: Transformer, val promise: Promise, val directory: File)
  private val jobs = mutableMapOf<String, Job>()
  override fun definition() = ModuleDefinition {
    Name("VideoAttachments")
    AsyncFunction("prepare") { uri: String, id: String, promise: Promise ->
      handler.post {
        var directory: File? = null
        try {
          UUID.fromString(id)
          val context = requireNotNull(appContext.reactContext)
          val source = Uri.parse(uri)
          require(source.scheme == "file" || source.scheme == "content") { "Choose a local video file." }
          require(!jobs.containsKey(id)) { "This video is already being prepared." }
          val metadata = MediaMetadataRetriever()
          val values = try {
            metadata.setDataSource(context, source)
            val duration = (metadata.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toDoubleOrNull() ?: 0.0) / 1000
            val width = metadata.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)?.toIntOrNull() ?: 0
            val height = metadata.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)?.toIntOrNull() ?: 0
            val rotation = metadata.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION)?.toIntOrNull() ?: 0
            Triple(duration, if (rotation % 180 == 0) width else height, if (rotation % 180 == 0) height else width)
          } finally { metadata.release() }
          val (duration, width, height) = values
          require(duration > 0 && duration <= 120 && width > 0 && height > 0) { "Choose a video of up to 2 minutes." }
          val scale = min(1.0, min(1920.0 / max(width, height), 1080.0 / min(width, height)))
          val w = max(2, floor(width * scale / 2).toInt() * 2)
          val h = max(2, floor(height * scale / 2).toInt() * 2)
          val dir = File(context.filesDir, "video-attachments/$id")
          require(!dir.exists()) { "This video was already prepared." }
          require(dir.mkdirs()) { "Could not create a video copy. Check available storage." }
          directory = dir
          val output = File(dir, "video.mp4")
          val edited = EditedMediaItem.Builder(MediaItem.fromUri(source)).setEffects(Effects(emptyList(), listOf(
            Presentation.createForWidthAndHeight(w, h, Presentation.LAYOUT_SCALE_TO_FIT),
            FrameDropEffect.createDefaultFrameDropEffect(30f)
          ))).build()
          val transformer = Transformer.Builder(context).setVideoMimeType(MimeTypes.VIDEO_H264).setAudioMimeType(MimeTypes.AUDIO_AAC)
            .addListener(object : Transformer.Listener {
              override fun onCompleted(composition: Composition, result: ExportResult) {
                jobs.remove(id)
                try {
                  require(output.length() in 1..(100L * 1024 * 1024)) { "The prepared video exceeds 100 MB. Choose a shorter clip." }
                  val reader = MediaMetadataRetriever()
                  val bitmap = try { reader.setDataSource(output.path); reader.getScaledFrameAtTime(0, MediaMetadataRetriever.OPTION_CLOSEST_SYNC, 480, 480) } finally { reader.release() }
                  requireNotNull(bitmap) { "Could not create a video preview." }
                  val thumbnail = File(dir, "thumbnail.jpg")
                  thumbnail.outputStream().use { bitmap.compress(Bitmap.CompressFormat.JPEG, 80, it) }
                  bitmap.recycle()
                  promise.resolve(mapOf("uri" to Uri.fromFile(output).toString(), "thumbnailUri" to Uri.fromFile(thumbnail).toString(), "duration" to duration, "size" to output.length()))
                } catch (error: Exception) { dir.deleteRecursively(); promise.reject("VIDEO_PREPARE", error.message, error) }
              }
              override fun onError(composition: Composition, result: ExportResult, exception: ExportException) {
                jobs.remove(id); dir.deleteRecursively(); promise.reject("VIDEO_PREPARE", "Could not prepare this video. Try a shorter clip.", exception)
              }
            }).build()
          jobs[id] = Job(transformer, promise, dir)
          transformer.start(edited, output.path)
        } catch (error: Exception) { jobs.remove(id); directory?.deleteRecursively(); promise.reject("VIDEO_PREPARE", error.message, error) }
      }
    }
    AsyncFunction("progress") { id: String, promise: Promise -> handler.post {
      val progress = ProgressHolder()
      jobs[id]?.transformer?.getProgress(progress)
      promise.resolve(progress.progress / 100.0)
    } }
    Function("cancel") { id: String -> handler.post { cancel(id) } }
    AsyncFunction("play") { uri: String ->
      val context = requireNotNull(appContext.reactContext)
      require(Uri.parse(uri).scheme == "file")
      context.startActivity(Intent(context, VideoPlayerActivity::class.java).putExtra("uri", uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }
    OnDestroy { handler.post { jobs.keys.toList().forEach { cancel(it) } } }
  }
  private fun cancel(id: String) {
    jobs.remove(id)?.let { it.transformer.cancel(); it.directory.deleteRecursively(); it.promise.reject("VIDEO_CANCELLED", "Video preparation was cancelled.", null) }
  }
}
