package my.lucidity.pairedlan

import android.content.pm.PackageManager
import android.net.Network
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.net.Socket
import java.security.cert.X509Certificate
import java.util.concurrent.Executors
import javax.net.ssl.X509KeyManager
import org.json.JSONObject

private const val SERVICE_TYPE = "_lucidity-reads._tcp"
private const val DENIED = "LAN_DENIED"
private const val FAILED = "LAN_FAILED"
private const val UNREACHABLE = "LAN_UNREACHABLE"

/** Set only by a future native enrollment owner after permission review and protected credential lookup. */
internal object PairedLanEnrollment {
  data class Credential(
    val hostname: String,
    val serviceName: String,
    val port: Int,
    val client: X509KeyManager,
    val clientCertificate: X509Certificate,
    val root: X509Certificate,
    val peer: X509Certificate,
  )

  // The owner returns the same object only while this authorization and its policy remain current.
  @Volatile var approved: ((String) -> Credential?)? = null
}

class PairedLanReadsModule : Module() {
  private val handler = Handler(Looper.getMainLooper())
  private val worker = Executors.newFixedThreadPool(2)
  private val jobs = mutableMapOf<String, Job>()
  private val candidates = mutableMapOf<String, Discovery>()
  private var destroyed = false

  private class Job(val id: String, val promise: Promise) {
    var cancel: () -> Unit = {}
    var timer: Runnable? = null
  }

  private data class Discovery(
    val credential: PairedLanEnrollment.Credential,
    val network: Network,
    val addresses: List<String>,
    val expiresAt: Long,
  )

  override fun definition() = ModuleDefinition {
    Name("PairedLanReads")
    AsyncFunction("resolve") { id: String, handle: String, hostname: String, promise: Promise ->
      handler.post { resolve(id, handle, hostname, promise) }
    }
    AsyncFunction("post") { id: String, handle: String, hostname: String, port: Int, address: String,
      body: String, budget: Int, promise: Promise ->
      handler.post { post(id, handle, hostname, port, address, body, budget, promise) }
    }
    AsyncFunction("cancel") { id: String ->
      handler.post { jobs[id]?.let { finish(it, error = FAILED) } }
    }
    OnDestroy {
      handler.post {
        destroyed = true
        jobs.values.toList().forEach { finish(it, error = FAILED) }
        candidates.clear()
        worker.shutdownNow()
      }
    }
  }

  private fun credential(handle: String, hostname: String): PairedLanEnrollment.Credential? {
    if (!PairedLanHttps.validHost(hostname) || !handle.matches(Regex("[A-Za-z0-9_-]{1,128}"))) return null
    val context = appContext.reactContext ?: return null
    // No service picker, permission request or multicast lock is initiated here.
    if (Build.VERSION.SDK_INT < 34 || (Build.VERSION.SDK_INT >= 37 &&
        context.checkSelfPermission("android.permission.ACCESS_LOCAL_NETWORK") != PackageManager.PERMISSION_GRANTED)) return null
    return PairedLanEnrollment.approved?.invoke(handle)?.takeIf { it.hostname == hostname && it.port in 1..65535 }
  }

  private fun start(id: String, promise: Promise): Job? {
    if (destroyed || jobs.size >= 8 || id in jobs) {
      promise.reject(FAILED, FAILED, null)
      return null
    }
    return Job(id, promise).also { jobs[id] = it }
  }

  private fun finish(job: Job, value: Any? = null, error: String? = null) {
    if (jobs[job.id] !== job) return
    jobs.remove(job.id)
    job.timer?.let { handler.removeCallbacks(it) }
    job.cancel()
    if (error == null) job.promise.resolve(value) else job.promise.reject(error, error, null)
  }

