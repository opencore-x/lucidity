import ExpoModulesCore
import Foundation
import CryptoKit
import QuickLookThumbnailing

private final class ICloudVaultException: Exception, @unchecked Sendable {
  let failure: VaultFailure
  init(_ failure: VaultFailure) { self.failure = failure; super.init() }
  override var code: String { "ERR_VAULT_" + failure.rawValue.uppercased() }
  override var reason: String { failure.localizedDescription }
}

public class ICloudVaultModule: Module {
  private let filesQueue = DispatchQueue(label: "my.lucidity.icloud-vault")
  private let metadata = VaultMetadata()
  private let documents = VaultDocumentUI()
  private var accountObserver: NSObjectProtocol?
  // Accessed exclusively on filesQueue. Never persist or expose the Apple token.
  private var identity: (any NSCoding & NSCopying & NSObjectProtocol)?
  private var session = UUID().uuidString
  // Written by plugins/withICloudVault.js: the dev app has its own container.
  private static let container =
    Bundle.main.object(forInfoDictionaryKey: "LucidityICloudContainer") as? String ?? "iCloud.my.lucidity"

  public func definition() -> ModuleDefinition {
    Name("ICloudVault")
    Events("onChange")

    OnCreate { [weak self] in
      guard let self else { return }
      self.filesQueue.async {
        // Remove only previous preview snapshots after an interrupted app run.
        // This cache is separate from the durable iCloud Documents container.
        let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("LucidityVaultPreviews", isDirectory: true)
        try? FileManager.default.removeItem(at: caches)
      }
      self.metadata.onChange = { [weak self] in self?.sendEvent("onChange", ["reason": "files"]) }
      self.accountObserver = NotificationCenter.default.addObserver(forName: .NSUbiquityIdentityDidChange, object: nil, queue: .main) { [weak self] _ in
        guard let self else { return }
        self.metadata.invalidate()
        self.documents.invalidate()
        self.filesQueue.async {
          self.identity = nil; self.session = UUID().uuidString
          try? FileManager.default.removeItem(at: self.previewRoot)
        }
        self.sendEvent("onChange", ["reason": "account"])
      }
    }

    OnDestroy { [weak self] in
      guard let self else { return }
      if let observer = self.accountObserver { NotificationCenter.default.removeObserver(observer) }
      let metadata = self.metadata
      let documents = self.documents
      DispatchQueue.main.async { metadata.invalidate(); documents.invalidate() }
    }

    AsyncFunction("list") { (limit: Int, promise: Promise) in
      self.list(promise, limit: min(max(0, limit), 10000), markdownOnly: true)
    }

    AsyncFunction("listDocuments") { (promise: Promise) in
      self.list(promise, limit: Int.max, markdownOnly: false)
    }

    // An opaque local cache scope, never an Apple credential or account name.
    AsyncFunction("scope") { (promise: Promise) in
      self.filesQueue.async {
        do {
          let files = try self.context()
          #if DEBUG && targetEnvironment(simulator)
          if files.session == "artifact-preview" { promise.resolve(files.session); return }
          #endif
          guard let identity = self.identity else { throw VaultFailure.unavailable }
          let data = try NSKeyedArchiver.archivedData(withRootObject: identity, requiringSecureCoding: false)
          try files.validateSession()
          promise.resolve(SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined())
        } catch { self.reject(promise, error) }
      }
    }

    AsyncFunction("requestDownloads") { (paths: [String], promise: Promise) in
      self.perform(promise) { files in
        for path in paths.prefix(8) { try files.requestDownload(path) }
        return true
      }
    }

    AsyncFunction("importDocuments") { (folder: String, promise: Promise) in
      self.filesQueue.async {
        do {
          let files = try self.context()
          if !folder.isEmpty { _ = try files.resolve(folder, markdownOnly: false) }
          DispatchQueue.main.async {
            do {
              guard let presenter = self.appContext?.utilities?.currentViewController() else { throw VaultFailure.busy }
              try self.documents.pick(from: presenter) { result in
                self.filesQueue.async {
                  do {
                    let urls = try result.get()
                    let results: [[String: Any]] = urls.map { url in
                      do { return ["entry": try files.importDocument(from: url, folder: folder)] }
                      catch { return ["error": (error as? VaultFailure ?? .io).localizedDescription] }
                    }
                    promise.resolve(results)
                    self.sendEvent("onChange", ["reason": "files"])
                  } catch { self.reject(promise, error) }
                }
              }
            } catch { self.reject(promise, error) }
          }
        } catch { self.reject(promise, error) }
      }
    }

    AsyncFunction("presentDocument") { (path: String, share: Bool, promise: Promise) in
      self.filesQueue.async {
        do {
          let files = try self.context()
          let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("LucidityVaultPreviews", isDirectory: true)
          let snapshot = try files.snapshot(path, cacheRoot: caches)
          DispatchQueue.main.async {
            do {
              try files.validateSession()
              guard let presenter = self.appContext?.utilities?.currentViewController() else { throw VaultFailure.busy }
              try self.documents.present(snapshot, share: share, from: presenter) { promise.resolve(nil) }
            } catch {
              try? FileManager.default.removeItem(at: snapshot.deletingLastPathComponent())
              self.reject(promise, error)
            }
          }
        } catch { self.reject(promise, error) }
      }
    }

    AsyncFunction("prepareArtifact") { (path: String, id: String, size: Int, promise: Promise) in
      self.artifact(path, id: id, size: size, action: "prepare", promise: promise)
    }

    AsyncFunction("presentArtifact") { (path: String, id: String, size: Int, share: Bool, promise: Promise) in
      self.artifact(path, id: id, size: size, action: share ? "export" : "preview", promise: promise)
    }

    AsyncFunction("releaseArtifact") { (uri: String, promise: Promise) in
      self.filesQueue.async {
        if let url = URL(string: uri), url.isFileURL,
           url.deletingLastPathComponent().deletingLastPathComponent().standardizedFileURL == self.previewRoot.standardizedFileURL {
          try? FileManager.default.removeItem(at: url.deletingLastPathComponent())
        }
        promise.resolve(nil)
      }
    }

    AsyncFunction("read") { (path: String, promise: Promise) in
      self.perform(promise) { try $0.read(path) }
    }

    AsyncFunction("write") { (path: String, content: String, mode: String, revision: String?, promise: Promise) in
      self.perform(promise) { try $0.write(path, content: content, mode: mode, expectedRevision: revision) }
    }

    // A private Journal operation is bound to the account selected before editing.
    // Check on the same native queue as the write, then retain VaultFiles' session
    // validation throughout coordination. A JS check followed by write is not atomic.
    AsyncFunction("writeScoped") { (scope: String, path: String, content: String, promise: Promise) in
      self.perform(promise) { files in
        try self.validateScope(scope, files: files)
        return try files.write(path, content: content, mode: "create", expectedRevision: nil)
      }
    }

    AsyncFunction("removeScoped") { (scope: String, path: String, revision: String, promise: Promise) in
      self.perform(promise) { files in
        try self.validateScope(scope, files: files)
        try files.remove(path, expectedRevision: revision)
        return true
      }
    }

    AsyncFunction("remove") { (path: String, revision: String, promise: Promise) in
      self.perform(promise) { files in
        try files.remove(path, expectedRevision: revision)
        return true
      }
    }
  }

