import Foundation
import LocalAuthentication
import Security

/// What remains of a lease at the first look, counted on a clock that setting the date does not move.
enum PairedLanLeaseClock {
  private static let lock = NSLock()
  private static var deadlines: [String: UInt64] = [:]

  /// Nanoseconds, including time asleep.
  static func now() -> UInt64 { clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW) }

  static func deadline(lease: String, seconds: Double) -> UInt64 {
    lock.lock()
    defer { lock.unlock() }
    if let known = deadlines[lease] { return known }
    let value = now() + UInt64(seconds * 1_000_000_000)
    deadlines[lease] = value
    return value
  }
}

struct PairedLanAppleScope: Equatable {
  let accountId: String
  let deviceId: String
  let computerId: String
  let protocolVersion: Int

  var valid: Bool { !accountId.isEmpty && !deviceId.isEmpty && !computerId.isEmpty && protocolVersion > 0 }

  func matches(_ scope: [String: Any]?) -> Bool {
    guard let scope, scope.count == 4, let version = scope["protocol"] as? NSNumber,
          CFGetTypeID(version) != CFBooleanGetTypeID() else { return false }
    return scope["accountId"] as? String == accountId && scope["deviceId"] as? String == deviceId &&
      scope["computerId"] as? String == computerId && version == NSNumber(value: protocolVersion)
  }
}

final class PairedLanAppleRecord {
  let handle: String
  let scope: PairedLanAppleScope
  let hostname: String
  let port: UInt16
  let identityReference: Data
  let clientCertificate: SecCertificate
  let serverCertificate: SecCertificate
  let anchor: SecCertificate
  let expiresAt: Date
  let deadline: UInt64

  init(handle: String, scope: PairedLanAppleScope, hostname: String, port: UInt16, identityReference: Data,
       clientCertificate: SecCertificate, serverCertificate: SecCertificate, anchor: SecCertificate, expiresAt: Date,
       deadline: UInt64 = .max) {
    self.handle = handle
    self.scope = scope
    self.hostname = hostname
    self.port = port
    self.identityReference = identityReference
    self.clientCertificate = clientCertificate
    self.serverCertificate = serverCertificate
    self.anchor = anchor
    self.expiresAt = expiresAt
    self.deadline = deadline
  }

  func matchesBody(_ body: String) -> Bool {
    guard body.utf8.count <= 16 * 1024,
          let envelope = (try? JSONSerialization.jsonObject(with: Data(body.utf8))) as? [String: Any] else { return false }
    switch envelope["kind"] as? String {
    case "paired-lan-probe": return scope.matches(envelope["scope"] as? [String: Any])
    case "paired-lan-read":
      let binding = envelope["binding"] as? [String: Any]
      return scope.matches(binding?["scope"] as? [String: Any])
    default: return false
    }
  }
}

protocol PairedLanAppleIdentityStore {
  func identity(persistentReference: Data) -> SecIdentity?
}

struct PairedLanKeychainIdentityStore: PairedLanAppleIdentityStore {
  func identity(persistentReference: Data) -> SecIdentity? {
    let context = LAContext()
    context.interactionNotAllowed = true
    let query: [String: Any] = [
      kSecClass as String: kSecClassIdentity,
      kSecMatchItemList as String: [persistentReference],
      kSecReturnRef as String: true,
      kSecUseAuthenticationContext as String: context,
    ]
    var result: CFTypeRef?
    guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess, let result,
          CFGetTypeID(result) == SecIdentityGetTypeID() else { return nil }
    return (result as! SecIdentity)
  }
}

// Updated only by a native enrollment owner on the module queue. A revision
// also covers permission and active account/device changes.
final class PairedLanAppleEnrollmentLookup {
  private let store: PairedLanAppleIdentityStore
  private let now: () -> Date
  private let elapsed: () -> UInt64
  private var revision: UInt64?
  final class Selection {
    let record: PairedLanAppleRecord
    let validity: PairedLanCertificateValidity

    fileprivate init?(_ record: PairedLanAppleRecord) {
      guard let validity = PairedLanCertificateValidity(certificate: record.clientCertificate) else { return nil }
      self.record = record
      self.validity = validity
    }
  }

  private var activeSelection: Selection?

  init(store: PairedLanAppleIdentityStore = PairedLanKeychainIdentityStore(), now: @escaping () -> Date = Date.init,
       elapsed: @escaping () -> UInt64 = PairedLanLeaseClock.now) {
    self.store = store
    self.now = now
    self.elapsed = elapsed
  }

  @discardableResult
  func replace(revision: UInt64, active: PairedLanAppleScope?, localNetworkApproved: Bool,
               record: PairedLanAppleRecord?) -> Bool {
    if let previous = self.revision, revision <= previous { return false }
    self.revision = revision
    if let record, localNetworkApproved, active?.valid == true, record.scope == active {
      activeSelection = Selection(record)
    } else {
      activeSelection = nil
    }
    return true
  }

  /// Withdraws the enrollment that uses this key, whatever its revision.
  func retire(handle: String) -> Bool {
    guard activeSelection?.record.handle == handle else { return false }
    activeSelection = nil
    return true
  }

  func selection(handle: String, hostname: String) -> Selection? {
    guard let selected = activeSelection, isCurrent(selected), selected.record.handle == handle,
          selected.record.hostname == hostname,
          PairedLanCredential.validHostname(hostname), selected.record.port != 0, !selected.record.identityReference.isEmpty,
          handle.range(of: #"\A[A-Za-z0-9_-]{1,128}\z"#, options: .regularExpression) != nil else { return nil }
    return selected
  }

  func selection(scope: PairedLanAppleScope) -> Selection? {
    guard let record = activeSelection?.record, record.scope == scope else { return nil }
    return selection(handle: record.handle, hostname: record.hostname)
  }

  func selectionForEndpoint(hostname: String) -> Selection? {
    guard let record = activeSelection?.record else { return nil }
    return selection(handle: record.handle, hostname: hostname)
  }

  func isCurrent(_ selected: Selection) -> Bool {
    guard activeSelection === selected else { return false }
    let date = now()
    return selected.record.expiresAt > date && elapsed() < selected.record.deadline && selected.validity.contains(date)
  }

  func load(_ selected: Selection) -> PairedLanCredential? {
    let record = selected.record
    var leaf: SecCertificate?
    guard isCurrent(selected), let identity = store.identity(persistentReference: record.identityReference),
          SecIdentityCopyCertificate(identity, &leaf) == errSecSuccess, let leaf,
          SecCertificateCopyData(leaf) == SecCertificateCopyData(record.clientCertificate),
          isCurrent(selected) else { return nil }
    return PairedLanCredential(hostname: record.hostname, port: record.port, identity: identity,
      clientCertificate: record.clientCertificate, serverCertificate: record.serverCertificate,
      anchor: record.anchor, expiresAt: record.expiresAt)
  }
}
