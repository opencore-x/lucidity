import AVFoundation
import UIKit

struct PreparedVideo {
  let uri: String
  let thumbnailUri: String
  let duration: Double
  let size: Int
}

enum VideoPreparation {
  static func export(source: URL, directory: URL, onSession: (AVAssetExportSession) throws -> Void) async throws -> PreparedVideo {
    let asset = AVURLAsset(url: source)
    let duration = try await asset.load(.duration)
    guard duration.seconds.isFinite, duration.seconds > 0, duration.seconds <= 120 else {
      throw NSError(domain: "Video", code: 1, userInfo: [NSLocalizedDescriptionKey: "Choose a video of up to 2 minutes."])
    }
    guard let track = try await asset.loadTracks(withMediaType: .video).first else {
      throw NSError(domain: "Video", code: 2, userInfo: [NSLocalizedDescriptionKey: "This file has no video track."])
    }
    let natural = try await track.load(.naturalSize)
    let transform = try await track.load(.preferredTransform)
    let fps = try await track.load(.nominalFrameRate)
    let bounds = CGRect(origin: .zero, size: natural).applying(transform)
    let width = abs(bounds.width), height = abs(bounds.height)
    guard width > 0, height > 0 else { throw NSError(domain: "Video", code: 3) }
    let scale = min(1, 1920 / max(width, height), 1080 / min(width, height))
    let render = CGSize(width: max(2, floor(width * scale / 2) * 2), height: max(2, floor(height * scale / 2) * 2))
    let composition = AVMutableVideoComposition()
    composition.renderSize = render
    composition.frameDuration = CMTime(seconds: 1 / Double(fps > 0 ? min(fps, 30) : 30), preferredTimescale: 60000)
    let instruction = AVMutableVideoCompositionInstruction()
    instruction.timeRange = CMTimeRange(start: .zero, duration: duration)
    let layer = AVMutableVideoCompositionLayerInstruction(assetTrack: track)
    layer.setTransform(transform.concatenating(CGAffineTransform(translationX: -bounds.minX, y: -bounds.minY)).concatenating(CGAffineTransform(scaleX: render.width / width, y: render.height / height)), at: .zero)
    instruction.layerInstructions = [layer]
    composition.instructions = [instruction]
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    let output = directory.appendingPathComponent("video.mp4")
    guard let session = AVAssetExportSession(asset: asset, presetName: AVAssetExportPresetHighestQuality) else { throw NSError(domain: "Video", code: 4) }
    session.videoComposition = composition
    session.outputURL = output
    session.outputFileType = .mp4
    session.shouldOptimizeForNetworkUse = true
    try onSession(session)
    await session.export()
    guard session.status == .completed else {
      throw session.error ?? NSError(domain: "Video", code: 5, userInfo: [NSLocalizedDescriptionKey: "Video preparation was cancelled."])
    }
    let size = try output.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
    guard size > 0, size <= 100 * 1024 * 1024 else {
      throw NSError(domain: "Video", code: 6, userInfo: [NSLocalizedDescriptionKey: "The prepared video exceeds 100 MB. Choose a shorter clip."])
    }
    let generator = AVAssetImageGenerator(asset: AVURLAsset(url: output))
    generator.appliesPreferredTrackTransform = true
    generator.maximumSize = CGSize(width: 480, height: 480)
    let image = try await generator.image(at: .zero).image
    let thumbnail = directory.appendingPathComponent("thumbnail.jpg")
    guard let data = UIImage(cgImage: image).jpegData(compressionQuality: 0.8) else { throw NSError(domain: "Video", code: 7) }
    try data.write(to: thumbnail)
    return PreparedVideo(uri: output.absoluteString, thumbnailUri: thumbnail.absoluteString, duration: duration.seconds, size: size)
  }
}
