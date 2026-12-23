import Foundation
import ExpoModulesCore

enum PairedLanAppleEnrollment {
  // Only a native owner can supply identities, and only after enrollment and
  // local-network permission review. No provider is installed by default.
  // Lookup is called on the transport queue and must return the same object
  // only while the enrolled identity and permission are current.
  static var approved: ((String) -> PairedLanCredential?)?
}

public final class PairedLanReadsModule: Module {
  private let queue = DispatchQueue(label: "lucidity.paired-lan-ios")
  private var jobs: [String: () -> Void] = [:]
  private var discoveries: [String: Discovery] = [:]
  private var stopped = false

  private struct Discovery {
    let credential: PairedLanCredential
    let addresses: [String]
    let expiresAt: DispatchTime
  }

  public func definition() -> ModuleDefinition {
    Name("PairedLanReads")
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
    OnDestroy {
      self.queue.async {
        self.stopped = true
        let jobs = Array(self.jobs.values)
        jobs.forEach { $0() }
        self.discoveries.removeAll()
      }
    }
  }

  private func credential(_ handle: String, _ hostname: String) -> PairedLanCredential? {
    guard !stopped, PairedLanCredential.validHostname(hostname),
          handle.range(of: #"\A[A-Za-z0-9_-]{1,128}\z"#, options: .regularExpression) != nil,
          let current = PairedLanAppleEnrollment.approved?(handle),
          current.valid, current.hostname == hostname, current.port > 0 else { return nil }
    return current
  }

  private func accepts(_ id: String) -> Bool { !stopped && jobs[id] == nil && jobs.count < 8 }

  private func resolve(_ id: String, _ handle: String, _ hostname: String, _ promise: Promise) {
    guard accepts(id) else { reject(promise, .failed); return }
    guard let enrolled = credential(handle, hostname) else { reject(promise, .denied); return }
    let lookup = PairedLanDiscovery(queue: queue) { [weak self] result in
      guard let self else { return }
      self.jobs.removeValue(forKey: id)
      guard self.credential(handle, hostname) === enrolled else { self.reject(promise, .denied); return }
      switch result {
      case .success(let addresses):
        self.discoveries = self.discoveries.filter { $0.value.expiresAt > .now() }
        guard self.discoveries[handle] != nil || self.discoveries.count < 8 else {
          self.reject(promise, .failed)
          return
        }
        self.discoveries[handle] = Discovery(credential: enrolled, addresses: addresses, expiresAt: .now() + .seconds(5))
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
    guard let enrolled = credential(handle, hostname), port == enrolled.port,
          let discovery = discoveries[handle], discovery.credential === enrolled, discovery.expiresAt > .now(),
          discovery.addresses.contains(address) else { reject(promise, .denied); return }
    let read = PairedLanHTTPS(queue: queue, credential: enrolled, current: { [weak self] in
      self?.credential(handle, hostname) === enrolled
    }) { [weak self] result in
      guard let self else { return }
      self.jobs.removeValue(forKey: id)
      switch result {
      case .success(let reply): promise.resolve(["status": reply.status, "body": reply.body])
      case .failure(let error): self.reject(promise, error)
      }
    }
    jobs[id] = read.cancel
    read.post(address: address, body: body, budget: budget)
  }

  private func reject(_ promise: Promise, _ error: PairedLanFailure) { promise.reject(error.rawValue, error.rawValue) }
}