  private var previewRoot: URL {
    FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("LucidityVaultPreviews", isDirectory: true)
  }

  private func artifact(_ path: String, id: String, size: Int, action: String, promise: Promise) {
    filesQueue.async {
      do {
        let files = try self.context()
        DispatchQueue.main.async {
          self.loadMetadata(files) { result in
            self.filesQueue.async {
              do {
                let saved = try files.artifactSnapshot(path, id: id, size: size, metadataURLs: result.get(), cacheRoot: self.previewRoot)
                DispatchQueue.main.async {
                  do {
                    try files.validateSession()
                    if action == "prepare" {
                      let request = QLThumbnailGenerator.Request(fileAt: saved.url, size: CGSize(width: 600, height: 600), scale: 1, representationTypes: .thumbnail)
                      QLThumbnailGenerator.shared.generateBestRepresentation(for: request) { representation, _ in
                        self.filesQueue.async {
                          do {
                            try files.validateSession()
                            var value = ["path": saved.path, "uri": saved.url.absoluteString]
                            if let data = representation?.uiImage.pngData() {
                              let thumbnail = saved.url.deletingLastPathComponent().appendingPathComponent(".thumbnail.png")
                              try data.write(to: thumbnail, options: .atomic)
                              value["thumbnailUri"] = thumbnail.absoluteString
                            }
                            promise.resolve(value)
                          } catch {
                            try? FileManager.default.removeItem(at: saved.url.deletingLastPathComponent())
                            self.reject(promise, error)
                          }
                        }
                      }
                    } else {
                      guard let presenter = self.appContext?.utilities?.currentViewController() else { throw VaultFailure.busy }
                      try self.documents.present(saved.url, share: action == "export", from: presenter) { promise.resolve(nil) }
                    }
                  } catch {
                    try? FileManager.default.removeItem(at: saved.url.deletingLastPathComponent())
                    self.reject(promise, error)
                  }
                }
              } catch { self.reject(promise, error) }
            }
          }
        }
      } catch { self.reject(promise, error) }
    }
  }

