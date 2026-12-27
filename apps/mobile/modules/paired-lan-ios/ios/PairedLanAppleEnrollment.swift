import CryptoKit
import Foundation
import Security

/// Key custody used by the enrollment bridge. Tests substitute software keys.
protocol PairedLanAppleKeys {
  func prepare() throws -> PairedLanAppleIdentity.Prepared
  func sign(_ handle: UUID, message: Data) throws -> Data
  func publicKey(_ handle: UUID) throws -> Data
  func install(_ handle: UUID, client: Data, anchor: Data) throws -> Data
  func reference(_ handle: UUID, client: Data) -> Data?
  func discard(_ handle: UUID) throws
}

extension PairedLanAppleIdentity: PairedLanAppleKeys {}

/// An enrollment the native side has checked itself. Nothing JS says about the certificates is trusted.
struct PairedLanAppleEnrollment {
  // Kept equal to PAIRED_LAN_LEASE_MS and PAIRED_LAN_CLOCK_SKEW_MS in @lucidity/shared.
  private static let lease = 86_400_000.0
  private static let skew = 60_000.0

  let hostname: String
  let port: UInt16
  let client: Data
  let anchorData: Data
  let clientCertificate: SecCertificate
  let serverCertificate: SecCertificate
  let anchor: SecCertificate
  let expiresAt: Date
  let deadline: UInt64

  init?(json: String, scope: PairedLanAppleScope, publicKey: Data, now: Date) {
    guard json.utf8.count <= 32 * 1024, scope.valid,
          let root = (try? JSONSerialization.jsonObject(with: Data(json.utf8))) as? [String: Any],
          let pair = root["pair"] as? [String: Any], scope.matches(pair["peer"] as? [String: Any]),
          let endpoint = root["endpoint"] as? [String: Any], let hostname = endpoint["hostname"] as? String,
          PairedLanCredential.validHostname(hostname), let port = endpoint["port"] as? Int, (1...65535).contains(port),
          let lease = root["lease"] as? [String: Any], let id = lease["id"] as? String,
          let issued = lease["issuedAt"] as? Double, let expires = lease["expiresAt"] as? Double else { return nil }
    let time = now.timeIntervalSince1970 * 1000
    guard issued <= time + Self.skew, expires > time, expires > issued, expires - issued <= Self.lease else { return nil }
    let deadline = PairedLanLeaseClock.deadline(lease: "\(id):\(expires)",
      seconds: min(expires - time, expires - issued) / 1000)
    guard PairedLanLeaseClock.now() < deadline else { return nil }
    func certificate(_ key: String) -> (Data, SecCertificate)? {
      guard let encoded = root[key] as? String, let data = Data(base64Encoded: encoded), (1...6144).contains(data.count),
            let value = SecCertificateCreateWithData(nil, data as CFData),
            PairedLanCertificateValidity(certificate: value)?.contains(now) == true else { return nil }
      return (data, value)
    }
    guard let client = certificate("client"), let server = certificate("server"), let anchor = certificate("anchor"),
          let leafKey = SecCertificateCopyKey(client.1),
          let raw = SecKeyCopyExternalRepresentation(leafKey, nil),
          (try? P256.Signing.PublicKey(x963Representation: raw as Data).derRepresentation) == publicKey,
          Self.trusted(client.1, anchor: anchor.1, policy: SecPolicyCreateSSL(false, nil), now: now),
          Self.trusted(server.1, anchor: anchor.1, policy: SecPolicyCreateSSL(true, hostname as CFString), now: now)
    else { return nil }
    self.hostname = hostname
    self.port = UInt16(port)
    self.client = client.0
    self.anchorData = anchor.0
    self.clientCertificate = client.1
    self.serverCertificate = server.1
    self.anchor = anchor.1
    self.expiresAt = Date(timeIntervalSince1970: expires / 1000)
    self.deadline = deadline
  }

  private static func trusted(_ leaf: SecCertificate, anchor: SecCertificate, policy: SecPolicy, now: Date) -> Bool {
    var trust: SecTrust?
    guard SecTrustCreateWithCertificates(leaf, policy, &trust) == errSecSuccess, let trust,
          SecTrustSetAnchorCertificates(trust, [anchor] as CFArray) == errSecSuccess,
          SecTrustSetAnchorCertificatesOnly(trust, true) == errSecSuccess,
          SecTrustSetNetworkFetchAllowed(trust, false) == errSecSuccess,
          SecTrustSetVerifyDate(trust, now as CFDate) == errSecSuccess else { return false }
    return SecTrustEvaluateWithError(trust, nil)
  }
}

/// The one owner of the selector's enrollment. Call it on the module queue.
final class PairedLanAppleEnroller {
  private let keys: PairedLanAppleKeys
  private let lookup: PairedLanAppleEnrollmentLookup
  private let now: () -> Date

  init(keys: PairedLanAppleKeys, lookup: PairedLanAppleEnrollmentLookup, now: @escaping () -> Date = Date.init) {
    self.keys = keys
    self.lookup = lookup
    self.now = now
  }

  func prepare() throws -> PairedLanAppleIdentity.Prepared { try keys.prepare() }
  func sign(_ handle: UUID, message: Data) throws -> Data { try keys.sign(handle, message: message) }

  private func checked(_ handle: UUID, _ json: String, _ scope: PairedLanAppleScope) -> PairedLanAppleEnrollment? {
    guard let publicKey = try? keys.publicKey(handle) else { return nil }
    return PairedLanAppleEnrollment(json: json, scope: scope, publicKey: publicKey, now: now())
  }

  func install(_ handle: UUID, enrollment json: String, scope: PairedLanAppleScope) -> Bool {
    guard let checked = checked(handle, json, scope) else { return false }
    return (try? keys.install(handle, client: checked.client, anchor: checked.anchorData)) != nil
  }

  func matches(_ handle: UUID, enrollment json: String, scope: PairedLanAppleScope) -> Bool {
    guard let checked = checked(handle, json, scope) else { return false }
    return keys.reference(handle, client: checked.client) != nil
  }

  /// False when the enrollment fails a check or the revision is not newer than the last one.
  func apply(revision: UInt64, handle: UUID, enrollment json: String, scope: PairedLanAppleScope) -> Bool {
    guard let checked = checked(handle, json, scope),
          let reference = keys.reference(handle, client: checked.client) else { return false }
    let record = PairedLanAppleRecord(handle: handle.uuidString, scope: scope, hostname: checked.hostname,
      port: checked.port, identityReference: reference, clientCertificate: checked.clientCertificate,
      serverCertificate: checked.serverCertificate, anchor: checked.anchor, expiresAt: checked.expiresAt,
      deadline: checked.deadline)
    // The system asks for local network access at the first discovery.
    return lookup.replace(revision: revision, active: scope, localNetworkApproved: true, record: record)
  }

  func withdraw(revision: UInt64) -> Bool {
    lookup.replace(revision: revision, active: nil, localNetworkApproved: false, record: nil)
  }

  /// True when the discarded key was the one in use.
  func discard(_ handle: UUID) throws -> Bool {
    let retired = lookup.retire(handle: handle.uuidString)
    try keys.discard(handle)
    return retired
  }
}
