import Foundation
import ExpoModulesCore

public final class PairedLanReadsModule: Module {
  private let queue = DispatchQueue(label: "lucidity.paired-lan-ios")
  private let enrollment = PairedLanAppleEnrollmentLookup()
  private var jobs: [String: () -> Void] = [:]
  private var discoveries: [String: Discovery] = [:]
  private var stopped = false

  private struct Discovery {
    let selected: PairedLanAppleEnrollmentLookup.Selection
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

  // Native-only entry point. No enrollment owner is wired into the installed app.
  func updateEnrollment(revision: UInt64, active: PairedLanAppleScope?, localNetworkApproved: Bool,
                        record: PairedLanAppleRecord?) {
    queue.async {
      guard !self.stopped, self.enrollment.replace(revision: revision, active: active,
          localNetworkApproved: localNetworkApproved, record: record) else { return }
      self.discoveries.removeAll()
      Array(self.jobs.values).forEach { $0() }
    }
  }

  private func accepts(_ id: String) -> Bool { !stopped && jobs[id] == nil && jobs.count < 8 }

  private func resolve(_ id: String, _ handle: String, _ hostname: String, _ promise: Promise) {
    guard accepts(id) else { reject(promise, .failed); return }
    guard let enrolled = enrollment.selection(handle: handle, hostname: hostname),
          enrollment.load(enrolled) != nil else { reject(promise, .denied); return }
    let lookup = PairedLanDiscovery(queue: queue) { [weak self] result in
      guard let self else { return }
      self.jobs.removeValue(forKey: id)
      guard !self.stopped && self.enrollment.isCurrent(enrolled) else { self.reject(promise, .denied); return }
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
    guard let enrolled = enrollment.selection(handle: handle, hostname: hostname), port == enrolled.record.port,
          enrolled.record.matchesBody(body),
          let discovery = discoveries[handle], discovery.selected === enrolled, discovery.expiresAt > .now(),
          discovery.addresses.contains(address), let credential = enrollment.load(enrolled) else { reject(promise, .denied); return }
    let read = PairedLanHTTPS(queue: queue, credential: credential, current: { [weak self] in
      guard let self else { return false }
      return !self.stopped && self.enrollment.isCurrent(enrolled)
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
