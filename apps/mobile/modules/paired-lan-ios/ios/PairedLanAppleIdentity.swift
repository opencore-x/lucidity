import CryptoKit
import Foundation
import Security

/// Key custody for the native enrollment owner.
struct PairedLanAppleIdentity {
  struct Prepared {
    let handle: UUID
    let publicKey: Data
  }

  private enum Failure: Error { case unavailable, invalidCertificate, invalidMessage }
  private func tag(_ handle: UUID) -> Data { Data(("lucidity.paired-lan." + handle.uuidString).utf8) }

  func prepare() throws -> Prepared {
    let handle = UUID()
    let token = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenUnlockedThisDeviceOnly, .privateKeyUsage, nil)
    guard let token else { throw Failure.unavailable }
    let attributes: [String: Any] = [
      kSecAttrKeyType as String: kSecAttrKeyTypeECSECPrimeRandom,
      kSecAttrKeySizeInBits as String: 256,
      kSecAttrTokenID as String: kSecAttrTokenIDSecureEnclave,
      kSecPrivateKeyAttrs as String: [
        kSecAttrIsPermanent as String: true,
        kSecAttrApplicationTag as String: tag(handle),
        kSecAttrAccessControl as String: token,
      ],
    ]
    guard let key = SecKeyCreateRandomKey(attributes as CFDictionary, nil) else { throw Failure.unavailable }
    do { return Prepared(handle: handle, publicKey: try publicDER(key)) }
    catch { try discard(handle); throw error }
  }

  func sign(_ handle: UUID, message: Data) throws -> Data {
    guard (1...4096).contains(message.count) else { throw Failure.invalidMessage }
    let key = try loadKey(handle)
    guard let signature = SecKeyCreateSignature(key, .ecdsaSignatureMessageX962SHA256, message as CFData, nil)
    else { throw Failure.unavailable }
    return signature as Data
  }

  /// The owner checks the current pairing and lease before storing the resulting identity reference.
  func install(_ handle: UUID, client: Data, anchor: Data) throws -> Data {
    guard (1...6144).contains(client.count), (1...6144).contains(anchor.count),
          let leaf = SecCertificateCreateWithData(nil, client as CFData),
          let root = SecCertificateCreateWithData(nil, anchor as CFData),
          let publicKey = SecCertificateCopyKey(leaf),
          let publicData = SecKeyCopyExternalRepresentation(publicKey, nil),
          try publicDER(loadKey(handle)) == P256.Signing.PublicKey(x963Representation: publicData as Data).derRepresentation
    else { throw Failure.invalidCertificate }
    var trust: SecTrust?
    guard SecTrustCreateWithCertificates(leaf, SecPolicyCreateSSL(false, nil), &trust) == errSecSuccess,
          let trust, SecTrustSetAnchorCertificates(trust, [root] as CFArray) == errSecSuccess,
          SecTrustSetAnchorCertificatesOnly(trust, true) == errSecSuccess,
          SecTrustSetNetworkFetchAllowed(trust, false) == errSecSuccess, SecTrustEvaluateWithError(trust, nil)
    else { throw Failure.invalidCertificate }
    let add: [String: Any] = [
      kSecClass as String: kSecClassCertificate,
      kSecValueRef as String: leaf,
      kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
    ]
    let status = SecItemAdd(add as CFDictionary, nil)
    guard status == errSecSuccess || status == errSecDuplicateItem else { throw Failure.unavailable }
    guard let persistent = reference(handle, client: client) else {
      if status == errSecSuccess { SecItemDelete(add as CFDictionary) }
      throw Failure.unavailable
    }
    return persistent
  }

  /// The identity formed by this handle's key and the issued certificate, if both are still held.
  func reference(_ handle: UUID, client: Data) -> Data? {
    guard let held = try? publicKey(handle) else { return nil }
    let identities: [String: Any] = [kSecClass as String: kSecClassIdentity,
      kSecMatchLimit as String: kSecMatchLimitAll, kSecReturnRef as String: true,
      kSecReturnPersistentRef as String: true]
    var result: CFTypeRef?
    guard SecItemCopyMatching(identities as CFDictionary, &result) == errSecSuccess,
          let items = result as? [[String: Any]] else { return nil }
    for item in items {
      guard let ref = item[kSecValueRef as String] as CFTypeRef?, CFGetTypeID(ref) == SecIdentityGetTypeID(),
            let persistent = item[kSecValuePersistentRef as String] as? Data else { continue }
      var certificate: SecCertificate?
      var key: SecKey?
      guard SecIdentityCopyCertificate(ref as! SecIdentity, &certificate) == errSecSuccess, let certificate,
            SecCertificateCopyData(certificate) as Data == client,
            SecIdentityCopyPrivateKey(ref as! SecIdentity, &key) == errSecSuccess, let key,
            (try? publicDER(key)) == held else { continue }
      return persistent
    }
    return nil
  }

  func publicKey(_ handle: UUID) throws -> Data { try publicDER(loadKey(handle)) }

  func discard(_ handle: UUID) throws {
    // The certificate is public, but renewals would otherwise leave one behind each time.
    if let key = try? loadKey(handle),
       let label = (SecKeyCopyAttributes(key) as? [String: Any])?[kSecAttrApplicationLabel as String] as? Data {
      SecItemDelete([kSecClass as String: kSecClassCertificate, kSecAttrPublicKeyHash as String: label] as CFDictionary)
    }
    let status = SecItemDelete(keyQuery(handle) as CFDictionary)
    guard status == errSecSuccess || status == errSecItemNotFound else { throw Failure.unavailable }
  }

  private func publicDER(_ key: SecKey) throws -> Data {
    guard let publicKey = SecKeyCopyPublicKey(key), let raw = SecKeyCopyExternalRepresentation(publicKey, nil)
    else { throw Failure.unavailable }
    return try P256.Signing.PublicKey(x963Representation: raw as Data).derRepresentation
  }

  private func keyQuery(_ handle: UUID) -> [String: Any] {
    [kSecClass as String: kSecClassKey, kSecAttrKeyType as String: kSecAttrKeyTypeECSECPrimeRandom,
     kSecAttrApplicationTag as String: tag(handle)]
  }

  private func loadKey(_ handle: UUID) throws -> SecKey {
    var query = keyQuery(handle)
    query[kSecReturnRef as String] = true
    var result: CFTypeRef?
    guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess, let result,
          CFGetTypeID(result) == SecKeyGetTypeID() else { throw Failure.unavailable }
    return (result as! SecKey)
  }
}
