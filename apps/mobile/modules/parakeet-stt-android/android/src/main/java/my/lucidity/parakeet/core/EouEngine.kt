package my.lucidity.parakeet.core

/** Thin binding to the recognizer inside the pinned Speech Android SDK. */
internal object EouNative {
    init { System.loadLibrary("lucidity_eou") }
    external fun create(directory: String): Long
    external fun begin(handle: Long)
    external fun push(handle: Long, samples: FloatArray): String
    external fun finish(handle: Long): String
    external fun cancel(handle: Long)
    external fun destroy(handle: Long)
}

/** One stream at a time. Serializes JNI access, including disposal. Never downloads. */
class EouEngine(directory: String) : AutoCloseable {
    init { check(android.os.Build.VERSION.SDK_INT >= 26) { "Parakeet requires Android 8 or later" } }
    private var handle = EouNative.create(directory).also { check(it != 0L) }
    @Synchronized fun begin() = EouNative.begin(open())
    @Synchronized fun push(samples: FloatArray): String = EouNative.push(open(), samples).trim()
    @Synchronized fun finish(): String = EouNative.finish(open()).trim()
    @Synchronized fun cancel() { if (handle != 0L) EouNative.cancel(handle) }
    @Synchronized override fun close() {
        if (handle != 0L) { EouNative.destroy(handle); handle = 0L }
    }
    private fun open(): Long = handle.also { check(it != 0L) { "Parakeet has been released" } }
}
