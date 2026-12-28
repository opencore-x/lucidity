import Darwin
import Foundation
import ExpoModulesCore
import Network

private final class PairedLanEnrollmentException: Exception, @unchecked Sendable {
  override var code: String { "LAN_FAILED" }
  override var reason: String { "The paired LAN key handle is invalid." }
}

public final class PairedLanReadsModule: Module {
  private let queue = DispatchQueue(label: "lucidity.paired-lan-ios")
  private let enrollment = PairedLanAppleEnrollmentLookup()
  private var jobs: [String: () -> Void] = [:]
  private var discoveries: [String: Discovery] = [:]
  private var stopped = false
  private var foreground = true
  private var token = UUID().uuidString
  private var monitor: NWPathMonitor?
  private var pathObserved = false
  private lazy var enroller = PairedLanAppleEnroller(keys: PairedLanAppleIdentity(), lookup: enrollment)

  private func handle(_ value: String) throws -> UUID {
    guard let handle = UUID(uuidString: value) else { throw PairedLanEnrollmentException() }
    return handle
  }

  private struct Discovery {
    let selected: PairedLanAppleEnrollmentLookup.Selection
    let addresses: [String]
    let expiresAt: DispatchTime
  }

  public func definition() -> ModuleDefinition {
    Name("PairedLanReads")
    Events("onSelectionChanged")
    Function("supportsWrites") { true }
    Function("leaseClock") { () -> [String: Any]? in
      var length = 37
      var bytes = [CChar](repeating: 0, count: length)
      guard sysctlbyname("kern.bootsessionuuid", &bytes, &length, nil, 0) == 0,
            length > 0, length <= bytes.count, bytes[length - 1] == 0,
            let boot = UUID(uuidString: String(cString: bytes)) else { return nil }
      return ["boot": boot.uuidString, "elapsed": Double(clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW)) / 1_000_000]
    }
    OnStartObserving { self.queue.async { self.observeNetwork() } }
    OnStopObserving { self.queue.async { self.stopObservingNetwork() } }
    OnAppEntersBackground { self.queue.async { self.foreground = false; self.invalidateSelection() } }
    OnAppEntersForeground { self.queue.async { self.foreground = true; self.invalidateSelection() } }
    AsyncFunction("select") { (account: String, device: String, computer: String, version: Int, promise: Promise) in
      self.queue.async {
        let scope = PairedLanAppleScope(accountId: account, deviceId: device, computerId: computer, protocolVersion: version)
        guard !self.stopped, self.foreground, self.monitor != nil, let selected = self.enrollment.selection(scope: scope) else {
          self.reject(promise, .denied)
          return
        }
        guard self.load(selected, promise) != nil else { return }
        promise.resolve(["identityHandle": self.token, "hostname": selected.record.hostname, "port": Int(selected.record.port)])
      }
    }
    AsyncFunction("resolve") { (id: String, handle: String, hostname: String, promise: Promise) in
      self.queue.async { self.resolve(id, handle, hostname, promise) }
    }
    AsyncFunction("post") { (id: String, handle: String, hostname: String, port: Int, address: String,
                             body: String, budget: Int, promise: Promise) in
      self.queue.async { self.post(id, handle, hostname, port, address, body, budget, promise) }
    }
    AsyncFunction("cancel") { (id: String) in
      self.queue.async { self.jobs[id]?() }
    }
    AsyncFunction("prepareIdentity") { () -> [String: String] in
      let key = try self.enroller.prepare()
      return ["handle": key.handle.uuidString, "publicKey": key.publicKey.base64EncodedString()]
    }.runOnQueue(queue)
    AsyncFunction("signIdentity") { (handle: String, message: String) -> String in
      try self.enroller.sign(self.handle(handle), message: Data(message.utf8)).base64EncodedString()
    }.runOnQueue(queue)
    AsyncFunction("installIdentity") { (handle: String, json: String, account: String, device: String,
                                        computer: String, version: Int) -> Bool in
      self.enroller.install(try self.handle(handle), enrollment: json, scope: PairedLanAppleScope(
        accountId: account, deviceId: device, computerId: computer, protocolVersion: version))
    }.runOnQueue(queue)
    AsyncFunction("matchesIdentity") { (handle: String, json: String, account: String, device: String,
                                        computer: String, version: Int) -> Bool in
      self.enroller.matches(try self.handle(handle), enrollment: json, scope: PairedLanAppleScope(
        accountId: account, deviceId: device, computerId: computer, protocolVersion: version))
    }.runOnQueue(queue)
    AsyncFunction("discardIdentity") { (handle: String) in
      if try self.enroller.discard(self.handle(handle)) { self.invalidateSelection() }
    }.runOnQueue(queue)
    AsyncFunction("applyEnrollment") { (revision: Double, handle: String, json: String, account: String,
                                        device: String, computer: String, version: Int) -> Bool in
      guard !self.stopped, let revision = UInt64(exactly: revision), self.enroller.apply(revision: revision,
          handle: try self.handle(handle), enrollment: json, scope: PairedLanAppleScope(
            accountId: account, deviceId: device, computerId: computer, protocolVersion: version)) else { return false }
      self.invalidateSelection()
      return true
    }.runOnQueue(queue)
    // Synchronous, so nothing can use the enrollment once JS has this call's result.
    Function("withdrawEnrollment") { (revision: Double) -> Bool in
      self.queue.sync {
        guard let revision = UInt64(exactly: revision), self.enroller.withdraw(revision: revision) else { return false }
        self.invalidateSelection()
        return true
      }
    }
    OnDestroy {
      self.queue.async {
        self.stopped = true
        self.stopObservingNetwork()
      }
    }
  }

  private func invalidateSelection() {
    token = UUID().uuidString
    discoveries.removeAll()
    if !stopped { sendEvent("onSelectionChanged", [:]) }
    Array(jobs.values).forEach { $0() }
  }

  private func observeNetwork() {
    guard !stopped, monitor == nil else { return }
    let next = NWPathMonitor()
    next.pathUpdateHandler = { [weak self, weak next] _ in
      guard let self, let next, self.monitor === next else { return }
      if !self.pathObserved { self.pathObserved = true; return }
      self.invalidateSelection()
    }
    monitor = next
    next.start(queue: queue)
  }

  private func stopObservingNetwork() {
    monitor?.cancel()
    monitor = nil
    pathObserved = false
    invalidateSelection()
  }

  private func selection(_ handle: String, _ hostname: String) -> PairedLanAppleEnrollmentLookup.Selection? {
    guard foreground, monitor != nil, handle == token else { return nil }
    return enrollment.selectionForEndpoint(hostname: hostname)
  }

  private func accepts(_ id: String) -> Bool { !stopped && jobs[id] == nil && jobs.count < 8 }

  private func load(_ selected: PairedLanAppleEnrollmentLookup.Selection, _ promise: Promise) -> PairedLanCredential? {
    guard let credential = enrollment.load(selected) else {
      promise.reject("LAN_KEY_UNAVAILABLE", "The phone cannot access its paired LAN key.")
      return nil
    }
    return credential
  }

  private func resolve(_ id: String, _ handle: String, _ hostname: String, _ promise: Promise) {
    guard accepts(id) else { reject(promise, .failed); return }
    guard let enrolled = selection(handle, hostname) else { reject(promise, .denied); return }
    guard load(enrolled, promise) != nil else { return }
    let lookup = PairedLanDiscovery(queue: queue) { [weak self] result in
      guard let self else { return }
      self.jobs.removeValue(forKey: id)
      guard !self.stopped && handle == self.token && self.enrollment.isCurrent(enrolled) else { self.reject(promise, .denied); return }
      switch result {
      case .success(let addresses):
        self.discoveries = self.discoveries.filter { $0.value.expiresAt > .now() }
        guard self.discoveries[handle] != nil || self.discoveries.count < 8 else {
          self.reject(promise, .failed)
          return
        }
        self.discoveries[handle] = Discovery(selected: enrolled, addresses: addresses, expiresAt: .now() + .seconds(5))
        promise.resolve(addresses)
      case .failure(let error): self.reject(promise, error)
      }
    }
    jobs[id] = lookup.cancel
    lookup.resolve(hostname: hostname)
  }

  private func post(_ id: String, _ handle: String, _ hostname: String, _ port: Int, _ address: String,
                    _ body: String, _ budget: Int, _ promise: Promise) {
    guard accepts(id) else { reject(promise, .failed); return }
    guard let enrolled = selection(handle, hostname), port == enrolled.record.port,
          enrolled.record.matchesBody(body),
          let discovery = discoveries[handle], discovery.selected === enrolled, discovery.expiresAt > .now(),
          discovery.addresses.contains(address) else {
      reject(promise, PairedLanEnvelope.localFailure(body))
      return
    }
    guard let credential = load(enrolled, promise) else { return }
    let request = PairedLanHTTPS(queue: queue, credential: credential, current: { [weak self] in
      guard let self else { return false }
      return !self.stopped && handle == self.token && self.enrollment.isCurrent(enrolled)
    }) { [weak self] result in
      guard let self else { return }
      self.jobs.removeValue(forKey: id)
      switch result {
      case .success(let reply): promise.resolve(["status": reply.status, "body": reply.body])
      case .failure(let error): self.reject(promise, error)
      }
    }
    jobs[id] = request.cancel
    request.post(address: address, body: body, budget: budget)
  }

  private func reject(_ promise: Promise, _ error: PairedLanFailure) { promise.reject(error.rawValue, error.rawValue) }
}
