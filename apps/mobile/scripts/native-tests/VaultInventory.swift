import Foundation

@main
enum VaultInventory {
  static func main() throws {
    let root = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
    let vault = VaultFiles(root: root, session: "read-only-inventory")
    let files = try vault.list(metadataURLs: [], limit: Int.max, markdownOnly: false)
    let notes = files.filter { ($0["path"] as? String)?.lowercased().hasSuffix(".md") == true }
    var readable = 0
    for note in notes {
      _ = try vault.read(note["path"] as! String)
      readable += 1
    }
    print("Native inventory: \(files.count) visible files; \(readable) readable Markdown notes. No writes performed.")
  }
}
