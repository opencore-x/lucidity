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
                               root: SecCertificate, expirySignaled: @escaping () -> Bool)
    -> (credential: PairedLanCredential, current: () -> Bool) {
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
    let notBefore = SecCertificateCopyNotValidBeforeDate(leaf)! as Date
    let notAfter = SecCertificateCopyNotValidAfterDate(leaf)! as Date
    let lookup = PairedLanAppleEnrollmentLookup(store: store, now: {
      expirySignaled() ? notAfter.addingTimeInterval(1) : now
    })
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
    precondition(lookup.selection(scope: scope) === first && lookup.selectionForEndpoint(hostname: "fixture.local") === first)
    precondition(lookup.selection(scope: otherDevice) == nil && lookup.selection(scope: otherAccount) == nil)
    precondition(lookup.selectionForEndpoint(hostname: "other.local") == nil)
    precondition(lookup.load(first) != nil)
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
    precondition(trusted.matchesBody(#"{"kind":"paired-lan-read","request":{"kind":"discoverWorkspaces"},"binding":{"scope":{"accountId":"account","deviceId":"device","computerId":"computer","protocol":1}}}"#))
    precondition(!trusted.matchesBody(#"{"kind":"paired-lan-read","request":{"kind":"setConfig"},"binding":{"scope":{"accountId":"account","deviceId":"device","computerId":"computer","protocol":1}}}"#))
    for kind in ["paired-lan-send", "paired-lan-receipt"] {
      let write = { (device: String, padding: Int) in
        #"{"kind":""# + kind + #"","message":{},"binding":{"scope":{"accountId":"account","deviceId":""# + device +
          #"","computerId":"computer","protocol":1}}}"# + String(repeating: " ", count: padding)
      }
      precondition(trusted.matchesBody(write("device", 64 * 1024)) && !trusted.matchesBody(write("other", 0)))
      precondition(!trusted.matchesBody(write("device", 256 * 1024)))
    }

    let der = SecCertificateCopyData(leaf) as Data
    let legacy = PairedLanCertificateValidity(der: der)!
    precondition(legacy.notBefore == notBefore && legacy.notAfter == notAfter)
    precondition(PairedLanCertificateValidity(der: der.dropLast()) == nil)
    let longer = PairedLanAppleRecord(handle: "handle", scope: scope, hostname: "fixture.local", port: 1234,
      identityReference: Data([1, 2, 3]), clientCertificate: leaf, serverCertificate: peer, anchor: root,
      expiresAt: notAfter.addingTimeInterval(120))
    lookup.replace(revision: 8, active: scope, localNetworkApproved: true, record: longer)
    now = notBefore.addingTimeInterval(-1)
    precondition(select() == nil, "not-yet-valid local certificate was selectable")
    now = notAfter.addingTimeInterval(-1)
    let pending = select()!
    precondition(lookup.load(pending) != nil)
    now = notAfter.addingTimeInterval(1)
    precondition(select() == nil && !lookup.isCurrent(pending) && lookup.load(pending) == nil,
      "certificate expiry left a pending operation authorized")

    now = Date()
    let live = select()!
    return (lookup.load(live)!, { lookup.isCurrent(live) })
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
    var identity = value as! SecIdentity
    // Stands in for a locked screen: the enrolled identity is held, and its key cannot sign.
    if args[5].hasPrefix("locked") {
      let leaf = try certificate("client")
      guard let key = SecCertificateCopyKey(leaf), let unsigning = SecIdentityCreate(nil, leaf, key)
      else { throw PairedLanFailure.failed }
      identity = unsigning
    }
    let peer = try certificate(args[4])
    let root = try certificate("ca")
    let enrolled = enrolled(identity: identity, leaf: try certificate("client"), peer: peer, root: root) {
      FileManager.default.fileExists(atPath: dir.appendingPathComponent("certificate-expired").path)
    }
    let fixture = PairedLanCredential(hostname: args[3], port: UInt16(args[2])!,
      identity: enrolled.credential.identity,
      clientCertificate: args[5] == "wrong-client" ? try certificate("host") : enrolled.credential.clientCertificate,
      serverCertificate: enrolled.credential.serverCertificate, anchor: enrolled.credential.anchor,
      expiresAt: Date().addingTimeInterval(args[5] == "expired" ? -1 : 20))

    let body = args.count > 6 ? String(decoding: try data(args[6]), as: UTF8.self) : "{\"kind\":\"paired-lan-probe\"}"
    let done = DispatchSemaphore(value: 0)
    let queue = DispatchQueue(label: "fixture")
    let request = PairedLanHTTPS(queue: queue, credential: fixture, current: {
      enrolled.current() && !FileManager.default.fileExists(atPath: dir.appendingPathComponent("withdrawn").path)
    }) { result in
      switch result {
      case .success(let reply): print("\(reply.status) \(reply.body)")
      case .failure(let error): print(error.rawValue)
      }
      done.signal()
    }
    queue.async {
      request.post(address: "127.0.0.1", body: body, budget: 250)
      if args[5] == "cancel" { queue.asyncAfter(deadline: .now() + .milliseconds(500)) { request.cancel() } }
    }
    if done.wait(timeout: .now() + .seconds(8)) != .success { exit(1) }
  }
}
