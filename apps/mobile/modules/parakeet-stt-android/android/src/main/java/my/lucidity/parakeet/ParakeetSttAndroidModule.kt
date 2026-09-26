package my.lucidity.parakeet

import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.*
import my.lucidity.parakeet.core.KokoroModels
import my.lucidity.parakeet.core.EouModels
import my.lucidity.parakeet.core.EouRecorder

class ParakeetSttAndroidModule : Module() {
  private var kokoro: KokoroModels? = null
  private var recorder: EouRecorder? = null
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
  private fun instance(): EouRecorder = checkNotNull(recorder) { "Speech module is unavailable" }

  override fun definition() = ModuleDefinition {
    Name("ParakeetSttAndroid")
    Events("onPartial", "onFinal", "onError", "onDownloadProgress", "onKokoroDownloadProgress")
    OnCreate {
      val context = checkNotNull(appContext.reactContext).applicationContext
      kokoro = KokoroModels(context)
      recorder = EouRecorder(context, EouModels(context)) { name, value -> sendEvent(name, value) }
    }
    Property("isReady") { recorder?.isReady ?: false }
    Property("isRecording") { recorder?.isRecording ?: false }
    AsyncFunction("isInstalled") Coroutine { -> android.os.Build.VERSION.SDK_INT >= 26 && instance().models.isInstalled() }
    AsyncFunction("install") Coroutine { ->
      check(android.os.Build.VERSION.SDK_INT >= 26) { "Parakeet requires Android 8 or later. System recognition is available on this device." }
      instance().models.install { progress -> sendEvent("onDownloadProgress", mapOf("progress" to progress)) }
    }
    AsyncFunction("kokoroFiles") Coroutine { -> checkNotNull(kokoro).files() }
    AsyncFunction("installKokoro") Coroutine { ->
      checkNotNull(kokoro).install { progress -> sendEvent("onKokoroDownloadProgress", mapOf("progress" to progress)) }
    }
    Function("cancelKokoroInstall") { kokoro?.cancelInstall() }
    AsyncFunction("removeKokoro") Coroutine { -> checkNotNull(kokoro).remove() }
    Function("cancelInstall") { recorder?.models?.cancelInstall() }
    AsyncFunction("prepare") Coroutine { -> instance().prepare() }
    AsyncFunction("start") Coroutine { sessionId: Int, pauseMs: Int -> instance().start(sessionId, pauseMs) }
    AsyncFunction("stop") Coroutine { -> instance().stop() }
    AsyncFunction("abort") Coroutine { -> instance().abort() }
    AsyncFunction("dispose") Coroutine { -> instance().dispose() }
    AsyncFunction("remove") Coroutine { ->
      val current = instance()
      current.models.cancelInstall()
      current.dispose()
      current.models.remove()
    }
    OnActivityEntersBackground {
      recorder?.invalidate()
      scope.launch { recorder?.abort() }
    }
    OnDestroy {
      kokoro?.cancelInstall()
      recorder?.close()
      recorder = null
      scope.cancel()
    }
  }
}
