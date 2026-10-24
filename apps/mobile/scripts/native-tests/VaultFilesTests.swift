import Foundation
import CryptoKit

@main
enum VaultFilesTests {
  static func main() throws {
    let manager = FileManager.default
    let root = manager.temporaryDirectory.appendingPathComponent("lucidity-vault-tests-" + UUID().uuidString)
    try manager.createDirectory(at: root, withIntermediateDirectories: true)
    defer { try? manager.removeItem(at: root) }
    let vault = VaultFiles(root: root, session: "account-one")
    var checks = 0
    func expect(_ failure: VaultFailure, _ operation: () throws -> Void) throws {
      do { try operation(); fatalError("Expected \(failure)") }
      catch let actual as VaultFailure { precondition(actual == failure, "Got \(actual), expected \(failure)"); checks += 1 }
    }
    for path in ["../escape.md", "/absolute.md", "a/../../escape.md", "a//b.md", ".obsidian/secret.md", "not-a-note.pdf", "bad\\name.md"] {
      try expect(.invalidPath) { _ = try vault.resolve(path) }
    }
    _ = try vault.write("Travel/Japan.md", content: "# Japan\n", mode: "create", expectedRevision: nil)
    let initial = try vault.read("Travel/Japan.md")
    precondition(initial["content"] as? String == "# Japan\n")
    checks += 1
    try expect(.exists) { _ = try vault.write("Travel/Japan.md", content: "clobber", mode: "create", expectedRevision: nil) }
    try expect(.changed) { _ = try vault.write("Travel/Japan.md", content: "clobber", mode: "overwrite", expectedRevision: nil) }
    _ = try vault.write("Travel/Japan.md", content: "Mac edit", mode: "append", expectedRevision: nil)
    try expect(.changed) { _ = try vault.write("Travel/Japan.md", content: "stale phone edit", mode: "overwrite", expectedRevision: initial["revision"] as? String) }
    let current = try vault.read("Travel/Japan.md")
    precondition(current["content"] as? String == "# Japan\nMac edit")
    _ = try vault.write("Travel/Japan.md", content: "Both edits\n", mode: "overwrite", expectedRevision: current["revision"] as? String)
    checks += 1
    let reopened = VaultFiles(root: root, session: "new-app-session")
    let reopenedNote = try reopened.read("Travel/Japan.md")
    precondition(reopenedNote["content"] as? String == "Both edits\n")
    try expect(.changed) { _ = try reopened.write("Travel/Japan.md", content: "stale session", mode: "overwrite", expectedRevision: current["revision"] as? String) }
    let outside = root.appendingPathComponent("outside", isDirectory: true)
    try manager.createDirectory(at: outside, withIntermediateDirectories: true)
    try manager.createSymbolicLink(at: root.appendingPathComponent("linked"), withDestinationURL: outside)
    try expect(.invalidPath) { _ = try vault.resolve("linked/escape.md") }
    var valid = true
    let changingAccount = VaultFiles(root: root, session: "old", validateSession: { if !valid { throw VaultFailure.changed } })
    valid = false
    try expect(.changed) { _ = try changingAccount.write("wrong-account.md", content: "private", mode: "create", expectedRevision: nil) }
    precondition(!manager.fileExists(atPath: root.appendingPathComponent("wrong-account.md").path))
    let listing = try vault.list(metadataURLs: [root.appendingPathComponent("Travel/Japan.md"), outside.appendingPathComponent("../Travel/Japan.md")], limit: 100)
    precondition(listing.count == 1)
    precondition(listing.first?["path"] as? String == "Travel/Japan.md")
    checks += 1
    let sources = manager.temporaryDirectory.appendingPathComponent("lucidity-import-tests-" + UUID().uuidString)
    try manager.createDirectory(at: sources, withIntermediateDirectories: true)
    defer { try? manager.removeItem(at: sources) }
    let source = sources.appendingPathComponent("ticket.pdf")
    let document = Data("%PDF-1.4\nDisposable import test".utf8)
    try document.write(to: source)
    let imported = try vault.importDocument(from: source, folder: "Travel")
    precondition(imported["path"] as? String == "Travel/ticket.pdf")
    let duplicate = try vault.importDocument(from: source, folder: "Travel")
    precondition(duplicate["path"] as? String == "Travel/ticket (2).pdf")
    let unchangedSource = try Data(contentsOf: source)
    precondition(unchangedSource == document)
    checks += 1
    let snapshot = try vault.snapshot("Travel/ticket.pdf", cacheRoot: sources.appendingPathComponent("cache"))
    let previewData = try Data(contentsOf: snapshot)
    precondition(previewData == document)
    try Data("preview changed".utf8).write(to: snapshot)
    let unchangedDocument = try Data(contentsOf: root.appendingPathComponent("Travel/ticket.pdf"))
    precondition(unchangedDocument == document)
    checks += 1
    try expect(.invalidPath) { _ = try vault.importDocument(from: source, folder: "../outside") }
    try expect(.invalidPath) { _ = try vault.snapshot("linked/escape.pdf", cacheRoot: sources) }
    try expect(.changed) { _ = try changingAccount.importDocument(from: source, folder: "Travel") }
    let documents = try vault.list(metadataURLs: [], limit: Int.max, markdownOnly: false)
    let documentPaths = documents.map { $0["path"] ?? "unknown" }
    let rootContents = try manager.subpathsOfDirectory(atPath: root.path)
    let canonical = root.standardizedFileURL.resolvingSymlinksInPath()
    let discovered = manager.enumerator(at: canonical, includingPropertiesForKeys: [.isSymbolicLinkKey], options: [.skipsHiddenFiles, .skipsPackageDescendants])?.allObjects ?? []
    precondition(documents.count == 3, "Unexpected files: \(documentPaths); disk: \(rootContents); root: \(canonical.path); enumerated: \(discovered)")
    let onlyNotes = try vault.list(metadataURLs: [], limit: 100)
    precondition(onlyNotes.count == 1)
    checks += 1
    _ = try vault.write("Travel/Delete me.md", content: "Disposable", mode: "create", expectedRevision: nil)
    let beforeDelete = try vault.read("Travel/Delete me.md")
    let oldRevision = beforeDelete["revision"] as! String
    _ = try vault.write("Travel/Delete me.md", content: "Later edit", mode: "append", expectedRevision: nil)
    try expect(.changed) { try vault.remove("Travel/Delete me.md", expectedRevision: oldRevision) }
    let deleting = try vault.read("Travel/Delete me.md")
    let deleteRevision = deleting["revision"] as! String
    try expect(.changed) { try vault.remove("Travel/Delete me.md", expectedRevision: "") }
    try expect(.changed) { try reopened.remove("Travel/Delete me.md", expectedRevision: deleteRevision) }
    try expect(.changed) { try changingAccount.remove("Travel/Delete me.md", expectedRevision: deleteRevision) }
    try expect(.invalidPath) { try vault.remove("../outside.md", expectedRevision: deleteRevision) }
    try expect(.invalidPath) { try vault.remove("linked/escape.md", expectedRevision: deleteRevision) }
    try expect(.invalidPath) { try vault.remove("Travel/ticket.pdf", expectedRevision: deleteRevision) }
    _ = try vault.write("Folder.md/Keep.md", content: "Keep", mode: "create", expectedRevision: nil)
    try expect(.invalidPath) { try vault.remove("Folder.md", expectedRevision: deleteRevision) }
    try vault.remove("Travel/Delete me.md", expectedRevision: deleteRevision)
    precondition(!manager.fileExists(atPath: root.appendingPathComponent("Travel/Delete me.md").path))
    precondition(manager.fileExists(atPath: root.appendingPathComponent("Travel").path))
    precondition(manager.fileExists(atPath: root.appendingPathComponent("Folder.md/Keep.md").path))
    let remainingAttachment = try Data(contentsOf: root.appendingPathComponent("Travel/ticket.pdf"))
    let remainingNote = try vault.read("Travel/Japan.md")
    precondition(remainingAttachment == document)
    precondition(remainingNote["content"] as? String == "Both edits\n")
    checks += 1
    let artifactID = SHA256.hash(data: document).map { String(format: "%02x", $0) }.joined()
    let prepared = try vault.artifactSnapshot("Travel/ticket.pdf", id: artifactID, size: document.count, metadataURLs: [], cacheRoot: sources)
    precondition(prepared.path == "Travel/ticket.pdf")
    let preparedBytes = try Data(contentsOf: prepared.url)
    precondition(preparedBytes == document)
    try manager.moveItem(at: root.appendingPathComponent("Travel/ticket.pdf"), to: root.appendingPathComponent("Travel/Renamed.pdf"))
    try manager.removeItem(at: root.appendingPathComponent("Travel/ticket (2).pdf"))
    let moved = try vault.artifactSnapshot("Travel/ticket.pdf", id: artifactID, size: document.count, metadataURLs: [], cacheRoot: sources)
    precondition(moved.path == "Travel/Renamed.pdf")
    try Data("edited output".utf8).write(to: root.appendingPathComponent("Travel/Renamed.pdf"))
    try expect(.artifactUnavailable) { _ = try vault.artifactSnapshot("Travel/ticket.pdf", id: artifactID, size: document.count, metadataURLs: [], cacheRoot: sources) }
    try expect(.invalidPath) { _ = try vault.artifactSnapshot("../outside", id: artifactID, size: document.count, metadataURLs: [], cacheRoot: sources) }
    try expect(.changed) { _ = try changingAccount.artifactSnapshot("Travel/ticket.pdf", id: artifactID, size: document.count, metadataURLs: [], cacheRoot: sources) }
    checks += 2
    print("VaultFiles: \(checks) safety checks passed")
  }
}
