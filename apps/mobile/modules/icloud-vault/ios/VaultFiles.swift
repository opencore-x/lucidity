import Foundation
import CryptoKit
import Darwin

enum VaultFailure: String, Error, LocalizedError {
  case unavailable, invalidPath, missing, exists, changed, conflict, downloading, invalidText, tooLarge, tooLargeDocument, previewUnavailable, busy, io, artifactUnavailable

  var errorDescription: String? {
    switch self {
    case .unavailable: return "iCloud Drive is unavailable. Check your Apple Account and iCloud Drive in Settings."
    case .invalidPath: return "Choose a file inside your vault with a valid name."
    case .missing: return "This note is no longer in your vault. Your draft has been kept."
    case .exists: return "A file with this name already exists. Choose another name."
    case .changed: return "This note changed on another device or your iCloud account changed. Your draft has been kept; save a copy to preserve both versions."
    case .conflict: return "iCloud has another version of this note. Your draft has been kept; save a copy to preserve it."
    case .downloading: return "This file hasn't downloaded yet. Check your connection and try again."
    case .invalidText: return "This file is not a UTF-8 Markdown note."
    case .tooLarge: return "This note is too large to edit on this device. Open it on your computer."
    case .tooLargeDocument: return "This file is larger than 100 MB. Open it in Files or on your computer."
    case .previewUnavailable: return "A preview isn't available for this file. You can still export it."
    case .artifactUnavailable: return "This attachment isn't in this device's Notes vault yet. Check that your computer and phone use the same vault and let iCloud finish syncing. If the file was removed or edited, attach it again."
    case .busy: return "Finish the current file action and try again."
    case .io: return "The file could not be saved or opened. Check your iCloud storage and try again."
    }
  }
}

/// Foundation-only I/O shared with the native test harness. Call on a worker
/// queue. All mutations are coordinated; there is deliberately no vault reset,
/// recursive delete, or sign-out cleanup operation.
struct VaultFiles {
  let root: URL
  let session: String
  var validateSession: () throws -> Void = {}
  private let manager = FileManager.default
  static let maxNoteBytes = 8 * 1024 * 1024
  static let maxDocumentBytes = 100 * 1024 * 1024

  func resolve(_ path: String, markdownOnly: Bool = true) throws -> URL {
    let parts = path.split(separator: "/", omittingEmptySubsequences: false)
    guard !path.isEmpty, !path.contains("\0"), !path.contains("\\"),
          parts.allSatisfy({ !$0.isEmpty && !$0.hasPrefix(".") }),
          !markdownOnly || path.lowercased().hasSuffix(".md") else {
      throw VaultFailure.invalidPath
    }
    let base = root.standardizedFileURL.resolvingSymlinksInPath()
    var cursor = base
    for part in parts {
      cursor.appendPathComponent(String(part))
      // Reject symlinks even when their destination happens to be inside the
      // vault; this keeps other editors from changing the target behind us.
      let attributes = try? manager.attributesOfItem(atPath: cursor.path)
      if attributes?[.type] as? FileAttributeType == .typeSymbolicLink {
        throw VaultFailure.invalidPath
      }
    }
    guard cursor.resolvingSymlinksInPath().path.hasPrefix(base.path + "/") else {
      throw VaultFailure.invalidPath
    }
    return cursor
  }

  func revision(_ data: Data) -> String {
    session + ":" + SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
  }

  func read(_ path: String) throws -> [String: Any] {
    let url = try resolve(path)
    try downloadIfNeeded(url)
    return try coordinate(url, writing: false) { coordinatedURL in
      _ = try resolve(path)
      let data = try noteData(coordinatedURL)
      guard let text = String(data: data, encoding: .utf8) else { throw VaultFailure.invalidText }
      var result = try entry(coordinatedURL, path: path)
      result["content"] = text
      result["revision"] = revision(data)
      return result
    }
  }

