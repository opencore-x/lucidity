package my.lucidity.pairedlan

import android.Manifest
import android.content.pm.PackageManager
import android.net.ConnectivityManager
import android.net.LinkProperties
import android.net.Network
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.system.ErrnoException
import android.system.OsConstants
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.net.Socket
import java.net.SocketException
import java.util.UUID
import java.util.concurrent.Executors
import org.json.JSONObject

private const val SERVICE_TYPE = "_lucidity-reads._tcp"
private const val DENIED = "LAN_DENIED"
private const val PERMISSION_DENIED = "LAN_PERMISSION_DENIED"
private const val FAILED = "LAN_FAILED"
private const val UNREACHABLE = "LAN_UNREACHABLE"
private const val SELECTION_CHANGED = "LAN_SELECTION_CHANGED"
private const val MIN_LAN_SDK = Build.VERSION_CODES.UPSIDE_DOWN_CAKE
// NsdManager.FAILURE_PERMISSION_DENIED, added after the app's Android 36 compile SDK.
private const val NSD_PERMISSION_DENIED = 7

class PairedLanReadsModule : Module() {
  private val handler = Handler(Looper.getMainLooper())
  private val worker = Executors.newFixedThreadPool(2)
  private val identityWorker = Executors.newSingleThreadExecutor()
  private val enrollment = PairedLanEnrollmentLookup(java.util.function.LongSupplier { SystemClock.elapsedRealtime() })
  private val enroller = PairedLanAndroidEnrollment(enrollment)
  private val jobs = mutableMapOf<String, Job>()
  private val candidates = mutableMapOf<String, Discovery>()
  @Volatile private var destroyed = false
  private var foreground = true
  @Volatile private var token = UUID.randomUUID().toString()
  private var stopNetworkObservation: (() -> Unit)? = null

  private class Job(val id: String, val promise: Promise) {
    var cancel: () -> Unit = {}
    var timer: Runnable? = null
  }

  private data class Discovery(
    val selected: PairedLanEnrollmentLookup.Selection,
    val network: Network,
    val addresses: List<String>,
    val expiresAt: Long,
  )

  override fun definition() = ModuleDefinition {
    Name("PairedLanReads")
    Events("onSelectionChanged")
    Function("supportsWrites") { -> true }
    Function("leaseClock") { ->
      val resolver = appContext.reactContext?.contentResolver ?: return@Function null
      val boot = runCatching {
        android.provider.Settings.Global.getInt(resolver, android.provider.Settings.Global.BOOT_COUNT, -1)
      }.getOrDefault(-1)
      if (boot < 0) null else mapOf("boot" to boot.toString(), "elapsed" to SystemClock.elapsedRealtime().toDouble())
    }
    OnStartObserving { handler.post { observeNetwork() } }
    OnStopObserving { handler.post { stopObservingNetwork() } }
    OnActivityEntersBackground { handler.post { foreground = false; invalidateSelection() } }
    OnActivityEntersForeground { handler.post { foreground = true; invalidateSelection() } }
    AsyncFunction("select") { account: String, device: String, computer: String, protocol: Int, promise: Promise ->
      handler.post {
        val selected = if (!destroyed && foreground && stopNetworkObservation != null)
          enrollment.selection(PairedLanEnrollmentLookup.Scope(account, device, computer, protocol))
        else null
        if (selected == null) {
          promise.reject(SELECTION_CHANGED, SELECTION_CHANGED, null)
          return@post
        }
        val handle = token
        worker.execute {
          val failure = identityFailure(selected)
          handler.post {
            if (!isCurrent(handle, selected)) promise.reject(SELECTION_CHANGED, SELECTION_CHANGED, null)
            else if (failure != null) promise.reject(failure, failure, null)
            else if (!networkApproved()) promise.reject(PERMISSION_DENIED, PERMISSION_DENIED, null)
            else promise.resolve(mapOf("identityHandle" to handle,
              "hostname" to selected.record.hostname, "port" to selected.record.port))
          }
        }
      }
    }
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
    AsyncFunction("prepareIdentity") { promise: Promise ->
      identityAction(promise) { enroller.prepare() }
    }
    AsyncFunction("signIdentity") { handle: String, message: String, promise: Promise ->
      identityAction(promise) { enroller.sign(handle, message) }
    }
    AsyncFunction("installIdentity") { handle: String, json: String, account: String, device: String,
      computer: String, protocol: Int, promise: Promise ->
      identityAction(promise) {
        enroller.install(handle, json, PairedLanEnrollmentLookup.Scope(account, device, computer, protocol))
      }
    }
    AsyncFunction("matchesIdentity") { handle: String, json: String, account: String, device: String,
      computer: String, protocol: Int, promise: Promise ->
      identityAction(promise) {
        enroller.matches(handle, json, PairedLanEnrollmentLookup.Scope(account, device, computer, protocol))
      }
    }
    AsyncFunction("discardIdentity") { handle: String, promise: Promise ->
      identityAction(promise) {
        enroller.discard(handle, ::enrollmentChanged)
        null
      }
    }
    AsyncFunction("applyEnrollment") { revision: Double, handle: String, json: String, account: String,
      device: String, computer: String, protocol: Int, promise: Promise ->
      identityAction(promise) {
        val sequence = enrollmentRevision(revision)
        val applied = sequence != null && enroller.apply(sequence, handle, json,
          PairedLanEnrollmentLookup.Scope(account, device, computer, protocol))
        if (applied) enrollmentChanged()
        applied
      }
    }
    Function("withdrawEnrollment") { revision: Double ->
      val sequence = enrollmentRevision(revision)
      val withdrawn = sequence != null && enroller.withdraw(sequence)
      if (withdrawn) enrollmentChanged()
      withdrawn
    }
    OnDestroy {
      handler.post {
        destroyed = true
        enroller.withdraw(Long.MAX_VALUE)
        stopObservingNetwork()
        worker.shutdownNow()
        identityWorker.shutdown()
      }
    }
  }

