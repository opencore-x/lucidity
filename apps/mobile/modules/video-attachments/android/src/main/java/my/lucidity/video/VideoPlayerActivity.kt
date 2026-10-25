package my.lucidity.video

import android.app.Activity
import android.os.Bundle
import android.net.Uri
import android.widget.VideoView
import android.widget.MediaController
import android.widget.LinearLayout
import android.widget.Button

class VideoPlayerActivity : Activity() {
  private var video: VideoView? = null
  override fun onCreate(state: Bundle?) {
    super.onCreate(state)
    val layout = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
    layout.addView(Button(this).apply { text = "Done"; setOnClickListener { finish() } })
    video = VideoView(this).also {
      layout.addView(it, LinearLayout.LayoutParams(-1, 0, 1f))
      val controls = MediaController(this)
      controls.setAnchorView(it)
      it.setMediaController(controls)
      it.setVideoURI(Uri.parse(intent.getStringExtra("uri")))
      it.setOnPreparedListener { _ -> it.start() }
      it.setOnErrorListener { _, _, _ -> android.app.AlertDialog.Builder(this).setMessage("This video is no longer available.").setPositiveButton("Close") { _, _ -> finish() }.show(); true }
    }
    setContentView(layout)
  }
  override fun onPause() { video?.pause(); super.onPause() }
  override fun onDestroy() { video?.stopPlayback(); super.onDestroy() }
}