  func write(_ path: String, content: String, mode: String, expectedRevision: String?) throws -> [String: Any] {
    let url = try resolve(path)
    guard ["create", "append", "overwrite"].contains(mode) else { throw VaultFailure.invalidPath }
    guard content.utf8.count <= Self.maxNoteBytes else { throw VaultFailure.tooLarge }
    if mode != "create" { try downloadIfNeeded(url) }
    if mode == "create" && !manager.fileExists(atPath: url.deletingLastPathComponent().path) {
      // A coordinator cannot prepare a new file below a nonexistent parent.
      // Coordinate the directory creation first, then the file itself.
      try coordinate(root, writing: true) { _ in
        let safeURL = try resolve(path)
        try manager.createDirectory(at: safeURL.deletingLastPathComponent(), withIntermediateDirectories: true)
      }
    }
    return try coordinate(url, writing: true) { coordinatedURL in
      _ = try resolve(path)
      // A cloud placeholder is an existing document even if fileExists reports
      // false because its contents have been evicted. Never replace it on create.
      let cloudItem = try? coordinatedURL.resourceValues(forKeys: [.isUbiquitousItemKey])
      let exists = manager.fileExists(atPath: coordinatedURL.path) || cloudItem?.isUbiquitousItem == true
      if mode == "create" && exists { throw VaultFailure.exists }
      if mode != "create" && !exists { throw VaultFailure.missing }
      if exists {
        let values = try coordinatedURL.resourceValues(forKeys: [.ubiquitousItemHasUnresolvedConflictsKey])
        if values.ubiquitousItemHasUnresolvedConflicts == true { throw VaultFailure.conflict }
      }
      let previous = exists ? try noteData(coordinatedURL) : Data()
      // An overwrite always requires the version the editor actually opened.
      // A successful write doesn't authorize replacing later external changes.
      if mode == "overwrite" && expectedRevision == nil { throw VaultFailure.changed }
      if let expectedRevision, expectedRevision != revision(previous) { throw VaultFailure.changed }
      var next = content
      if mode == "append" {
        guard let old = String(data: previous, encoding: .utf8) else { throw VaultFailure.invalidText }
        next = old + (old.isEmpty || old.hasSuffix("\n") ? "" : "\n") + content
      }
      let data = Data(next.utf8)
      guard data.count <= Self.maxNoteBytes else { throw VaultFailure.tooLarge }
      try manager.createDirectory(at: coordinatedURL.deletingLastPathComponent(), withIntermediateDirectories: true)
      _ = try resolve(path)
      try validateSession()
      try data.write(to: coordinatedURL, options: .atomic)
      var result = try entry(coordinatedURL, path: path)
      result["revision"] = revision(data)
      return result
    }
  }

  func entry(_ url: URL, path: String) throws -> [String: Any] {
    let values = try url.resourceValues(forKeys: [
      .contentModificationDateKey, .isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey,
      .ubiquitousItemDownloadingStatusKey, .ubiquitousItemHasUnresolvedConflictsKey,
      .ubiquitousItemIsUploadedKey,
      .ubiquitousItemUploadingErrorKey,
    ])
    guard values.isSymbolicLink != true else { throw VaultFailure.invalidPath }
    return [
      "path": path,
      "size": values.fileSize ?? 0,
      "modifiedAt": (values.contentModificationDate?.timeIntervalSince1970 ?? 0) * 1000,
      "downloaded": values.ubiquitousItemDownloadingStatus != .notDownloaded,
      "hasConflicts": values.ubiquitousItemHasUnresolvedConflicts == true,
      "uploaded": values.ubiquitousItemIsUploaded == true,
      "uploadError": values.ubiquitousItemUploadingError != nil,
    ]
  }

  /// Explicit user deletion of one Markdown file. Never accepts directories or
  /// deletes parents/attachments, and never runs during reset or account changes.
  func remove(_ path: String, expectedRevision: String) throws {
    let url = try resolve(path)
    try downloadIfNeeded(url)
    try coordinate(url, writing: true, deleting: true) { coordinatedURL in
      _ = try resolve(path)
      let data = try noteData(coordinatedURL) // Rejects directories, including *.md folders.
      let values = try coordinatedURL.resourceValues(forKeys: [.ubiquitousItemHasUnresolvedConflictsKey])
      guard values.ubiquitousItemHasUnresolvedConflicts != true else { throw VaultFailure.conflict }
      guard expectedRevision == revision(data) else { throw VaultFailure.changed }
      _ = try resolve(path)
      try validateSession()
      try manager.removeItem(at: coordinatedURL)
    }
  }

