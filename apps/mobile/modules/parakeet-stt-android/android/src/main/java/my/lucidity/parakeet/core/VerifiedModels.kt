package my.lucidity.parakeet.core

import android.content.Context
import android.os.StatFs
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference
import kotlin.coroutines.coroutineContext

/** Explicit installation only. prepare/start never invoke this downloader. */
open class VerifiedModels(
    context: Context, key: String, revision: String,
    private val baseUrl: String, private val assets: List<Asset>,
) {
    private val totalBytes = assets.sumOf { it.bytes }
    private val root = File(context.filesDir, "voice-models/$key")
    val directory = File(root, revision)
    private val staging = File(root, "$revision.installing")
    private val mutation = Mutex()
    private val generation = AtomicInteger()
    private val connection = AtomicReference<HttpURLConnection?>()

    suspend fun isInstalled(): Boolean = withContext(Dispatchers.IO) {
        mutation.withLock { validDirectory(directory) }
    }

    suspend fun install(progress: (Double) -> Unit) = withContext(Dispatchers.IO) {
        val epoch = generation.get()
        mutation.withLock {
            if (validDirectory(directory)) { progress(1.0); return@withLock }
            check(staging.mkdirs() || staging.isDirectory) { "Could not create model folder" }
            val remaining = assets.filterNot { validFile(File(staging, it.name), it) }.sumOf { it.bytes }
            check(StatFs(root.absolutePath).availableBytes >= remaining + 32 * 1024 * 1024) {
                "Not enough storage. Free at least ${remaining / 1_000_000 + 32} MB, then retry."
            }
            var completed = 0L
            for (asset in assets) {
                coroutineContext.ensureActive()
                if (generation.get() != epoch) throw CancellationException("Download cancelled")
                val target = File(staging, asset.name)
                if (!validFile(target, asset)) {
                    val temp = File(staging, asset.name + ".partial")
                    val request = URL("$baseUrl/${asset.path}").openConnection() as HttpURLConnection
                    request.connectTimeout = 20_000
                    request.readTimeout = 20_000
                    request.instanceFollowRedirects = true
                    connection.set(request)
                    try {
                        check(request.responseCode == 200) { "Model download failed (HTTP ${request.responseCode})" }
                        var bytes = 0L
                        var lastPercent = -1
                        request.inputStream.use { input ->
                            temp.outputStream().use { output ->
                                val buffer = ByteArray(64 * 1024)
                                while (true) {
                                    coroutineContext.ensureActive()
                                    if (generation.get() != epoch) throw CancellationException("Download cancelled")
                                    val count = input.read(buffer)
                                    if (count < 0) break
                                    output.write(buffer, 0, count)
                                    bytes += count
                                    check(bytes <= asset.bytes) { "Model file has an unexpected size" }
                                    val percent = ((completed + bytes) * 100 / totalBytes).toInt()
                                    if (lastPercent != percent) {
                                        lastPercent = percent
                                        progress((completed + bytes).toDouble() / totalBytes)
                                    }
                                }
                            }
                        }
                        check(validFile(temp, asset)) { "Model verification failed. Please retry the download." }
                        check(temp.renameTo(target)) { "Could not save downloaded model" }
                    } finally {
                        connection.compareAndSet(request, null)
                        request.disconnect()
                        temp.delete()
                    }
                }
                completed += asset.bytes
                progress(completed.toDouble() / totalBytes)
            }
            coroutineContext.ensureActive()
            if (generation.get() != epoch) throw CancellationException("Download cancelled")
            check(validDirectory(staging)) { "Model installation is incomplete" }
            if (directory.exists()) check(directory.deleteRecursively()) { "Could not replace model files" }
            check(staging.renameTo(directory)) { "Could not finish model installation" }
        }
    }

    fun cancelInstall() {
        generation.incrementAndGet()
        connection.getAndSet(null)?.disconnect()
    }

    suspend fun remove() = withContext(Dispatchers.IO) {
        cancelInstall()
        mutation.withLock {
            check(!root.exists() || root.deleteRecursively()) { "Could not remove model files" }
        }
    }

    private fun validDirectory(dir: File): Boolean = assets.all { validFile(File(dir, it.name), it) }
    private fun validFile(file: File, asset: Asset): Boolean {
        if (!file.isFile || file.length() != asset.bytes) return false
        return try {
            val digest = MessageDigest.getInstance("SHA-256")
            file.inputStream().use { input ->
                val buffer = ByteArray(64 * 1024)
                while (true) {
                    val count = input.read(buffer)
                    if (count < 0) break
                    digest.update(buffer, 0, count)
                }
            }
            digest.digest().joinToString("") { "%02x".format(it) } == asset.sha256
        } catch (_: java.io.IOException) { false }
    }

    suspend fun files(): Map<String, String> = withContext(Dispatchers.IO) {
        mutation.withLock {
            check(validDirectory(directory)) { "Download the voice model in Settings before using it." }
            assets.associate { it.name to "file://${File(directory, it.name).absolutePath}" }
        }
    }

    data class Asset(val path: String, val bytes: Long, val sha256: String) {
        val name: String get() = path.substringAfterLast('/')
    }
}
