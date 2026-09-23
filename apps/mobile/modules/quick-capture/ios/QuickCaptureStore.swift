import Foundation
import Security

public enum QuickCaptureError: LocalizedError {
  case signIn, unlock, invalidTitle, unavailable, notConfirmed, accountChanged, storage
  public var errorDescription: String? {
    switch self {
    case .signIn: return "Open Lucidity and sign in to enable Add Task."
    case .unlock: return "Unlock your iPhone once, then try Add Task again."
    case .invalidTitle: return "Enter a task between 1 and 500 characters."
    case .unavailable: return "Lucidity couldn't connect. Check your connection and try again."
    case .notConfirmed: return "Lucidity couldn't confirm whether the task was saved. Check your Inbox before trying again."
    case .accountChanged: return "Your Lucidity account changed. Please try again."
    case .storage: return "Open Lucidity to reconnect Add Task."
    }
  }
}

public struct QuickCaptureCredential: Codable, Equatable, Sendable {
  public let id: String
  public let token: String
  public let userId: String
  public let sessionId: String
  public let apiURL: String
  public let installationId: String
  public var expiresAt: Double

  var dictionary: [String: Any] {
    ["id": id, "token": token, "userId": userId, "sessionId": sessionId,
     "apiURL": apiURL, "expiresAt": expiresAt]
  }
}

/// The action runs in the app process. No shared Keychain group or exported API
/// key is needed. This credential is device-only and survives a normal app restart.
public protocol QuickCaptureCredentialStore: Sendable {
  func current() throws -> QuickCaptureCredential?
}

public final class QuickCaptureStore: QuickCaptureCredentialStore, @unchecked Sendable {
  public static let shared = QuickCaptureStore()
  private let lock = NSLock()
  private let defaults: UserDefaults
  private let service: String
  private let tokenPrefix: String
  private let installationKey = "lucidity.quick-capture.installation"

  public init(defaults: UserDefaults = .standard, service: String = "com.lucidity.quick-capture", tokenPrefix: String = "luc_qc_") {
    self.defaults = defaults
    self.service = service
    self.tokenPrefix = tokenPrefix
  }

  private var query: [String: Any] {
    [kSecClass as String: kSecClassGenericPassword,
     kSecAttrService as String: service, kSecAttrAccount as String: "credential"]
  }

  private func installation() throws -> String {
    if let id = defaults.string(forKey: installationKey) { return id }
    // Keychain can survive uninstall; an app with no installation marker must
    // not reuse the previous installation's signed-in account.
    try remove()
    let id = UUID().uuidString.lowercased()
    defaults.set(id, forKey: installationKey)
    return id
  }

  private func read() throws -> QuickCaptureCredential? {
    let marker = try installation()
    var q = query
    q[kSecReturnData as String] = true
    q[kSecMatchLimit as String] = kSecMatchLimitOne
    var result: CFTypeRef?
    let status = SecItemCopyMatching(q as CFDictionary, &result)
    if status == errSecItemNotFound { return nil }
    if status == errSecInteractionNotAllowed { throw QuickCaptureError.unlock }
    guard status == errSecSuccess, let data = result as? Data,
      let credential = try? JSONDecoder().decode(QuickCaptureCredential.self, from: data)
    else { throw QuickCaptureError.storage }
    guard credential.installationId == marker else { try remove(); return nil }
    return credential
  }

  private func write(_ credential: QuickCaptureCredential) throws {
    let attributes: [String: Any] = [
      kSecValueData as String: try JSONEncoder().encode(credential),
      kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
    ]
    let status = SecItemUpdate(query as CFDictionary, attributes as CFDictionary)
    if status == errSecItemNotFound {
      guard SecItemAdd(query.merging(attributes) { _, new in new } as CFDictionary, nil) == errSecSuccess
      else { throw QuickCaptureError.storage }
    } else if status != errSecSuccess { throw QuickCaptureError.storage }
  }

  private func remove() throws {
    let status = SecItemDelete(query as CFDictionary)
    guard status == errSecSuccess || status == errSecItemNotFound else { throw QuickCaptureError.storage }
  }

  public func current() throws -> QuickCaptureCredential? { try lock.withLock { try read() } }

  public func prepare(userId: String, sessionId: String, apiURL: String) throws -> QuickCaptureCredential {
    try lock.withLock {
      if let existing = try read(), existing.userId == userId,
        existing.sessionId == sessionId, existing.apiURL == apiURL { return existing }
      try remove()
      var bytes = [UInt8](repeating: 0, count: 32)
      guard SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes) == errSecSuccess else { throw QuickCaptureError.storage }
      let credential = QuickCaptureCredential(
        id: UUID().uuidString.lowercased(),
        token: tokenPrefix + bytes.map { String(format: "%02x", $0) }.joined(),
        userId: userId, sessionId: sessionId, apiURL: apiURL,
        installationId: try installation(), expiresAt: 0)
      try write(credential)
      return credential
    }
  }

  @discardableResult public func activate(id: String, expiresAt: Double) throws -> Bool {
    try lock.withLock {
      guard var credential = try read(), credential.id == id else { return false }
      guard expiresAt.isFinite, expiresAt > Date().timeIntervalSince1970 * 1000 else { throw QuickCaptureError.signIn }
      credential.expiresAt = expiresAt
      try write(credential)
      return true
    }
  }

  @discardableResult public func clear() throws -> QuickCaptureCredential? {
    try lock.withLock {
      let old = try read()
      try remove()
      return old
    }
  }
}