  /// Combine metadata-query URLs (including cloud placeholders) with newly
  /// created local files which may not yet have entered the metadata index.
  func list(metadataURLs: [URL], limit: Int, markdownOnly: Bool = true) throws -> [[String: Any]] {
    try validateSession()
    var paths = Set<String>()
    var urls = metadataURLs
    let canonicalRoot = root.standardizedFileURL.resolvingSymlinksInPath()
    if let enumerator = manager.enumerator(at: canonicalRoot, includingPropertiesForKeys: [.isSymbolicLinkKey], options: [.skipsHiddenFiles, .skipsPackageDescendants]) {
      for case let url as URL in enumerator {
        if (try? url.resourceValues(forKeys: [.isSymbolicLinkKey]).isSymbolicLink) == true {
          // DirectoryEnumerator already refuses to follow symlinks. Calling
          // skipDescendants on a link can skip the next real folder instead.
          continue
        }
        urls.append(url)
      }
    }
    var result: [[String: Any]] = []
    // NSURL enumeration can expose /private/var while Foundation's root URL
    // still uses /var, even after resolvingSymlinksInPath. Resolve the existing
    // root with POSIX, retaining the document path for our symlink checks.
    let resolvedRoot = realpath(root.path, nil)
    defer { free(resolvedRoot) }
    let rootPaths = [root.path, canonicalRoot.path, resolvedRoot.map { String(cString: $0) } ?? root.path]
    let prefixes = rootPaths.map { $0.hasSuffix("/") ? $0 : $0 + "/" }
    for originalURL in urls {
      if (try? originalURL.resourceValues(forKeys: [.isSymbolicLinkKey]).isSymbolicLink) == true { continue }
      let fullPath = originalURL.standardizedFileURL.path
      guard let prefix = prefixes.first(where: { fullPath.hasPrefix($0) }), !markdownOnly || originalURL.pathExtension.lowercased() == "md" else { continue }
      let path = String(fullPath.dropFirst(prefix.count))
      guard !paths.contains(path), let safeURL = try? resolve(path, markdownOnly: markdownOnly),
            (try? safeURL.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) != true,
            let item = try? entry(safeURL, path: path) else { continue }
      paths.insert(path)
      result.append(item)
    }
    try validateSession()
    return Array(result.sorted {
      let left = $0["modifiedAt"] as? Double ?? 0
      let right = $1["modifiedAt"] as? Double ?? 0
      return left == right ? ($0["path"] as! String) < ($1["path"] as! String) : left > right
    }.prefix(max(0, limit)))
  }

