package my.lucidity.speechprobe

import android.app.Activity
import android.os.Build
import android.os.Bundle
import android.os.Debug
import android.os.SystemClock
import android.util.Log
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import audio.soniqo.speech.*
import my.lucidity.parakeet.core.EouEngine
import my.lucidity.parakeet.core.EouModels
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.collect
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.security.MessageDigest
import kotlin.math.sqrt

/** Isolated SDK experiment. It never accesses Lucidity accounts or the microphone. */
class ProbeActivity : Activity() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private lateinit var statusText: TextView
    private lateinit var runButton: Button
    private val entries = JSONArray()
    private lateinit var report: JSONObject
    private var job: Job? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        statusText = TextView(this).apply { textSize = 15f; setPadding(28, 24, 28, 24) }
        runButton = Button(this).apply {
            text = "Run speech probe"
            setOnClickListener { runProbe() }
        }
        val layout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(16, 70, 16, 30)
            addView(runButton)
            addView(statusText)
        }
        setContentView(ScrollView(this).apply { addView(layout) })
        statusText.text = "Kokoro + Parakeet EOU\nSDK 0.0.22 · ARM64 CPU\n\n" +
            "Downloads model assets on first run. Uses synthetic recorded speech.\n" +
            "Emulator timings are not phone benchmarks."
        if (intent.getBooleanExtra("run", false)) runProbe()
    }

    private fun runProbe() {
        if (job?.isActive == true) return
        runButton.isEnabled = false
        while (entries.length() > 0) entries.remove(0)
        report = JSONObject().put("status", "running")
            .put("sdk", "audio.soniqo:speech:0.0.22")
            .put("sttModel", "PARAKEET_EOU")
            .put("ttsModel", "KOKORO_SHORT_TURN")
            .put("backend", "ONNX CPU")
            .put("device", Build.MODEL).put("fingerprint", Build.FINGERPRINT)
            .put("api", Build.VERSION.SDK_INT).put("abis", JSONArray(Build.SUPPORTED_ABIS.toList()))
            .put("emulator", Build.FINGERPRINT.contains("generic") || Build.MODEL.contains("sdk_gphone"))
            .put("timestamp", System.currentTimeMillis()).put("checks", entries)
        job = scope.launch(Dispatchers.Default) {
            try {
                save()
                status("Downloading / checking model assets…")
                var lastFile = ""
                val directOnly = intent.getBooleanExtra("direct", false)
                report.put("directOnly", directOnly)
                if (directOnly) report.remove("ttsModel")
                val directory = if (directOnly) {
                    val models = EouModels(applicationContext)
                    models.install { fraction -> status("Downloading Parakeet… ${(fraction * 100).toInt()}%") }
                    models.directory.absolutePath
                } else ModelManager.ensureModels(
                    applicationContext,
                    sttModel = SttModel.PARAKEET_EOU,
                    ttsModel = TtsModel.KOKORO_SHORT_TURN,
                    onProgress = { p ->
                        val percent = if (p.totalBytes > 0) p.totalBytesDownloaded * 100 / p.totalBytes else 0
                        val summary = "${p.file} · $percent% of download"
                        if (summary != lastFile) {
                            lastFile = summary
                            status("Downloading models…\n$summary")
                        }
                    },
                )
                val modelFiles = JSONArray()
                File(directory).walkTopDown().filter { it.isFile }.forEach { file ->
                    val digest = MessageDigest.getInstance("SHA-256")
                    file.inputStream().use { stream ->
                        val buffer = ByteArray(64 * 1024)
                        while (true) {
                            val size = stream.read(buffer)
                            if (size < 0) break
                            digest.update(buffer, 0, size)
                        }
                    }
                    modelFiles.put(JSONObject().put("file", file.relativeTo(File(directory)).path)
                        .put("bytes", file.length()).put("sha256", digest.digest().joinToString("") { "%02x".format(it) }))
                }
                report.put("modelFiles", modelFiles)
                save()
                status(if (directOnly) "Loading Parakeet EOU…" else "Loading Kokoro and Parakeet EOU…")
                val loadStarted = SystemClock.elapsedRealtime()
                if (!directOnly) SpeechPipeline(SpeechConfig(
                    modelDir = directory,
                    useNnapi = false,
                    sttModel = SttModel.PARAKEET_EOU,
                    ttsModel = TtsModel.KOKORO_SHORT_TURN,
                    pipelineMode = PipelineMode.TRANSCRIBE_ONLY,
                    enableEnhancer = false,
                    emitPartialTranscriptions = true,
                    endOfSpeechSilenceSec = 0.8f,
                )).use { pipeline ->
                    record("load", JSONObject().put("elapsedMs", SystemClock.elapsedRealtime() - loadStarted))
                    repeat(2) { index ->
                        status("Kokoro synthesis ${index + 1}/2…")
                        val started = SystemClock.elapsedRealtime()
                        val result = pipeline.synthesize("Hello. This is Lucidity on Android.", "en", "af_heart")
                        val duration = SystemClock.elapsedRealtime() - started
                        check(result.sampleRate == 24000) { "Unexpected TTS rate: ${result.sampleRate}" }
                        check(result.pcm16.size >= 4800 && result.pcm16.size % 2 == 0) { "Empty or short TTS output" }
                        val pcm = ByteBuffer.wrap(result.pcm16).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer()
                        var sum = 0.0
                        while (pcm.hasRemaining()) { val x = pcm.get() / 32768.0; sum += x * x }
                        val rms = sqrt(sum / (result.pcm16.size / 2))
                        check(rms > 0.001) { "Silent TTS output" }
                        File(filesDir, "kokoro-${index + 1}.wav").writeBytes(wav(result.pcm16, result.sampleRate))
                        record("kokoro-${index + 1}", JSONObject().put("elapsedMs", duration)
                            .put("audioSeconds", result.pcm16.size / 2.0 / result.sampleRate).put("rms", rms))
                    }
                    val fixture = assets.open("transcriber_en.wav").use { it.readBytes() }
                    report.put("fixtureSha256", MessageDigest.getInstance("SHA-256").digest(fixture)
                        .joinToString("") { "%02x".format(it) })
                    val samples = decodeWav(fixture)
                    repeat(2) { index ->
                        status("Parakeet streaming fixture ${index + 1}/2…")
                        transcribe(pipeline, samples, index + 1)
                    }
                }
                status("Checking STT-only adapter and first-word retention…")
                val directStarted = SystemClock.elapsedRealtime()
                EouEngine(directory).use { engine ->
                    record("eou-direct-load", JSONObject().put("elapsedMs", SystemClock.elapsedRealtime() - directStarted))
                    val samples = decodeWav(assets.open("transcriber_en.wav").use { it.readBytes() })
                    repeat(2) { index ->
                        engine.begin()
                        if (index == 1) {
                            engine.push(samples.copyOfRange(0, samples.size / 2))
                            engine.cancel()
                            engine.begin()
                        }
                        val started = SystemClock.elapsedRealtime()
                        val partials = mutableListOf<String>()
                        for (offset in samples.indices step 512) {
                            val text = engine.push(samples.copyOfRange(offset, minOf(offset + 512, samples.size)))
                            if (text.isNotBlank() && partials.lastOrNull() != text) partials.add(text)
                            delay(32)
                        }
                        val text = engine.finish()
                        record("eou-direct-${index + 1}", JSONObject().put("text", text)
                            .put("partials", JSONArray(partials)).put("elapsedMs", SystemClock.elapsedRealtime() - started))
                        check(text.lowercase() == "the meeting starts at nine tomorrow morning and the budget review comes first") {
                            "STT-only fixture mismatch: $text"
                        }
                    }
                    engine.begin()
                    repeat(64) { engine.push(FloatArray(512)) }
                    for (offset in samples.indices step 512) {
                        engine.push(samples.copyOfRange(offset, minOf(offset + 512, samples.size)))
                    }
                    val delayed = engine.finish()
                    record("eou-delayed-start", JSONObject().put("text", delayed))
                    check(delayed == "the meeting starts at nine tomorrow morning and the budget review comes first") { "Leading silence mismatch: $delayed" }
                    engine.begin()
                    repeat(2) { segment ->
                        for (offset in samples.indices step 512) {
                            engine.push(samples.copyOfRange(offset, minOf(offset + 512, samples.size)))
                        }
                        if (segment == 0) repeat(64) { engine.push(FloatArray(512)) }
                    }
                    val continued = engine.finish()
                    val sentence = "the meeting starts at nine tomorrow morning and the budget review comes first"
                    check(continued.lowercase() == "$sentence $sentence") { "EOU continuation mismatch: $continued" }
                    record("eou-continuation", JSONObject().put("text", continued))
                }
                report.put("status", "passed")
                save()
                status("PASS\n" + (if (directOnly) "" else "Kokoro: two non-silent WAV files\nParakeet: two fixture transcripts\n\n") +
                    "STT-only adapter: exact transcript, stop + reset passed\n\n" +
                    "Report and audio saved in app files.\nLive microphone and phone performance remain untested.")
            } catch (e: CancellationException) {
                report.put("status", "cancelled"); save(); throw e
            } catch (e: Throwable) {
                report.put("status", "failed").put("error", Log.getStackTraceString(e))
                save()
                Log.e(TAG, "Probe failed", e)
                status("FAIL: ${e.message}\nSee report.json and logcat.")
            } finally {
                withContext(NonCancellable + Dispatchers.Main) { runButton.isEnabled = true }
            }
        }
    }

    private suspend fun transcribe(pipeline: SpeechPipeline, samples: FloatArray, index: Int) = coroutineScope {
        val final = CompletableDeferred<SpeechEvent.TranscriptionCompleted>()
        val partials = mutableListOf<String>()
        var finalCount = 0
        var firstPartialMs: Long? = null
        val started = SystemClock.elapsedRealtime()
        val collectJob = launch(start = CoroutineStart.UNDISPATCHED) {
            pipeline.events.collect { event ->
                when (event) {
                    is SpeechEvent.PartialTranscription -> if (event.text.isNotBlank()) {
                        if (firstPartialMs == null) firstPartialMs = SystemClock.elapsedRealtime() - started
                        partials.add(event.text)
                    }
                    is SpeechEvent.TranscriptionCompleted -> { finalCount++; final.complete(event) }
                    is SpeechEvent.Error -> final.completeExceptionally(IllegalStateException(event.message))
                    else -> Unit
                }
            }
        }
        try {
            pipeline.start()
            val input = samples + FloatArray(32000)
            for (offset in input.indices step 512) {
                if (final.isCompleted) break
                pipeline.pushAudio(input.copyOfRange(offset, minOf(offset + 512, input.size)))
                delay(32)
            }
            val result = withTimeout(60_000) { final.await() }
            val elapsed = SystemClock.elapsedRealtime() - started
            delay(350)
            collectJob.cancelAndJoin()
            val words = result.text.lowercase().split(Regex("[^a-z]+"))
            val expected = listOf("meeting", "starts", "nine", "tomorrow", "morning", "budget", "review", "first")
            val matched = expected.count { it in words }
            record("parakeet-$index", JSONObject().put("text", result.text)
                .put("partialCount", partials.size).put("partials", JSONArray(partials))
                .put("firstPartialMs", firstPartialMs).put("elapsedMs", elapsed)
                .put("reportedSttMs", result.sttMs).put("finalCount", finalCount)
                .put("keywordMatches", matched).put("expectedKeywords", expected.size))
            check(finalCount == 1) { "Expected one final, received $finalCount" }
            check(partials.isNotEmpty()) { "No live partials received" }
            check(matched >= 6) { "Fixture transcript mismatched: ${result.text}" }
        } finally {
            pipeline.stop()
            collectJob.cancelAndJoin()
        }
    }

    private fun record(name: String, value: JSONObject) {
        val memory = Debug.MemoryInfo().also { Debug.getMemoryInfo(it) }
        value.put("name", name).put("pssKb", memory.totalPss)
        entries.put(value)
        Log.i(TAG, value.toString())
        save()
    }
    private fun save() { File(filesDir, "report.json").writeText(report.toString(2)) }
    private fun status(message: String) { Log.i(TAG, message); runOnUiThread { statusText.text = message } }

    private fun decodeWav(bytes: ByteArray): FloatArray {
        val b = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
        require(String(bytes, 0, 4) == "RIFF" && String(bytes, 8, 4) == "WAVE")
        var offset = 12
        var validFormat = false
        while (offset + 8 <= bytes.size) {
            val id = String(bytes, offset, 4)
            val size = b.getInt(offset + 4)
            val body = offset + 8
            require(size >= 0 && body.toLong() + size <= bytes.size)
            if (id == "fmt ") {
                require(size >= 16)
                validFormat = b.getShort(body).toInt() == 1 && b.getShort(body + 2).toInt() == 1 &&
                    b.getInt(body + 4) == 16000 && b.getShort(body + 14).toInt() == 16
            }
            if (id == "data") {
                require(validFormat && size % 2 == 0) { "Expected 16 kHz mono PCM16" }
                return FloatArray(size / 2) { b.getShort(body + it * 2) / 32768f }
            }
            offset = body + size + (size and 1)
        }
        error("Missing WAV data")
    }
    private fun wav(pcm: ByteArray, rate: Int): ByteArray = ByteBuffer.allocate(44 + pcm.size)
        .order(ByteOrder.LITTLE_ENDIAN).put("RIFF".toByteArray()).putInt(36 + pcm.size)
        .put("WAVEfmt ".toByteArray()).putInt(16).putShort(1).putShort(1).putInt(rate)
        .putInt(rate * 2).putShort(2).putShort(16).put("data".toByteArray()).putInt(pcm.size).put(pcm).array()

    override fun onDestroy() { scope.cancel(); super.onDestroy() }
    companion object { private const val TAG = "LuciditySpeechProbe" }
}
