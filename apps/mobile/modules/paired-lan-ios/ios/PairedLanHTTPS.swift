import Foundation
import Network
import Security

enum PairedLanFailure: String, Error {
  case denied = "LAN_DENIED"
  case permissionDenied = "LAN_PERMISSION_DENIED"
  case failed = "LAN_FAILED"
  case unreachable = "LAN_UNREACHABLE"
}

final class PairedLanCredential {
  let hostname: String
  let port: UInt16
  let identity: SecIdentity
  let clientCertificate: SecCertificate
  let serverCertificate: SecCertificate
  let anchor: SecCertificate
  let expiresAt: Date

  init(hostname: String, port: UInt16, identity: SecIdentity, clientCertificate: SecCertificate,
       serverCertificate: SecCertificate, anchor: SecCertificate, expiresAt: Date) {
    self.hostname = hostname
    self.port = port
    self.identity = identity
    self.clientCertificate = clientCertificate
    self.serverCertificate = serverCertificate
    self.anchor = anchor
    self.expiresAt = expiresAt
  }

  var valid: Bool { expiresAt > Date() }

  static func validHostname(_ hostname: String) -> Bool {
    hostname.range(of: #"\A[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.local\z"#, options: .regularExpression) != nil
  }

  static func privateAddress(_ value: String) -> IPv4Address? {
    guard let address = IPv4Address(value) else { return nil }
    let parts = Array(address.rawValue)
    guard parts.map({ String($0) }).joined(separator: ".") == value else { return nil }
    let a = parts[0], b = parts[1]
    return a == 10 || a == 127 || (a == 192 && b == 168) ||
      (a == 172 && (16...31).contains(b)) || (a == 169 && b == 254) ? address : nil
  }
}

/// What this transport may carry, and the one path each kind is posted to.
struct PairedLanEnvelope {
  static let maxRead = 16 * 1024
  static let maxWrite = 256 * 1024

  /// A send or a receipt. For these `denied` always means the peer's refusal, so nothing
  /// that only happened on this device may report it.
  let writes: Bool
  let scope: [String: Any]?
  var path: String { writes ? "/v1/paired-writes" : "/v1/paired-reads" }

  init?(_ data: Data) {
    guard (1...Self.maxWrite).contains(data.count),
          let envelope = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return nil }
    let bound = (envelope["binding"] as? [String: Any])?["scope"] as? [String: Any]
    switch envelope["kind"] as? String {
    case "paired-lan-probe":
      writes = false
      scope = envelope["scope"] as? [String: Any]
    case "paired-lan-read":
      guard let request = envelope["request"] as? [String: Any],
            request["kind"] as? String == "getConfig" || request["kind"] as? String == "discoverWorkspaces" ||
              (request["kind"] as? String == "workspaces" &&
              (request["command"] as? [String: Any])?["action"] as? String == "history") else { return nil }
      writes = false
      scope = bound
    case "paired-lan-send", "paired-lan-receipt":
      guard envelope["message"] is [String: Any] else { return nil }
      writes = true
      scope = bound
    default:
      return nil
    }
    guard writes || data.count <= Self.maxRead else { return nil }
  }

  /// The code for a request this device would not make.
  static func localFailure(_ body: String) -> PairedLanFailure {
    PairedLanEnvelope(Data(body.utf8))?.writes == true ? .failed : .denied
  }
}

// The framer runs directly above TCP and below TLS. Its callback can run on
// a Network.framework queue before any connection state update is delivered.
private final class PairedLanTCPPhase: NSObject {
  private let lock = NSLock()
  private let deadline: DispatchTime
  private var startedTLS = false

  init(deadline: DispatchTime) { self.deadline = deadline }

  var connected: Bool {
    lock.lock()
    defer { lock.unlock() }
    return startedTLS
  }

  func startTLS() -> Bool {
    lock.lock()
    defer { lock.unlock() }
    // Do not restart TLS if the framework tries a second establishment.
    guard !startedTLS, DispatchTime.now() < deadline else { return false }
    startedTLS = true
    return true
  }
}

private final class PairedLanTCPFramer: NWProtocolFramerImplementation {
  static let label = "Paired LAN TCP"
  static let definition = NWProtocolFramer.Definition(implementation: PairedLanTCPFramer.self)
  static let phase = "phase"

  init(framer: NWProtocolFramer.Instance) {}

  func start(framer: NWProtocolFramer.Instance) -> NWProtocolFramer.StartResult {
    guard let phase = framer.options[Self.phase] as? PairedLanTCPPhase, phase.startTLS() else {
      framer.markFailed(error: .posix(.ECANCELED))
      return .willMarkReady
    }
    framer.passThroughInput()
    framer.passThroughOutput()
    return .ready
  }