  /// Copies a picker-owned file into the vault without replacing any existing
  /// document. A duplicate name gets a new suffix; the source is never moved.
  func importDocument(from source: URL, folder: String) throws -> [String: Any] {
    try validateSession()
    guard source.isFileURL else { throw VaultFailure.invalidPath }
    let attributes = try source.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey])
    guard attributes.isRegularFile == true, attributes.isSymbolicLink != true else { throw VaultFailure.invalidPath }
    guard (attributes.fileSize ?? 0) <= Self.maxDocumentBytes else { throw VaultFailure.tooLargeDocument }
    let name = source.lastPathComponent
    let stem = (name as NSString).deletingPathExtension
    let ext = (name as NSString).pathExtension
    for number in 1...1000 {
      let candidate = number == 1 ? name : stem + " (\(number))" + (ext.isEmpty ? "" : "." + ext)
      let path = folder.isEmpty ? candidate : folder + "/" + candidate
      let destination = try resolve(path, markdownOnly: false)
      try coordinate(root, writing: true) { _ in
        _ = try resolve(path, markdownOnly: false)
        try manager.createDirectory(at: destination.deletingLastPathComponent(), withIntermediateDirectories: true)
      }
      do {
        return try coordinate(destination, writing: true) { url in
          _ = try resolve(path, markdownOnly: false)
          let cloud = try? url.resourceValues(forKeys: [.isUbiquitousItemKey])
          guard !manager.fileExists(atPath: url.path), cloud?.isUbiquitousItem != true else { throw VaultFailure.exists }
          // Stage beside the destination so the final rename is atomic. Only
          // this newly created hidden temporary file is eligible for cleanup.
          let temporary = url.deletingLastPathComponent().appendingPathComponent(".lucidity-import-" + UUID().uuidString)
          defer { try? manager.removeItem(at: temporary) }
          try coordinate(source, writing: false) { readable in
            try manager.copyItem(at: readable, to: temporary)
          }
          guard (try temporary.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0) <= Self.maxDocumentBytes else { throw VaultFailure.tooLargeDocument }
          _ = try resolve(path, markdownOnly: false)
          try validateSession()
          try manager.moveItem(at: temporary, to: url)
          return try entry(url, path: path)
        }
      } catch VaultFailure.exists { continue }
    }
    throw VaultFailure.exists
  }

  /// Give system previews/export a stable local snapshot, never a writable URL
  /// into the durable vault. Caller deletes this cache directory on dismissal.
  func snapshot(_ path: String, cacheRoot: URL) throws -> URL {
    let url = try resolve(path, markdownOnly: false)
    try downloadIfNeeded(url)
    let directory = cacheRoot.appendingPathComponent(UUID().uuidString, isDirectory: true)
    let copy = directory.appendingPathComponent(url.lastPathComponent)
    do {
      try coordinate(url, writing: false) { readable in
        _ = try resolve(path, markdownOnly: false)
        let values = try readable.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey])
        guard values.isRegularFile == true else { throw VaultFailure.invalidPath }
        guard (values.fileSize ?? 0) <= Self.maxDocumentBytes else { throw VaultFailure.tooLargeDocument }
        try manager.createDirectory(at: directory, withIntermediateDirectories: true)
        try manager.copyItem(at: readable, to: copy)
        try validateSession()
      }
      return copy
    } catch {
      try? manager.removeItem(at: directory)
      throw error
    }
  }

  /// The chat path is a hint. Verify the bytes and recover moves within the vault.
  /// Only the requested file and size-matching candidates are considered for hydration.
  func artifactSnapshot(_ path: String, id: String, size: Int, metadataURLs: [URL], cacheRoot: URL) throws -> (path: String, url: URL) {
    _ = try resolve(path, markdownOnly: false)
    guard id.count == 64, id.allSatisfy({ "0123456789abcdef".contains($0) }),
          size >= 0, size <= Self.maxDocumentBytes else { throw VaultFailure.invalidPath }
    let entries = try list(metadataURLs: metadataURLs, limit: Int.max, markdownOnly: false)
    let candidates = entries.filter { ($0["path"] as? String) == path || ($0["size"] as? Int) == size }.sorted {
      (($0["path"] as? String) == path ? 0 : 1) < (($1["path"] as? String) == path ? 0 : 1)
    }
    var downloads = 0
    for item in candidates {
      guard let candidate = item["path"] as? String else { continue }
      try validateSession()
      if item["downloaded"] as? Bool == false {
        if downloads < 4 { try requestDownload(candidate, markdownOnly: false); downloads += 1 }
        continue
      }
      let url = try resolve(candidate, markdownOnly: false)
      let matches = try coordinate(url, writing: false) { readable in
        _ = try resolve(candidate, markdownOnly: false)
        let values = try readable.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey, .ubiquitousItemHasUnresolvedConflictsKey])
        guard values.isRegularFile == true, values.fileSize == size else { return false }
        if values.ubiquitousItemHasUnresolvedConflicts == true {
          if candidate == path { throw VaultFailure.conflict }
          return false
        }
        return try fingerprint(readable) == id
      }
      if !matches { continue }
      let copy = try snapshot(candidate, cacheRoot: cacheRoot)
      do {
        // An external edit between lookup and copy must not change the attachment.
        guard try fingerprint(copy) == id else { throw VaultFailure.artifactUnavailable }
        try validateSession()
        return (candidate, copy)
      } catch {
        try? manager.removeItem(at: copy.deletingLastPathComponent())
        throw error
      }
    }
    if downloads > 0 { throw VaultFailure.downloading }
    throw VaultFailure.artifactUnavailable
  }

  private func fingerprint(_ url: URL) throws -> String {
    let file = try FileHandle(forReadingFrom: url)
    defer { try? file.close() }
    var hash = SHA256()
    var bytes = 0
    while let data = try file.read(upToCount: 1024 * 1024), !data.isEmpty {
      bytes += data.count
      guard bytes <= Self.maxDocumentBytes else { throw VaultFailure.tooLargeDocument }
      try validateSession()
      hash.update(data: data)
    }
    return hash.finalize().map { String(format: "%02x", $0) }.joined()
  }

  private func noteData(_ url: URL) throws -> Data {
    let values = try url.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey])
    guard values.isRegularFile == true else { throw VaultFailure.invalidPath }
    guard (values.fileSize ?? 0) <= Self.maxNoteBytes else { throw VaultFailure.tooLarge }
    let data = try Data(contentsOf: url)
    guard data.count <= Self.maxNoteBytes else { throw VaultFailure.tooLarge }
    return data
  }

  private func downloadIfNeeded(_ url: URL) throws {
    try validateSession()
    let values = try url.resourceValues(forKeys: [.isUbiquitousItemKey, .ubiquitousItemDownloadingStatusKey])
    guard values.isUbiquitousItem == true, values.ubiquitousItemDownloadingStatus == .notDownloaded else { return }
    try manager.startDownloadingUbiquitousItem(at: url)
    // This runs on the module's file queue, never the UI thread. Bound the wait
    // so opening an unavailable file eventually offers retry, not an endless spinner.
    let deadline = Date().addingTimeInterval(10)
    while Date() < deadline {
      try validateSession()
      let current = URL(fileURLWithPath: url.path)
      if try current.resourceValues(forKeys: [.ubiquitousItemDownloadingStatusKey]).ubiquitousItemDownloadingStatus != .notDownloaded { return }
      Thread.sleep(forTimeInterval: 0.2)
    }
    throw VaultFailure.downloading
  }

  /// Start transport only. Search must not occupy the serial file queue while
  /// waiting for a cloud-only document; metadata events report its arrival.
  func requestDownload(_ path: String, markdownOnly: Bool = true) throws {
    try validateSession()
    let url = try resolve(path, markdownOnly: markdownOnly)
    let values = try url.resourceValues(forKeys: [.isUbiquitousItemKey, .ubiquitousItemDownloadingStatusKey])
    if values.isUbiquitousItem == true && values.ubiquitousItemDownloadingStatus == .notDownloaded {
      try manager.startDownloadingUbiquitousItem(at: url)
    }
    try validateSession()
  }

  private func coordinate<T>(_ url: URL, writing: Bool, deleting: Bool = false, action: (URL) throws -> T) throws -> T {
    try validateSession()
    var coordinationError: NSError?
    var result: Result<T, Error>?
    let accessor: (URL) -> Void = { coordinatedURL in
      result = Result { try validateSession(); return try action(coordinatedURL) }
    }
    let coordinator = NSFileCoordinator()
    if writing {
      coordinator.coordinate(writingItemAt: url, options: deleting ? .forDeleting : [], error: &coordinationError, byAccessor: accessor)
    } else {
      coordinator.coordinate(readingItemAt: url, options: .withoutChanges, error: &coordinationError, byAccessor: accessor)
    }
    if let coordinationError { throw coordinationError }
    guard let result else { throw VaultFailure.io }
    try validateSession()
    return try result.get()
  }
}
