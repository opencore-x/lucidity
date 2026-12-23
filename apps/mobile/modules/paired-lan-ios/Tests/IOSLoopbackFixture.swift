import Foundation
import Security

@main
struct IOSLoopbackFixture {
  private final class FixtureStore: PairedLanAppleIdentityStore {
    var stored: SecIdentity?
    var calls = 0

    func identity(persistentReference: Data) -> SecIdentity? {
      precondition(persistentReference == Data([1, 2, 3]))
      calls += 1
      return stored
    }
  }

  private static func enrolled(identity: SecIdentity, leaf: SecCertificate, peer: SecCertificate,
                               root: SecCertificate) -> PairedLanCredential {
    let store = FixtureStore()
    store.stored = identity
    var now = Date()
    let expiry = now.addingTimeInterval(20)
    let scope = PairedLanAppleScope(accountId: "account", deviceId: "device", computerId: "computer", protocolVersion: 1)
    let otherDevice = PairedLanAppleScope(accountId: "account", deviceId: "other", computerId: "computer", protocolVersion: 1)
    let otherAccount = PairedLanAppleScope(accountId: "other", deviceId: "device", computerId: "computer", protocolVersion: 1)
    func record(_ cert: SecCertificate) -> PairedLanAppleRecord {
      PairedLanAppleRecord(handle: "handle", scope: scope, hostname: "fixture.local", port: 1234,
        identityReference: Data([1, 2, 3]), clientCertificate: cert, serverCertificate: peer, anchor: root, expiresAt: expiry)
    }
    let trusted = record(leaf)
    let lookup = PairedLanAppleEnrollmentLookup(store: store, now: { now })
    let select = { lookup.selection(handle: "handle", hostname: "fixture.local") }
    precondition(select() == nil && store.calls == 0)
    lookup.replace(revision: 1, active: scope, localNetworkApproved: false, record: trusted)
    precondition(select() == nil)
    lookup.replace(revision: 2, active: otherDevice, localNetworkApproved: true, record: trusted)
    precondition(select() == nil)
    lookup.replace(revision: 3, active: otherAccount, localNetworkApproved: true, record: trusted)
    precondition(select() == nil)
    lookup.replace(revision: 4, active: scope, localNetworkApproved: true, record: trusted)
    precondition(lookup.selection(handle: "other", hostname: "fixture.local") == nil)
    precondition(lookup.selection(handle: "handle", hostname: "other.local") == nil)
    let first = select()!
    let credential = lookup.load(first)!
    store.stored = nil
    precondition(lookup.load(first) == nil)
    store.stored = identity
    lookup.replace(revision: 5, active: scope, localNetworkApproved: true, record: record(peer))
    precondition(!lookup.isCurrent(first) && lookup.load(first) == nil && lookup.load(select()!) == nil)
    lookup.replace(revision: 6, active: scope, localNetworkApproved: false, record: nil)
    precondition(!lookup.replace(revision: 5, active: scope, localNetworkApproved: true, record: trusted))
    precondition(select() == nil)
    lookup.replace(revision: 7, active: scope, localNetworkApproved: true, record: trusted)
    precondition(!lookup.isCurrent(first))
    let second = select()!
    now = expiry
    precondition(!lookup.isCurrent(second) && lookup.load(second) == nil)
    precondition(trusted.matchesBody(#"{"kind":"paired-lan-probe","scope":{"accountId":"account","deviceId":"device","computerId":"computer","protocol":1}}"#))
    precondition(!trusted.matchesBody(#"{"kind":"paired-lan-read","binding":{"scope":{"accountId":"account","deviceId":"other","computerId":"computer","protocol":1}}}"#))
    return credential
  }

  static func main() throws {
    let args = CommandLine.arguments
    let dir = URL(fileURLWithPath: args[1])
    func data(_ name: String) throws -> Data { try Data(contentsOf: dir.appendingPathComponent(name)) }
    func certificate(_ name: String) throws -> SecCertificate {
      guard let cert = SecCertificateCreateWithData(nil, try data(name + ".der") as CFData) else {
        throw PairedLanFailure.failed
      }
      return cert
    }

    // The fixture imports only ephemeral PKCS#12 data in memory.
    var imported: CFArray?
    let options = [kSecImportExportPassphrase as String: "fixture", kSecImportToMemoryOnly as String: true] as [String: Any]
    guard SecPKCS12Import(try data("client.p12") as CFData, options as CFDictionary, &imported) == errSecSuccess,
          let item = (imported as? [[String: Any]])?.first,
          let value = item[kSecImportItemIdentity as String],
          CFGetTypeID(value as CFTypeRef) == SecIdentityGetTypeID() else { throw PairedLanFailure.failed }
    let identity = value as! SecIdentity
    let peer = try certificate(args[4])
    let root = try certificate("ca")
    let enrolled = enrolled(identity: identity, leaf: try certificate("client"), peer: peer, root: root)
    let fixture = PairedLanCredential(hostname: args[3], port: UInt16(args[2])!,
      identity: enrolled.identity, clientCertificate: args[5] == "wrong-client" ? try certificate("host") : enrolled.clientCertificate,
      serverCertificate: enrolled.serverCertificate, anchor: enrolled.anchor,
      expiresAt: Date().addingTimeInterval(args[5] == "expired" ? -1 : 20))

    let done = DispatchSemaphore(value: 0)
    let queue = DispatchQueue(label: "fixture")
    let request = PairedLanHTTPS(queue: queue, credential: fixture, current: {
      !FileManager.default.fileExists(atPath: dir.appendingPathComponent("withdrawn").path)
    }) { result in
      switch result {
      case .success(let reply): print("\(reply.status) \(reply.body)")
      case .failure(let error): print(error.rawValue)
      }
      done.signal()
    }
    queue.async {
      request.post(address: "127.0.0.1", body: "{\"kind\":\"paired-lan-probe\"}", budget: 250)
      if args[5] == "cancel" { queue.asyncAfter(deadline: .now() + .milliseconds(500)) { request.cancel() } }
    }
    if done.wait(timeout: .now() + .seconds(8)) != .success { exit(1) }
  }
}