  func handleInput(framer: NWProtocolFramer.Instance) -> Int { 0 }
  func handleOutput(framer: NWProtocolFramer.Instance, message: NWProtocolFramer.Message,
                    messageLength: Int, isComplete: Bool) {}
  func wakeup(framer: NWProtocolFramer.Instance) {}
  func stop(framer: NWProtocolFramer.Instance) -> Bool { true }
  func cleanup(framer: NWProtocolFramer.Instance) {}
}

final class PairedLanHTTPS {
  typealias Reply = (status: Int, body: String)
  private static let maxHeader = 8192
  private static let maxReply = 16 * 1024 * 1024
  private let queue: DispatchQueue
  private let credential: PairedLanCredential
  private let current: () -> Bool
  private var completion: ((Result<Reply, PairedLanFailure>) -> Void)?
  private var connection: NWConnection?
  private var peerVerified = false
  private var clientProvided = false
  private var sent = false
  private var writes = false
  private var received = Data()
  private var header: (status: Int, length: Int)?

  init(queue: DispatchQueue, credential: PairedLanCredential, current: @escaping () -> Bool,
       completion: @escaping (Result<Reply, PairedLanFailure>) -> Void) {
    self.queue = queue
    self.credential = credential
    self.current = current
    self.completion = completion
  }

  // All operation entry points and completion callbacks run on queue.
  func post(address: String, body: String, budget: Int) {
    guard completion != nil else { return }
    let bytes = Data(body.utf8)
    let envelope = PairedLanEnvelope(bytes)
    writes = envelope?.writes == true
    var leaf: SecCertificate?
    guard authorized, let envelope, PairedLanCredential.validHostname(credential.hostname),
          let ip = PairedLanCredential.privateAddress(address), credential.port > 0,
          (1...800).contains(budget),
          SecIdentityCopyCertificate(credential.identity, &leaf) == errSecSuccess,
          let leaf, SecCertificateCopyData(leaf) == SecCertificateCopyData(credential.clientCertificate),
          let identity = sec_identity_create(credential.identity) else {
      finish(.failure(writes ? .failed : .denied))
      return
    }

    let tls = NWProtocolTLS.Options()
    let security = tls.securityProtocolOptions
    sec_protocol_options_set_min_tls_protocol_version(security, .TLSv13)
    sec_protocol_options_set_tls_resumption_enabled(security, false)
    sec_protocol_options_set_tls_tickets_enabled(security, false)
    sec_protocol_options_set_tls_false_start_enabled(security, false)
    sec_protocol_options_set_tls_server_name(security, credential.hostname)
    sec_protocol_options_set_verify_block(security, { [weak self] _, wrapped, complete in
      guard let self, self.authorized else { complete(false); return }
      self.peerVerified = self.verify(sec_trust_copy_ref(wrapped).takeRetainedValue())
      complete(self.peerVerified)
    }, queue)
    // TLS must ask for the enrolled identity. Without a challenge there is
    // no mutual TLS, even if the pinned server certificate was valid.
    sec_protocol_options_set_challenge_block(security, { [weak self] _, complete in
      guard let self, self.authorized, self.peerVerified else { complete(nil); return }
      self.clientProvided = true
      complete(identity)
    }, queue)

    let deadline = DispatchTime.now() + .milliseconds(budget)
    let phase = PairedLanTCPPhase(deadline: deadline)
    let framer = NWProtocolFramer.Options(definition: PairedLanTCPFramer.definition)
    framer[PairedLanTCPFramer.phase] = phase
    let parameters = NWParameters(tls: tls, tcp: NWProtocolTCP.Options())
    parameters.defaultProtocolStack.applicationProtocols.append(framer)
    parameters.preferNoProxies = true
    parameters.prohibitedInterfaceTypes = [.cellular]

    let connection = NWConnection(to: .hostPort(host: .ipv4(ip), port: NWEndpoint.Port(rawValue: credential.port)!),
                                  using: parameters)
    self.connection = connection
    connection.stateUpdateHandler = { [weak self] state in
      guard let self, self.completion != nil else { return }
      guard self.authorized else { self.finish(.failure(.denied)); return }
      switch state {
      case .ready:
        guard phase.connected, self.peerVerified, self.clientProvided else {
          self.finish(.failure(.denied))
          return
        }
        if !self.sent { self.send(bytes, to: envelope.path) }
      case .waiting(let error), .failed(let error):
        if !phase.connected, let path = self.connection?.currentPath, path.status == .unsatisfied,
           path.unsatisfiedReason == .localNetworkDenied {
          self.finish(.failure(.permissionDenied))
          return
        }
        let failure = Self.classify(error, afterTCP: phase.connected)
        // The handshake stopped on this device's side, so the peer has refused nothing.
        self.finish(.failure(failure == .denied && self.clientProvided && !self.keySigns ? .unreachable : failure))
      case .cancelled: self.finish(.failure(.failed))
      default: break
      }
    }
    queue.asyncAfter(deadline: deadline) { [weak self] in
      // Without a positive transport error a timer alone cannot prove
      // unreachability. Stop the attempt without offering relay fallback.
      if !phase.connected { self?.finish(.failure(.failed)) }
    }
    queue.asyncAfter(deadline: .now() + .seconds(6)) { [weak self] in self?.finish(.failure(.failed)) }
    connection.start(queue: queue)
  }

