import CryptoKit
import Foundation
import Security

// Desktop's key owner for paired LAN reads. It runs as a child of the app and speaks one JSON object
// per line on stdin and stdout. Enrollment checks, pinning, TLS and discovery are the iOS module's sources.

/// Keys exist only while this process does. The Secure Enclave never releases them,
/// and nothing is written to disk or to a keychain.
final class PairedLanEnclaveKeys: PairedLanAppleKeys, PairedLanAppleIdentityStore {
  private struct Held {
    let key: SecKey
    let publicKey: Data
    var client: Data?
    var identity: SecIdentity?
  }
  private enum Failure: Error { case unavailable, invalidCertificate, invalidMessage }
  private var held: [Data: Held] = [:]

  private func reference(_ handle: UUID) -> Data { Data(handle.uuidString.utf8) }

  private func entry(_ handle: UUID) throws -> Held {
    guard let entry = held[reference(handle)] else { throw Failure.unavailable }
    return entry
  }

  private func publicDER(_ key: SecKey) throws -> Data {
    guard let raw = SecKeyCopyExternalRepresentation(key, nil) else { throw Failure.unavailable }
    return try P256.Signing.PublicKey(x963Representation: raw as Data).derRepresentation
  }

  func prepare() throws -> PairedLanAppleIdentity.Prepared {
    guard held.count < 16,
          let access = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
                                                       .privateKeyUsage, nil) else { throw Failure.unavailable }
    let attributes: [String: Any] = [
      kSecAttrKeyType as String: kSecAttrKeyTypeECSECPrimeRandom,
      kSecAttrKeySizeInBits as String: 256,
      kSecAttrTokenID as String: kSecAttrTokenIDSecureEnclave,
      kSecPrivateKeyAttrs as String: [
        kSecAttrIsPermanent as String: false,
        kSecAttrAccessControl as String: access,
      ],
    ]
    // A Mac without a Secure Enclave fails here. There is no software fallback.
    guard let key = SecKeyCreateRandomKey(attributes as CFDictionary, nil),
          let publicKey = SecKeyCopyPublicKey(key) else { throw Failure.unavailable }
    let handle = UUID()
    let der = try publicDER(publicKey)
    held[reference(handle)] = Held(key: key, publicKey: der)
    return PairedLanAppleIdentity.Prepared(handle: handle, publicKey: der)
  }

  func sign(_ handle: UUID, message: Data) throws -> Data {
    guard (1...4096).contains(message.count) else { throw Failure.invalidMessage }
    let key = try entry(handle).key
    guard let signature = SecKeyCreateSignature(key, .ecdsaSignatureMessageX962SHA256, message as CFData, nil)
    else { throw Failure.unavailable }
    return signature as Data
  }

  func publicKey(_ handle: UUID) throws -> Data { try entry(handle).publicKey }

  /// The enroller has already checked the chain, hostname and lease.
  func install(_ handle: UUID, client: Data, anchor: Data) throws -> Data {
    var entry = try entry(handle)
    guard let leaf = SecCertificateCreateWithData(nil, client as CFData),
          let leafKey = SecCertificateCopyKey(leaf), try publicDER(leafKey) == entry.publicKey,
          let identity = SecIdentityCreate(nil, leaf, entry.key) else { throw Failure.invalidCertificate }
    entry.client = client
    entry.identity = identity
    held[reference(handle)] = entry
    return reference(handle)
  }

  func reference(_ handle: UUID, client: Data) -> Data? {
    guard let entry = held[reference(handle)], entry.client == client else { return nil }
    return reference(handle)
  }

  func identity(persistentReference: Data) -> SecIdentity? { held[persistentReference]?.identity }

  func discard(_ handle: UUID) throws { held[reference(handle)] = nil }
}

private final class PairedLanHelper {
  private let queue: DispatchQueue
  private let keys = PairedLanEnclaveKeys()
  private let lookup: PairedLanAppleEnrollmentLookup
  private let enroller: PairedLanAppleEnroller
  private var jobs: [Int: () -> Void] = [:]
  private enum Failure: Error { case invalid }

  init(queue: DispatchQueue) {
    self.queue = queue
    lookup = PairedLanAppleEnrollmentLookup(store: keys)
    enroller = PairedLanAppleEnroller(keys: keys, lookup: lookup)
  }

  func handle(_ line: String) {
    guard let message = (try? JSONSerialization.jsonObject(with: Data(line.utf8))) as? [String: Any],
          let id = message["id"] as? Int, let operation = message["op"] as? String else { return }
    do { try run(id, operation, message) }
    catch { fail(id, .failed) }
  }

