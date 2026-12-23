import Foundation
import Security

@main
struct IOSLoopbackFixture {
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
    let fixture = PairedLanCredential(hostname: args[3], port: UInt16(args[2])!,
      identity: identity, clientCertificate: try certificate(args[5] == "wrong-client" ? "host" : "client"),
      serverCertificate: try certificate(args[4]), anchor: try certificate("ca"),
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