  func cancel() { finish(.failure(.failed)) }

  private var authorized: Bool { completion != nil && credential.valid && current() }

  /// A locked device still holds the enrolled key but will not sign with it.
  private var keySigns: Bool {
    var key: SecKey?
    guard SecIdentityCopyPrivateKey(credential.identity, &key) == errSecSuccess, let key else { return false }
    return SecKeyCreateSignature(key, .ecdsaSignatureMessageX962SHA256, Data([0]) as CFData, nil) != nil
  }

  private func verify(_ trust: SecTrust) -> Bool {
    guard SecTrustSetNetworkFetchAllowed(trust, false) == errSecSuccess,
          SecTrustSetPolicies(trust, SecPolicyCreateSSL(true, credential.hostname as CFString)) == errSecSuccess,
          SecTrustSetAnchorCertificates(trust, [credential.anchor] as CFArray) == errSecSuccess,
          SecTrustSetAnchorCertificatesOnly(trust, true) == errSecSuccess,
          SecTrustEvaluateWithError(trust, nil),
          let leaf = (SecTrustCopyCertificateChain(trust) as? [SecCertificate])?.first else { return false }
    return SecCertificateCopyData(leaf) == SecCertificateCopyData(credential.serverCertificate)
  }

  private static func classify(_ error: NWError, afterTCP: Bool) -> PairedLanFailure {
    if case .tls = error { return .denied }
    if !afterTCP, case .posix(let code) = error,
       [.ECONNREFUSED, .ENETUNREACH, .EHOSTUNREACH].contains(code) { return .unreachable }
    return .failed
  }

  private func send(_ bytes: Data, to path: String) {
    sent = true
    let headers = "POST \(path) HTTP/1.1\r\nHost: \(credential.hostname):\(credential.port)\r\n" +
      "Content-Type: application/json\r\nContent-Length: \(bytes.count)\r\nConnection: close\r\n\r\n"
    connection?.send(content: Data(headers.utf8) + bytes, completion: .contentProcessed { [weak self] error in
      if error != nil { self?.finish(.failure(.failed)) } else { self?.receive() }
    })
  }

  private func receive() {
    connection?.receive(minimumIncompleteLength: 1, maximumLength: 8192) { [weak self] data, _, complete, error in
      guard let self, self.completion != nil else { return }
      guard self.authorized else { self.finish(.failure(.denied)); return }
      if let data {
        self.received.append(data)
        if self.parse() { return }
      }
      if complete || error != nil { self.finish(.failure(.failed)) } else { self.receive() }
    }
  }

  private func parse() -> Bool {
    if header == nil {
      guard let end = received.range(of: Data("\r\n\r\n".utf8)) else {
        if received.count < Self.maxHeader { return false }
        finish(.failure(.failed))
        return true
      }
      guard end.upperBound <= Self.maxHeader,
            let text = String(data: received[..<end.lowerBound], encoding: .ascii),
            let parsed = Self.parseHeader(text) else {
        finish(.failure(.failed))
        return true
      }
      header = parsed
      received = Data(received[end.upperBound...])
    }
    guard let header else { return false }
    if header.status != 200 { finish(.success((header.status, ""))); return true }
    if received.count < header.length { return false }
    guard received.count == header.length, let body = String(data: received, encoding: .utf8) else {
      finish(.failure(.failed))
      return true
    }
    finish(.success((header.status, body)))
    return true
  }

  private static func parseHeader(_ text: String) -> (status: Int, length: Int)? {
    let lines = text.components(separatedBy: "\r\n")
    guard let first = lines.first, first.hasPrefix("HTTP/1.1 "),
          let word = first.split(separator: " ").dropFirst().first, word.count == 3,
          let status = Int(word), (200...599).contains(status) else { return nil }
    var length: Int?
    for line in lines.dropFirst() {
      guard let colon = line.firstIndex(of: ":"), colon != line.startIndex else { return nil }
      let name = line[..<colon].lowercased()
      if name == "transfer-encoding" || name == "content-encoding" { return nil }
      if name == "content-length" {
        let value = line[line.index(after: colon)...].trimmingCharacters(in: .whitespaces)
        guard length == nil, value.count <= 8, !value.isEmpty,
              value.utf8.allSatisfy({ (48...57).contains($0) }),
              let size = Int(value), size <= maxReply else { return nil }
        length = size
      }
    }
    return length.map { (status, $0) }
  }

  private func finish(_ result: Result<Reply, PairedLanFailure>) {
    guard let completion else { return }
    // Losing the lease or the selection is this device's doing. A request already sent may have arrived.
    let result = authorized ? result : .failure(writes ? .failed : .denied)
    self.completion = nil
    connection?.cancel()
    connection = nil
    completion(result)
  }
}
