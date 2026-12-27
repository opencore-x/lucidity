import CryptoKit
import Foundation
import Security

@main
struct IOSEnrollmentFixture {
  private final class FixtureKeys: PairedLanAppleKeys {
    var held: [UUID: Data] = [:]
    func prepare() throws -> PairedLanAppleIdentity.Prepared { fatalError("needs a Secure Enclave") }
    func sign(_ handle: UUID, message: Data) throws -> Data { fatalError("needs a Secure Enclave") }
    func publicKey(_ handle: UUID) throws -> Data {
      guard let key = held[handle] else { throw CocoaError(.featureUnsupported) }
      return key
    }
    func install(_ handle: UUID, client: Data, anchor: Data) throws -> Data { Data([1]) }
    func reference(_ handle: UUID, client: Data) -> Data? { held[handle] == nil ? nil : Data([1]) }
    func discard(_ handle: UUID) throws { held[handle] = nil }
  }

  static func main() {
    let directory = URL(fileURLWithPath: CommandLine.arguments[1])
    func der(_ name: String) -> Data { try! Data(contentsOf: directory.appendingPathComponent(name + ".der")) }
    let leaf = SecCertificateCreateWithData(nil, der("client") as CFData)!
    let raw = SecKeyCopyExternalRepresentation(SecCertificateCopyKey(leaf)!, nil)! as Data
    let publicKey = try! P256.Signing.PublicKey(x963Representation: raw).derRepresentation
    let scope = PairedLanAppleScope(accountId: "account", deviceId: "device", computerId: "computer", protocolVersion: 1)
    let now = Date()
    let time = Int(now.timeIntervalSince1970 * 1000)

    func json(client: String = "client", server: String = "host", anchor: String = "ca", hostname: String = "fixture.local",
              account: String = "account", id: String = "lease", issued: Int = time - 1000,
              expires: Int = time + 200_000) -> String {
      let value: [String: Any] = [
        "pair": ["peer": ["accountId": account, "deviceId": "device", "computerId": "computer", "protocol": 1]],
        "endpoint": ["hostname": hostname, "port": 1234],
        "client": der(client).base64EncodedString(), "server": der(server).base64EncodedString(),
        "anchor": der(anchor).base64EncodedString(),
        "lease": ["id": id, "issuedAt": issued, "expiresAt": expires],
      ]
      return String(data: try! JSONSerialization.data(withJSONObject: value), encoding: .utf8)!
    }
    func accepted(_ text: String, _ key: Data = publicKey) -> Bool {
      PairedLanAppleEnrollment(json: text, scope: scope, publicKey: key, now: now) != nil
    }
    precondition(accepted(json()))
    precondition(!accepted(json(), P256.Signing.PrivateKey().publicKey.derRepresentation), "certificate for another key")
    precondition(!accepted(json(anchor: "other")), "another anchor")
    precondition(!accepted(json(server: "client")), "server leaf without server use")
    precondition(!accepted(json(server: "other")), "server leaf from another issuer")
    precondition(!accepted(json(hostname: "different.local")), "server name")
    precondition(!accepted(json(account: "other")), "scope")
    precondition(!accepted(json(expires: time)), "expired lease")
    precondition(accepted(json(issued: time + 5000)), "a phone clock slightly behind")
    precondition(!accepted(json(issued: time + 61_000)), "lease from the future")
    precondition(accepted(json(issued: time - 1000, expires: time - 1000 + 86_400_000)), "a day")
    precondition(!accepted(json(issued: time - 1000, expires: time - 1000 + 86_400_001)), "lease over a day")
    precondition(!accepted("{}"))

    let keys = FixtureKeys()
    let lookup = PairedLanAppleEnrollmentLookup(now: { now })
    let enroller = PairedLanAppleEnroller(keys: keys, lookup: lookup, now: { now })
    let handle = UUID()
    let apply = { (revision: UInt64) in enroller.apply(revision: revision, handle: handle, enrollment: json(), scope: scope) }
    precondition(!apply(1), "no key held")
    keys.held[handle] = publicKey
    precondition(enroller.install(handle, enrollment: json(), scope: scope))
    precondition(!enroller.install(handle, enrollment: json(anchor: "other"), scope: scope))
    precondition(apply(2) && lookup.selection(scope: scope) != nil)
    let first = lookup.selection(scope: scope)!
    precondition(!apply(2) && lookup.isCurrent(first), "revisions only move forward")
    precondition(enroller.withdraw(revision: 4) && !lookup.isCurrent(first) && lookup.selection(scope: scope) == nil)
    precondition(!apply(3) && !apply(4) && lookup.selection(scope: scope) == nil, "stale apply after withdrawal")
    precondition(apply(5) && lookup.selection(scope: scope) != nil)
    precondition(try! enroller.discard(handle) && lookup.selection(scope: scope) == nil)
    precondition(!apply(6))

    var passed: UInt64 = 0
    let slept = PairedLanAppleEnrollmentLookup(now: { now }, elapsed: { PairedLanLeaseClock.now() + passed })
    let again = PairedLanAppleEnroller(keys: keys, lookup: slept, now: { now })
    keys.held[handle] = publicKey
    precondition(again.apply(revision: 1, handle: handle, enrollment: json(), scope: scope))
    let held = slept.selection(scope: scope)!
    // The date has not moved, as if it had been set back after more than the lease had passed.
    passed = 300 * 1_000_000_000
    precondition(!slept.isCurrent(held) && slept.selection(scope: scope) == nil, "set-back date")
  }
}
