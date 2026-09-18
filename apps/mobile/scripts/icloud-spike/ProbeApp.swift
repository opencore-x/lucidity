import SwiftUI
import CryptoKit

/// Disposable device proof. Separate bundle ID preserves the installed Lucidity
/// app and its local data. This touches only the named validation note below.
@main
struct VaultProbeApp: App {
  @State private var report = "Checking iCloud…"
  @State private var metadata = VaultMetadata()
  var body: some Scene {
    WindowGroup {
      ScrollView {
        VStack(alignment: .leading, spacing: 20) {
          Text("Lucidity iCloud proof").font(.title)
          Text(report).textSelection(.enabled)
          Button("Run again") { run() }
        }.padding()
      }.task { run() }
    }
  }

  private func run() {
    Task {
      let coreResult = await Task.detached { Self.probe() }.value
      let discovery: String = await withCheckedContinuation { continuation in
        DispatchQueue.main.async {
          guard let container = FileManager.default.url(forUbiquityContainerIdentifier: "iCloud.my.lucidity") else {
            continuation.resume(returning: "Metadata: container unavailable")
            return
          }
          metadata.load(root: container.appendingPathComponent("Documents"), session: "device-proof") { result in
            switch result {
            case .success(let urls):
              continuation.resume(returning: "Metadata gathered: \(urls.count) URLs; attachment discovered: \(urls.contains { $0.lastPathComponent == "Attachment proof.pdf" })")
            case .failure: continuation.resume(returning: "Metadata: failed to gather")
            }
          }
        }
      }
      let result = coreResult + "\n" + discovery
      report = result
      print("LUCIDITY_VAULT_PROBE: \(result)")
      if let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first {
        try? result.write(to: documents.appendingPathComponent("probe-report.txt"), atomically: true, encoding: .utf8)
      }
    }
  }

  private static func probe() -> String {
    do {
      let manager = FileManager.default
      guard let token = manager.ubiquityIdentityToken,
            let container = manager.url(forUbiquityContainerIdentifier: "iCloud.my.lucidity") else {
        return "UNAVAILABLE: iCloud account/container access is not available."
      }
      let root = container.appendingPathComponent("Documents", isDirectory: true)
      try manager.createDirectory(at: root, withIntermediateDirectories: true)
      let files = VaultFiles(root: root, session: "device-proof", validateSession: {
        guard manager.ubiquityIdentityToken?.isEqual(token) == true else { throw VaultFailure.changed }
      })
      let path = "Lucidity Validation/Device round trip.md"
      let url = try files.resolve(path)
      let exists = manager.fileExists(atPath: url.path)
      if !exists {
        // .icloud placeholders can report fileExists=false. A coordinated
        // create still refuses an existing file; never overwrite on reinstall.
        do { _ = try files.write(path, content: "# Lucidity device proof\n\nCreated on iPhone.\n", mode: "create", expectedRevision: nil) }
        catch VaultFailure.exists { }
      }
      let note = try files.read(path)
      // A second disposable Markdown file distinguishes transport delays from
      // document-import behavior. Never overwrite on subsequent runs.
      do { _ = try files.write("Lucidity Validation/Sync marker.md", content: "# Disposable sync marker\n", mode: "create", expectedRevision: nil) }
      catch VaultFailure.exists { }
      let text = note["content"] as? String ?? ""
      let attachmentPath = "Lucidity Validation/Attachment proof.pdf"
      let attachmentURL = try files.resolve(attachmentPath, markdownOnly: false)
      let cloudAttachment = try? attachmentURL.resourceValues(forKeys: [.isUbiquitousItemKey])
      if !manager.fileExists(atPath: attachmentURL.path) && cloudAttachment?.isUbiquitousItem != true {
        let staging = manager.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try manager.createDirectory(at: staging, withIntermediateDirectories: true)
        defer { try? manager.removeItem(at: staging) }
        let source = staging.appendingPathComponent("Attachment proof.pdf")
        let renderer = UIGraphicsPDFRenderer(bounds: CGRect(x: 0, y: 0, width: 300, height: 180))
        let data = renderer.pdfData { context in
          context.beginPage()
          ("Lucidity disposable attachment proof" as NSString).draw(at: CGPoint(x: 20, y: 60), withAttributes: [.font: UIFont.systemFont(ofSize: 13)])
        }
        try data.write(to: source)
        _ = try files.importDocument(from: source, folder: "Lucidity Validation")
      }
      let previewCache = manager.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("ProofSnapshots")
      let snapshot = try files.snapshot(attachmentPath, cacheRoot: previewCache)
      defer { try? manager.removeItem(at: snapshot.deletingLastPathComponent()) }
      let digest = SHA256.hash(data: try Data(contentsOf: snapshot)).map { String(format: "%02x", $0) }.joined()
      let attachment = try files.entry(attachmentURL, path: attachmentPath)
      let filesFound = try files.list(metadataURLs: [], limit: Int.max, markdownOnly: false)
      let diagnostics = try attachmentURL.resourceValues(forKeys: [.isHiddenKey, .isUbiquitousItemKey, .ubiquitousItemUploadingErrorKey])
      return "PASS: \(exists ? "reopened existing" : "created/read") validation note.\nUploaded: \(note["uploaded"] ?? false)\nAttachment SHA256: \(digest)\nAttachment uploaded: \(attachment["uploaded"] ?? false)\nAttachment cloud: \(diagnostics.isUbiquitousItem ?? false)\nAttachment hidden: \(diagnostics.isHidden ?? false)\nAttachment upload error: \(diagnostics.ubiquitousItemUploadingError != nil)\nAttachment listed: \(filesFound.contains { $0["path"] as? String == attachmentPath })\nVisible files: \(filesFound.count)\n\n\(text)"
    } catch {
      return "FAILED: \(error.localizedDescription)"
    }
  }
}
