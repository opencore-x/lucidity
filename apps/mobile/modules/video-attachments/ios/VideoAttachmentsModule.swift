import ExpoModulesCore
import AVKit

public class VideoAttachmentsModule: Module {
  private var sessions: [String: AVAssetExportSession] = [:]
  private let lock = NSLock()
  private var cancelled: Set<String> = []
  private var invalidated = false
  public func definition() -> ModuleDefinition {
    Name("VideoAttachments")
    AsyncFunction("prepare") { (uri: String, id: String) async throws -> [String: Any] in
      guard UUID(uuidString: id) != nil, let source = URL(string: uri), source.isFileURL else {
        throw NSError(domain: "Video", code: 1, userInfo: [NSLocalizedDescriptionKey: "Choose a local video file."])
      }
      let root = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("video-attachments")
      let directory = root.appendingPathComponent(id)
      guard !FileManager.default.fileExists(atPath: directory.path) else {
        throw NSError(domain: "Video", code: 9, userInfo: [NSLocalizedDescriptionKey: "This video was already prepared."])
      }
      defer { self.clearSession(id) }
      do {
        let result = try await VideoPreparation.export(source: source, directory: directory) { try self.setSession($0, id: id) }
        return ["uri": result.uri, "thumbnailUri": result.thumbnailUri, "duration": result.duration, "size": result.size]
      } catch {
        try? FileManager.default.removeItem(at: directory)
        throw error
      }
    }
    Function("progress") { (id: String) -> Double in
      self.lock.lock(); defer { self.lock.unlock() }
      return Double(self.sessions[id]?.progress ?? 0)
    }
    Function("cancel") { (id: String) in
      self.lock.lock(); defer { self.lock.unlock() }
      self.cancelled.insert(id)
      self.sessions[id]?.cancelExport()
    }
    AsyncFunction("play") { (uri: String) in
      guard let url = URL(string: uri), url.isFileURL,
        let presenter = self.appContext?.utilities?.currentViewController(),
        FileManager.default.fileExists(atPath: url.path) else {
          throw NSError(domain: "Video", code: 8, userInfo: [NSLocalizedDescriptionKey: "This video is no longer available."])
        }
      let controller = AVPlayerViewController()
      controller.player = AVPlayer(url: url)
      presenter.present(controller, animated: true) { controller.player?.play() }
    }.runOnQueue(.main)
    OnDestroy {
      self.lock.lock(); defer { self.lock.unlock() }
      self.invalidated = true
      self.sessions.values.forEach { $0.cancelExport() }
      self.sessions.removeAll()
    }
  }
  private func setSession(_ session: AVAssetExportSession, id: String) throws {
    lock.lock(); defer { lock.unlock() }
    if invalidated || cancelled.contains(id) { throw CancellationError() }
    sessions[id] = session
  }
  private func clearSession(_ id: String) {
    lock.lock(); defer { lock.unlock() }
    sessions.removeValue(forKey: id)
    cancelled.remove(id)
  }
}
