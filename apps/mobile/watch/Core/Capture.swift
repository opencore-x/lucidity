import Foundation

struct WatchCredential: Codable, Equatable {
  let id: String
  let token: String
  let userId: String
  let sessionId: String
  let apiURL: String
  let expiresAt: Double

  var isValid: Bool {
    guard UUID(uuidString: id) != nil, !userId.isEmpty, !sessionId.isEmpty,
      token.range(of: "^luc_wc_[a-f0-9]{64}$", options: .regularExpression) != nil,
      let url = URL(string: apiURL), url.scheme == "https", url.host != nil,
      url.user == nil, url.password == nil, url.query == nil, url.fragment == nil
    else { return false }
    return expiresAt > Date().timeIntervalSince1970 * 1000
  }
}

struct CaptureReceipt: Codable, Equatable {
  let captureId: String
  let state: String
  let transcript: String?
  let result: String?
  let message: String?
  let updatedAt: String
  var terminal: Bool { ["done", "failed", "uncertain"].contains(state) }
  var valid: Bool {
    UUID(uuidString: captureId) != nil && ["queued", "transcribing", "acting", "done", "failed", "uncertain"].contains(state)
      && (transcript?.count ?? 0) <= 8000 && (result?.count ?? 0) <= 4000
  }
}

struct WatchCapture: Codable, Identifiable, Equatable {
  let id: String
  let credentialId: String
  let userId: String
  let createdAt: Date
  var accepted = false
  var receipt: CaptureReceipt?
  var message: String?
  var blocked = false

  var title: String {
    switch receipt?.state {
    case "done": return "Done"
    case "failed": return "Couldn’t transcribe"
    case "uncertain": return "Check Lucidity"
    case "acting": return "Working…"
    case "transcribing": return "Transcribing…"
    default: return accepted ? "On your computer" : "Queued on Watch"
    }
  }
}

/// Capture IDs and their issuing credential never change on retry or account switch.
final class CaptureOutbox {
  static let maxBytes = 2 * 1024 * 1024
  let directory: URL
  private(set) var captures: [WatchCapture]
  init(directory: URL) throws {
    self.directory = directory
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    let index = directory.appendingPathComponent("captures.json")
    if FileManager.default.fileExists(atPath: index.path) {
      captures = try JSONDecoder().decode([WatchCapture].self, from: Data(contentsOf: index))
      guard captures.allSatisfy({ UUID(uuidString: $0.id) != nil && UUID(uuidString: $0.credentialId) != nil }) else {
        throw CocoaError(.fileReadCorruptFile)
      }
    } else { captures = [] }
  }
  private func persist(_ next: [WatchCapture]) throws {
    try JSONEncoder().encode(next).write(to: directory.appendingPathComponent("captures.json"), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    captures = next
  }
  func audioURL(_ id: String) -> URL { directory.appendingPathComponent("\(id).m4a") }
  func uploadURL(_ id: String) -> URL { directory.appendingPathComponent("\(id).upload.json") }
  func enqueue(recording: URL, credential: WatchCredential) throws -> WatchCapture {
    guard credential.isValid, captures.filter({ $0.userId == credential.userId && $0.receipt?.terminal != true }).count < 20 else { throw CocoaError(.fileWriteOutOfSpace) }
    let bytes = try Data(contentsOf: recording)
    guard !bytes.isEmpty, bytes.count <= Self.maxBytes else { throw CocoaError(.fileReadTooLarge) }
    let capture = WatchCapture(id: UUID().uuidString.lowercased(), credentialId: credential.id, userId: credential.userId, createdAt: Date())
    try bytes.write(to: audioURL(capture.id), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    try persist([capture] + captures)
    return capture
  }
  func update(_ capture: WatchCapture) throws {
    guard captures.contains(where: { $0.id == capture.id && $0.credentialId == capture.credentialId }) else { return }
    try persist(captures.map { $0.id == capture.id ? capture : $0 })
    if capture.receipt?.terminal == true {
      try? FileManager.default.removeItem(at: audioURL(capture.id))
      try? FileManager.default.removeItem(at: uploadURL(capture.id))
    }
  }
  func accept(_ receipt: CaptureReceipt, credentialId: String) throws {
    guard receipt.valid, var capture = captures.first(where: { $0.id == receipt.captureId && $0.credentialId == credentialId }) else { throw CocoaError(.fileReadCorruptFile) }
    // A late acknowledgement cannot undo a terminal result from status polling.
    if capture.receipt?.terminal == true { return }
    capture.accepted = true; capture.receipt = receipt; capture.message = nil; capture.blocked = false
    try update(capture)
  }
  func prepareUpload(_ capture: WatchCapture, credential: WatchCredential) throws -> URL {
    guard capture.credentialId == credential.id, credential.isValid, !capture.accepted else { throw CocoaError(.fileReadNoPermission) }
    // A background upload may still be reading this file. Never replace it.
    let url = uploadURL(capture.id)
    if FileManager.default.fileExists(atPath: url.path) { return url }
    let audio = try Data(contentsOf: audioURL(capture.id))
    guard !audio.isEmpty, audio.count <= Self.maxBytes else { throw CocoaError(.fileReadTooLarge) }
    let body = try JSONSerialization.data(withJSONObject: ["captureId": capture.id, "audio": ["format": "m4a", "base64": audio.base64EncodedString()]])
    try body.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    return url
  }
  func remove(_ capture: WatchCapture) throws {
    try persist(captures.filter { $0.id != capture.id })
    try? FileManager.default.removeItem(at: audioURL(capture.id))
    try? FileManager.default.removeItem(at: uploadURL(capture.id))
  }
}
