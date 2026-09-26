package my.lucidity.parakeet.core

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.SystemClock
import kotlinx.coroutines.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.util.concurrent.atomic.AtomicLong

/** Capture, inference and stream teardown stay native; JS receives complete text snapshots. */
class EouRecorder(
    private val context: Context,
    val models: EouModels,
    private val event: (String, Map<String, Any>) -> Unit,
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val control = Mutex()
    private val generation = AtomicLong()
    @Volatile private var engine: EouEngine? = null
    @Volatile private var recorder: AudioRecord? = null
    @Volatile private var capture: Deferred<String>? = null
    @Volatile private var stopping = false
    @Volatile private var closed = false
    val isReady: Boolean get() = engine != null
    val isRecording: Boolean get() = recorder?.recordingState == AudioRecord.RECORDSTATE_RECORDING

    suspend fun prepare() = withContext(Dispatchers.IO) {
        control.withLock {
            check(!closed) { "Speech module has been closed" }
            if (engine == null) {
                check(models.isInstalled()) { "Download Parakeet in Voice settings before using it." }
                engine = EouEngine(models.directory.absolutePath)
            }
        }
    }

    suspend fun start(sessionId: Int, pauseMs: Int) = withContext(Dispatchers.IO) {
        control.withLock {
            check(!closed) { "Speech module has been closed" }
            check(capture?.isActive != true) { "Dictation is already running" }
            check(context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                "Microphone permission is off. Enable it in Android settings."
            }
            val epoch = generation.incrementAndGet()
            val model = checkNotNull(engine) { "The speech model has not finished loading" }
            val minBuffer = AudioRecord.getMinBufferSize(16000, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
            check(minBuffer > 0) { "This device cannot record 16 kHz audio" }
            val input = AudioRecord.Builder()
                .setAudioSource(MediaRecorder.AudioSource.VOICE_RECOGNITION)
                .setAudioFormat(AudioFormat.Builder().setSampleRate(16000)
                    .setChannelMask(AudioFormat.CHANNEL_IN_MONO).setEncoding(AudioFormat.ENCODING_PCM_16BIT).build())
                .setBufferSizeInBytes(maxOf(minBuffer * 4, 64000))
                .build()
            try {
                check(input.state == AudioRecord.STATE_INITIALIZED) { "Could not open the microphone" }
                model.begin()
                check(generation.get() == epoch) { "Recording cancelled" }
                stopping = false
                input.startRecording()
                check(input.recordingState == AudioRecord.RECORDSTATE_RECORDING) { "Could not start the microphone" }
                recorder = input
                if (generation.get() != epoch) {
                    input.stop()
                    recorder = null
                    error("Recording cancelled")
                }
                capture = scope.async { capture(input, model, epoch, sessionId, pauseMs.coerceIn(500, 15_000)) }
            } catch (e: Throwable) {
                input.release()
                model.cancel()
                throw e
            }
        }
    }

    private suspend fun capture(input: AudioRecord, model: EouEngine, epoch: Long, sessionId: Int, pauseMs: Int): String {
        var final = ""
        var failure: String? = null
        try {
            val buffer = ShortArray(512)
            var previous = ""
            var changedAt = SystemClock.elapsedRealtime()
            val beganAt = changedAt
            while (currentCoroutineContext().isActive && generation.get() == epoch) {
                val count = input.read(buffer, 0, buffer.size, if (stopping) AudioRecord.READ_NON_BLOCKING else AudioRecord.READ_BLOCKING)
                if (generation.get() != epoch) break
                if (stopping && count <= 0) break
                check(count >= 0) { "Microphone recording failed ($count)" }
                if (count == 0) continue
                val text = model.push(FloatArray(count) { buffer[it] / 32768f })
                if (generation.get() != epoch) break
                val now = SystemClock.elapsedRealtime()
                if (text.isNotEmpty() && text != previous) {
                    previous = text
                    changedAt = now
                    event("onPartial", mapOf("sessionId" to sessionId, "text" to text))
                }
                if (previous.isNotEmpty() && now - changedAt >= pauseMs) break
                check(now - beganAt < 300_000) { "Dictation reached its time limit. Please start another recording." }
            }
            if (generation.get() == epoch && currentCoroutineContext().isActive) final = model.finish()
            else model.cancel()
        } catch (_: CancellationException) {
            model.cancel()
        } catch (e: Throwable) {
            model.cancel()
            if (generation.get() == epoch) failure = e.message ?: "Speech recognition failed"
        } finally {
            // Release the mic before emitting a terminal event, including automatic endpoints.
            runCatching { input.stop() }
            input.release()
            if (recorder === input) recorder = null
        }
        if (generation.get() == epoch) {
            val message = failure
            if (message != null) event("onError", mapOf("sessionId" to sessionId, "message" to message))
            else event("onFinal", mapOf("sessionId" to sessionId, "text" to final))
        }
        return final
    }

    suspend fun stop(): String = control.withLock {
        stopping = true
        // stop() unblocks a READ_BLOCKING call. The inference loop flushes its last window.
        runCatching { recorder?.stop() }
        capture?.await().orEmpty().also { capture = null }
    }

    /** Invalidates callbacks synchronously, including results currently inside JNI. */
    fun invalidate() {
        generation.incrementAndGet()
        stopping = true
        runCatching { recorder?.stop() }
    }

    suspend fun abort() {
        invalidate()
        control.withLock {
            capture?.join()
            capture = null
            engine?.cancel()
        }
    }

    suspend fun dispose() {
        invalidate()
        control.withLock {
            capture?.join()
            capture = null
            engine?.close()
            engine = null
        }
    }

    fun close() {
        closed = true
        models.cancelInstall()
        invalidate()
        scope.launch {
            try { dispose() } finally { scope.cancel() }
        }
    }
}