  private fun enrollmentRevision(value: Double): Long? =
    value.toLong().takeIf { value in 0.0..9007199254740991.0 && it.toDouble() == value }

  private fun enrollmentChanged() {
    handler.post { invalidateSelection() }
  }

  private fun identityAction(promise: Promise, action: () -> Any?) {
    if (Build.VERSION.SDK_INT < MIN_LAN_SDK || destroyed) {
      promise.reject(DENIED, DENIED, null)
      return
    }
    try {
      identityWorker.execute {
        if (destroyed) {
          promise.reject(DENIED, DENIED, null)
        } else {
          try {
            val result = action()
            handler.post {
              if (destroyed) promise.reject(DENIED, DENIED, null)
              else promise.resolve(result)
            }
          } catch (_: Exception) {
            promise.reject(FAILED, FAILED, null)
          }
        }
      }
    } catch (_: java.util.concurrent.RejectedExecutionException) {
      promise.reject(DENIED, DENIED, null)
    }
  }

  private fun invalidateSelection() {
    token = UUID.randomUUID().toString()
    candidates.clear()
    if (!destroyed) sendEvent("onSelectionChanged", emptyMap<String, Any>())
    jobs.values.toList().forEach { finish(it, error = SELECTION_CHANGED) }
  }

  private fun observeNetwork() {
    if (Build.VERSION.SDK_INT < MIN_LAN_SDK || destroyed || stopNetworkObservation != null) return
    val context = appContext.reactContext ?: return
    if (context.checkSelfPermission(Manifest.permission.ACCESS_NETWORK_STATE) != PackageManager.PERMISSION_GRANTED) return
    val manager = context.getSystemService(ConnectivityManager::class.java) ?: return
    val callback = object : ConnectivityManager.NetworkCallback() {
      private var previousNetwork: Network? = null
      private var previous: LinkProperties? = null
      override fun onLinkPropertiesChanged(network: Network, properties: LinkProperties) {
        if (stopNetworkObservation == null) return
        if (previous != null && (previousNetwork != network || previous != properties)) invalidateSelection()
        previousNetwork = network
        previous = properties
      }
      override fun onLost(network: Network) {
        if (stopNetworkObservation == null) return
        previousNetwork = null
        previous = null
        invalidateSelection()
      }
    }
    try {
      manager.registerDefaultNetworkCallback(callback, handler)
      stopNetworkObservation = { runCatching { manager.unregisterNetworkCallback(callback) } }
    } catch (_: RuntimeException) {
      // Without path-change observation, selection stays unavailable.
    }
  }

  private fun stopObservingNetwork() {
    stopNetworkObservation?.invoke()
    stopNetworkObservation = null
    invalidateSelection()
  }

  private fun networkApproved(): Boolean {
    val context = appContext.reactContext ?: return false
    // No service picker, permission request or multicast lock is initiated here.
    return Build.VERSION.SDK_INT >= MIN_LAN_SDK && (Build.VERSION.SDK_INT < 37 || context.applicationInfo.targetSdkVersion < 37 ||
      context.checkSelfPermission("android.permission.ACCESS_LOCAL_NETWORK") == PackageManager.PERMISSION_GRANTED)
  }

