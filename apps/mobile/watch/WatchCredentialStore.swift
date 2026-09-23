import Foundation
import Security

enum WatchCredentialStore {
  private static var query: [String: Any] { [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "com.lucidity.watch-capture", kSecAttrAccount as String: "credential"] }
  static func read() throws -> WatchCredential? {
    var q = query; q[kSecReturnData as String] = true; q[kSecMatchLimit as String] = kSecMatchLimitOne
    var value: CFTypeRef?
    let result = SecItemCopyMatching(q as CFDictionary, &value)
    if result == errSecItemNotFound { return nil }
    guard result == errSecSuccess, let data = value as? Data else { throw CocoaError(.fileReadNoPermission) }
    return try JSONDecoder().decode(WatchCredential.self, from: data)
  }
  static func write(_ credential: WatchCredential?) throws {
    guard let credential else {
      let result = SecItemDelete(query as CFDictionary)
      guard result == errSecSuccess || result == errSecItemNotFound else { throw CocoaError(.fileWriteNoPermission) }
      return
    }
    let attributes: [String: Any] = [kSecValueData as String: try JSONEncoder().encode(credential), kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly]
    let result = SecItemUpdate(query as CFDictionary, attributes as CFDictionary)
    if result == errSecItemNotFound {
      guard SecItemAdd(query.merging(attributes) { _, new in new } as CFDictionary, nil) == errSecSuccess else { throw CocoaError(.fileWriteNoPermission) }
    } else if result != errSecSuccess { throw CocoaError(.fileWriteNoPermission) }
  }
}