  private fun resolve(id: String, handle: String, hostname: String, promise: Promise) {
    val job = start(id, promise) ?: return
    val enrolled = credential(handle, hostname) ?: return finish(job, error = DENIED)
    val context = appContext.reactContext ?: return finish(job, error = DENIED)
    val nsd = context.getSystemService(NsdManager::class.java) ?: return finish(job, error = DENIED)
    var watching = false
    var browsing = false
    val info = object : NsdManager.ServiceInfoCallback {
      override fun onServiceInfoCallbackRegistrationFailed(errorCode: Int) =
        finish(job, error = FAILED)
      override fun onServiceInfoCallbackUnregistered() = Unit
      override fun onServiceLost() = Unit
      override fun onServiceUpdated(service: NsdServiceInfo) {
        if (jobs[id] !== job) return
        if (credential(handle, hostname) !== enrolled) return finish(job, error = DENIED)
        if (service.serviceName != enrolled.serviceName || service.port != enrolled.port) return
        val network = service.network ?: return
        val addresses = service.hostAddresses.mapNotNull { it.hostAddress }
          .filter { PairedLanHttps.localAddress(it) != null }.distinct().take(4)
        if (addresses.isEmpty()) return
        candidates.entries.removeAll { it.value.expiresAt <= SystemClock.elapsedRealtime() }
        if (candidates.size >= 8 && handle !in candidates) return finish(job, error = FAILED)
        candidates[handle] = Discovery(enrolled, network, addresses, SystemClock.elapsedRealtime() + 5000)
        finish(job, addresses)
      }
    }
    val discovery = object : NsdManager.DiscoveryListener {
      override fun onStartDiscoveryFailed(type: String, code: Int) = finish(job, error = FAILED)
      override fun onStopDiscoveryFailed(type: String, code: Int) = Unit
      override fun onDiscoveryStarted(type: String) = Unit
      override fun onDiscoveryStopped(type: String) = Unit
      override fun onServiceLost(service: NsdServiceInfo) = Unit
      override fun onServiceFound(service: NsdServiceInfo) {
        if (jobs[id] !== job || watching || service.serviceName != enrolled.serviceName) return
        if (credential(handle, hostname) !== enrolled) return finish(job, error = DENIED)
        try {
          nsd.registerServiceInfoCallback(service, context.mainExecutor, info)
          watching = true
        } catch (_: RuntimeException) {
          finish(job, error = FAILED)
        }
      }
    }
    job.cancel = {
      if (watching) runCatching { nsd.unregisterServiceInfoCallback(info) }
      if (browsing) runCatching { nsd.stopServiceDiscovery(discovery) }
    }
    job.timer = Runnable {
      finish(job, error = if (credential(handle, hostname) === enrolled) UNREACHABLE else DENIED)
    }.also { handler.postDelayed(it, 1500) }
    try {
      nsd.discoverServices(SERVICE_TYPE, NsdManager.PROTOCOL_DNS_SD, null as Network?, context.mainExecutor, discovery)
      browsing = true
    } catch (_: RuntimeException) {
      finish(job, error = DENIED)
    }
  }

  private fun post(id: String, handle: String, hostname: String, port: Int, address: String,
    body: String, budget: Int, promise: Promise) {
    val job = start(id, promise) ?: return
    val enrolled = credential(handle, hostname) ?: return finish(job, error = DENIED)
    val discovery = candidates[handle]?.takeIf {
      it.credential === enrolled && it.expiresAt > SystemClock.elapsedRealtime() && address in it.addresses
    }
    val numeric = PairedLanHttps.localAddress(address)
    if (discovery == null || numeric == null || port != enrolled.port || budget !in 1..800 ||
      body.length !in 1..PairedLanHttps.REQUEST_LIMIT) return finish(job, error = DENIED)
    val bytes = body.toByteArray(Charsets.UTF_8)
    if (bytes.size > PairedLanHttps.REQUEST_LIMIT || !isRead(body)) return finish(job, error = DENIED)
    val socket: Socket = try { discovery.network.socketFactory.createSocket() }
    catch (_: Exception) { return finish(job, error = FAILED) }
    job.cancel = { runCatching { socket.close() } }
    job.timer = Runnable { finish(job, error = FAILED) }.also { handler.postDelayed(it, 6500) }
    worker.execute {
      val current = { !socket.isClosed && credential(handle, hostname) === enrolled }
      try {
        val reply = PairedLanHttps.post(socket, numeric, hostname, port, budget, bytes,
          enrolled.client, enrolled.clientCertificate, enrolled.root, enrolled.peer, current)
        handler.post {
          if (credential(handle, hostname) !== enrolled) finish(job, error = DENIED)
          else finish(job, mapOf("status" to reply.status, "body" to reply.body))
        }
      } catch (error: Exception) {
        handler.post {
          val code = if (credential(handle, hostname) !== enrolled) DENIED else
            (error as? PairedLanHttps.Failure)?.code ?: FAILED
          finish(job, error = code)
        }
      }
    }
  }

  private fun isRead(body: String): Boolean = runCatching {
    val envelope = JSONObject(body)
    when (envelope.optString("kind")) {
      "paired-lan-probe" -> true
      "paired-lan-read" -> {
        val request = envelope.getJSONObject("request")
        request.optString("kind") == "getConfig" ||
          (request.optString("kind") == "workspaces" && request.optJSONObject("command")?.optString("action") == "history")
      }
      else -> false
    }
  }.getOrDefault(false)
}