  private fun selection(handle: String, hostname: String): PairedLanEnrollmentLookup.Selection? =
    if (foreground && handle == token && stopNetworkObservation != null)
      enrollment.selectionForEndpoint(hostname) else null

  private fun isCurrent(handle: String, selected: PairedLanEnrollmentLookup.Selection): Boolean =
    handle == token && enrollment.isCurrent(selected)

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

  private fun identityFailure(selected: PairedLanEnrollmentLookup.Selection): String? = try {
    if (enrollment.loadForRequest(selected) == null) DENIED else null
  } catch (error: PairedLanHttps.Failure) { error.code }

  private fun resolve(id: String, handle: String, hostname: String, promise: Promise) {
    val job = start(id, promise) ?: return
    val selected = selection(handle, hostname) ?: return finish(job, error = SELECTION_CHANGED)
    worker.execute {
      val failure = identityFailure(selected)
      handler.post {
        if (jobs[id] !== job) return@post
        if (!isCurrent(handle, selected)) finish(job, error = SELECTION_CHANGED)
        else if (failure != null) finish(job, error = failure)
        else if (!networkApproved()) finish(job, error = PERMISSION_DENIED)
        else discover(job, handle, selected)
      }
    }
  }

  private fun discover(job: Job, handle: String, selected: PairedLanEnrollmentLookup.Selection) {
    val id = job.id
    val enrolled = selected.record
    val context = appContext.reactContext ?: return finish(job, error = DENIED)
    val nsd = context.getSystemService(NsdManager::class.java) ?: return finish(job, error = DENIED)
    var watching = false
    var browsing = false
    fun discoveryFailure(code: Int) = finish(job, error =
      if (!isCurrent(handle, selected)) SELECTION_CHANGED
      else if (code == NSD_PERMISSION_DENIED || !networkApproved()) PERMISSION_DENIED else FAILED)
    val info = object : NsdManager.ServiceInfoCallback {
      override fun onServiceInfoCallbackRegistrationFailed(errorCode: Int) =
        discoveryFailure(errorCode)
      override fun onServiceInfoCallbackUnregistered() = Unit
      override fun onServiceLost() = Unit
      override fun onServiceUpdated(service: NsdServiceInfo) {
        if (jobs[id] !== job) return
        if (!isCurrent(handle, selected)) return finish(job, error = SELECTION_CHANGED)
        if (!networkApproved()) return finish(job, error = PERMISSION_DENIED)
        if (service.serviceName != enrolled.serviceName || service.port != enrolled.port) return
        val network = service.network ?: return
        val addresses = service.hostAddresses.mapNotNull { it.hostAddress }
          .filter { PairedLanHttps.localAddress(it) != null }.distinct().take(4)
        if (addresses.isEmpty()) return
        candidates.entries.removeAll { it.value.expiresAt <= SystemClock.elapsedRealtime() }
        if (candidates.size >= 8 && handle !in candidates) return finish(job, error = FAILED)
        candidates[handle] = Discovery(selected, network, addresses, SystemClock.elapsedRealtime() + 5000)
        finish(job, addresses)
      }
    }
    val discovery = object : NsdManager.DiscoveryListener {
      override fun onStartDiscoveryFailed(type: String, code: Int) = discoveryFailure(code)
      override fun onStopDiscoveryFailed(type: String, code: Int) = Unit
      override fun onDiscoveryStarted(type: String) = Unit
      override fun onDiscoveryStopped(type: String) = Unit
      override fun onServiceLost(service: NsdServiceInfo) = Unit
      override fun onServiceFound(service: NsdServiceInfo) {
        if (jobs[id] !== job || watching || service.serviceName != enrolled.serviceName) return
        if (!isCurrent(handle, selected)) return finish(job, error = SELECTION_CHANGED)
        try {
          nsd.registerServiceInfoCallback(service, context.mainExecutor, info)
          watching = true
        } catch (_: SecurityException) {
          finish(job, error = PERMISSION_DENIED)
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
      finish(job, error = when {
        !isCurrent(handle, selected) -> SELECTION_CHANGED
        !networkApproved() -> PERMISSION_DENIED
        else -> UNREACHABLE
      })
    }.also { handler.postDelayed(it, 1500) }
    try {
      nsd.discoverServices(SERVICE_TYPE, NsdManager.PROTOCOL_DNS_SD, null as Network?, context.mainExecutor, discovery)
      browsing = true
    } catch (_: SecurityException) {
      finish(job, error = PERMISSION_DENIED)
    } catch (_: RuntimeException) {
      finish(job, error = FAILED)
    }
  }

  private fun post(id: String, handle: String, hostname: String, port: Int, address: String,
    body: String, budget: Int, promise: Promise) {
    val job = start(id, promise) ?: return
    val selected = selection(handle, hostname) ?: return finish(job, error = SELECTION_CHANGED)
    val enrolled = selected.record
    val discovery = candidates[handle]?.takeIf {
      it.selected === selected && it.expiresAt > SystemClock.elapsedRealtime() && address in it.addresses
    }
    val numeric = PairedLanHttps.localAddress(address)
    if (numeric == null || port != enrolled.port || budget !in 1..800 ||
      body.length !in 1..PairedLanHttps.WRITE_LIMIT) return finish(job, error = DENIED)
    val bytes = body.toByteArray(Charsets.UTF_8)
    if (bytes.size > PairedLanHttps.WRITE_LIMIT) return finish(job, error = DENIED)
    val write = writeEnvelope(body, enrolled.scope)
    if (!write && (bytes.size > PairedLanHttps.REQUEST_LIMIT || !isRead(body, enrolled.scope))) return finish(job, error = DENIED)
    if (discovery == null) return finish(job, error = if (write) UNREACHABLE else DENIED)
    if (!networkApproved()) return finish(job, error = PERMISSION_DENIED)
    val socket: Socket = try { discovery.network.socketFactory.createSocket() }
    catch (_: SecurityException) { return finish(job, error = PERMISSION_DENIED) }
    catch (_: Exception) { return finish(job, error = FAILED) }
    job.cancel = { runCatching { socket.close() } }
    job.timer = Runnable { finish(job, error = FAILED) }.also { handler.postDelayed(it, 6500) }
    worker.execute {
      val current = { !socket.isClosed && isCurrent(handle, selected) && networkApproved() }
      try {
        val client = enrollment.loadForRequest(selected) ?:
          throw PairedLanHttps.Failure(if (isCurrent(handle, selected)) DENIED else SELECTION_CHANGED)
        if (write) PairedLanEnrollmentLookup.checkSigning(client, enrolled)
        val reply = PairedLanHttps.post(socket, numeric, hostname, port, budget, bytes,
          client, enrolled.clientCertificate, enrolled.root, enrolled.peer, current, write)
        handler.post {
          // The delivery owner keeps a received refusal even if the local grant has since changed.
          if (!write && (!isCurrent(handle, selected) || !networkApproved())) finish(job, error = SELECTION_CHANGED)
          else finish(job, mapOf("status" to reply.status, "body" to reply.body))
        }
      } catch (error: Exception) {
        val errno = (error as? SocketException)?.cause as? ErrnoException
        val permission = !socket.isConnected && (error is SecurityException ||
          errno?.errno == OsConstants.EACCES || errno?.errno == OsConstants.EPERM || !networkApproved())
        handler.post {
          val failure = (error as? PairedLanHttps.Failure)?.code
          val code = when {
            write && failure == DENIED -> DENIED
            !isCurrent(handle, selected) -> SELECTION_CHANGED
            permission -> PERMISSION_DENIED
            else -> failure ?: FAILED
          }
          finish(job, error = code)
        }
      }
    }
  }

  private fun writeEnvelope(body: String, expected: PairedLanEnrollmentLookup.Scope): Boolean = runCatching {
    val envelope = JSONObject(body)
    val kind = envelope.optString("kind")
    (kind == "paired-lan-send" || kind == "paired-lan-receipt") && envelope.length() == 3 &&
      matchesScope(envelope.getJSONObject("binding").getJSONObject("scope"), expected) &&
      envelope.optJSONObject("message") != null
  }.getOrDefault(false)

  private fun isRead(body: String, expected: PairedLanEnrollmentLookup.Scope): Boolean = runCatching {
    val envelope = JSONObject(body)
    when (envelope.optString("kind")) {
      "paired-lan-probe" -> matchesScope(envelope.getJSONObject("scope"), expected)
      "paired-lan-read" -> {
        val request = envelope.getJSONObject("request")
        matchesScope(envelope.getJSONObject("binding").getJSONObject("scope"), expected) && when (request.optString("kind")) {
          "getConfig", "discoverWorkspaces" -> true
          "workspaces" -> request.optJSONObject("command")?.optString("action") == "history"
          else -> false
        }
      }
      else -> false
    }
  }.getOrDefault(false)

  private fun matchesScope(scope: JSONObject, expected: PairedLanEnrollmentLookup.Scope): Boolean =
    scope.length() == 4 && scope.opt("accountId") == expected.accountId && scope.opt("deviceId") == expected.deviceId &&
      scope.opt("computerId") == expected.computerId && scope.opt("protocol") == expected.protocol
}