  private func list(_ promise: Promise, limit: Int, markdownOnly: Bool) {
    filesQueue.async {
      do {
        let files = try self.context()
        DispatchQueue.main.async {
          self.loadMetadata(files) { result in
            self.filesQueue.async {
              do { promise.resolve(try files.list(metadataURLs: result.get(), limit: limit, markdownOnly: markdownOnly)) }
              catch { self.reject(promise, error) }
            }
          }
        }
      } catch { self.reject(promise, error) }
    }
  }

  private func perform(_ promise: Promise, action: @escaping (VaultFiles) throws -> Any) {
    filesQueue.async {
      do { promise.resolve(try action(self.context())) }
      catch { self.reject(promise, error) }
    }
  }

  private func loadMetadata(_ files: VaultFiles, completion: @escaping (Result<[URL], Error>) -> Void) {
    #if DEBUG && targetEnvironment(simulator)
    if files.session == "artifact-preview" { completion(.success([])); return }
    #endif
    metadata.load(root: files.root, session: files.session, completion: completion)
  }

  private func validateScope(_ expected: String, files: VaultFiles) throws {
    guard let identity else { throw VaultFailure.unavailable }
    let data = try NSKeyedArchiver.archivedData(withRootObject: identity, requiringSecureCoding: false)
    let scope = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    guard scope == expected else { throw VaultFailure.changed }
    try files.validateSession()
  }

  private func context() throws -> VaultFiles {
    let manager = FileManager.default
    #if DEBUG && targetEnvironment(simulator)
    if ProcessInfo.processInfo.environment["LUCIDITY_ARTIFACT_PREVIEW"] == "1" {
      let root = manager.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("ArtifactPreview", isDirectory: true)
      try manager.createDirectory(at: root, withIntermediateDirectories: true)
      return VaultFiles(root: root, session: "artifact-preview")
    }
    #endif
    guard let current = manager.ubiquityIdentityToken else { throw VaultFailure.unavailable }
    if identity?.isEqual(current) != true { identity = current; session = UUID().uuidString }
    guard let container = manager.url(forUbiquityContainerIdentifier: Self.container) else { throw VaultFailure.unavailable }
    let root = container.appendingPathComponent("Documents", isDirectory: true)
    let validate: () throws -> Void = {
      guard manager.ubiquityIdentityToken?.isEqual(current) == true else { throw VaultFailure.changed }
    }
    try validate()
    // Creating a missing directory is safe. Never seed, replace or empty it.
    var error: NSError?
    var directoryError: Error?
    NSFileCoordinator().coordinate(writingItemAt: root, options: [], error: &error) { url in
      do { try validate(); try manager.createDirectory(at: url, withIntermediateDirectories: true) }
      catch { directoryError = error }
    }
    if let error { throw error }
    if let directoryError { throw directoryError }
    try validate()
    return VaultFiles(root: root, session: session, validateSession: validate)
  }

  private func reject(_ promise: Promise, _ error: Error) {
    // File-system errors can contain full paths or names. Send actionable,
    // content-free errors across the bridge; never log the underlying NSError.
    let failure: VaultFailure
    if let known = error as? VaultFailure { failure = known }
    else if (error as NSError).domain == NSCocoaErrorDomain && (error as NSError).code == NSFileReadNoSuchFileError { failure = .missing }
    else { failure = .io }
    promise.reject(ICloudVaultException(failure))
  }
}