  private func run(_ id: Int, _ operation: String, _ message: [String: Any]) throws {
    func text(_ name: String) throws -> String {
      guard let value = message[name] as? String else { throw Failure.invalid }
      return value
    }
    func number(_ name: String) throws -> Int {
      guard let value = message[name] as? Int else { throw Failure.invalid }
      return value
    }
    func handle() throws -> UUID {
      guard let value = UUID(uuidString: try text("handle")) else { throw Failure.invalid }
      return value
    }
    func scope() throws -> PairedLanAppleScope {
      guard let value = message["scope"] as? [String: Any], let account = value["accountId"] as? String,
            let device = value["deviceId"] as? String, let computer = value["computerId"] as? String,
            let version = value["protocol"] as? Int else { throw Failure.invalid }
      return PairedLanAppleScope(accountId: account, deviceId: device, computerId: computer, protocolVersion: version)
    }
    func revision() throws -> UInt64 {
      guard let value = UInt64(exactly: try number("revision")) else { throw Failure.invalid }
      return value
    }

    switch operation {
    case "prepare":
      let key = try enroller.prepare()
      reply(id, ["handle": key.handle.uuidString, "publicKey": key.publicKey.base64EncodedString()])
    case "sign":
      reply(id, try enroller.sign(handle(), message: Data(text("message").utf8)).base64EncodedString())
    case "install":
      reply(id, enroller.install(try handle(), enrollment: try text("enrollment"), scope: try scope()))
    case "matches":
      reply(id, enroller.matches(try handle(), enrollment: try text("enrollment"), scope: try scope()))
    case "apply":
      let applied = enroller.apply(revision: try revision(), handle: try handle(),
                                   enrollment: try text("enrollment"), scope: try scope())
      if applied { cancelJobs() }
      reply(id, applied)
    case "withdraw":
      let withdrawn = enroller.withdraw(revision: try revision())
      if withdrawn { cancelJobs() }
      reply(id, withdrawn)
    case "discard":
      if try enroller.discard(handle()) { cancelJobs() }
      reply(id, true)
    case "resolve":
      try resolve(id, scope(), text("hostname"))
    case "post":
      try post(id, scope(), text("hostname"), number("port"), text("address"), text("body"), number("budget"))
    case "cancel":
      jobs[try number("target")]?()
    default:
      throw Failure.invalid
    }
  }

  private func accepts(_ id: Int) -> Bool { jobs[id] == nil && jobs.count < 8 }

  private func resolve(_ id: Int, _ scope: PairedLanAppleScope, _ hostname: String) {
    guard accepts(id) else { fail(id, .failed); return }
    guard let selected = lookup.selection(scope: scope), selected.record.hostname == hostname else {
      fail(id, .denied)
      return
    }
    let discovery = PairedLanDiscovery(queue: queue) { [weak self] result in
      guard let self else { return }
      self.jobs[id] = nil
      guard self.lookup.isCurrent(selected) else { self.fail(id, .denied); return }
      switch result {
      case .success(let addresses): self.reply(id, addresses)
      case .failure(let error): self.fail(id, error)
      }
    }
    jobs[id] = discovery.cancel
    discovery.resolve(hostname: hostname)
  }

  // The address is only a candidate. It must be private, and TLS then pins the enrolled server.
  private func post(_ id: Int, _ scope: PairedLanAppleScope, _ hostname: String, _ port: Int,
                    _ address: String, _ body: String, _ budget: Int) {
    guard accepts(id) else { fail(id, .failed); return }
    guard let selected = lookup.selection(scope: scope), selected.record.hostname == hostname,
          port == selected.record.port, selected.record.matchesBody(body),
          let credential = lookup.load(selected) else { fail(id, PairedLanEnvelope.localFailure(body)); return }
    let read = PairedLanHTTPS(queue: queue, credential: credential, current: { [weak self] in
      self?.lookup.isCurrent(selected) == true
    }) { [weak self] result in
      guard let self else { return }
      self.jobs[id] = nil
      switch result {
      case .success(let reply): self.reply(id, ["status": reply.status, "body": reply.body])
      case .failure(let error): self.fail(id, error)
      }
    }
    jobs[id] = read.cancel
    read.post(address: address, body: body, budget: budget)
  }

  private func cancelJobs() { Array(jobs.values).forEach { $0() } }

  private func reply(_ id: Int, _ value: Any) { write(["id": id, "value": value]) }

  private func fail(_ id: Int, _ error: PairedLanFailure) { write(["id": id, "error": error.rawValue]) }

  private func write(_ message: [String: Any]) {
    guard let data = try? JSONSerialization.data(withJSONObject: message) else { return }
    FileHandle.standardOutput.write(data + Data([0x0a]))
  }
}

private let queue = DispatchQueue(label: "lucidity.paired-lan-helper")
private let helper = PairedLanHelper(queue: queue)
Thread.detachNewThread {
  while let line = readLine() { queue.async { helper.handle(line) } }
  // The app is gone. Exiting destroys every key.
  queue.async { exit(0) }
}
dispatchMain()
