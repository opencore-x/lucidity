import UIKit
import AVFoundation
@main class App: UIResponder, UIApplicationDelegate {
  var window: UIWindow?
  func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
    let window = UIWindow(frame: UIScreen.main.bounds)
    let controller = UIViewController()
    controller.view.backgroundColor = .systemBackground
    window.rootViewController = controller
    window.makeKeyAndVisible()
    self.window = window
    Task {
      var receipts: [[String: Any]] = []
      let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
      for name in ["large", "small", "portrait"] {
        do {
          let source = Bundle.main.url(forResource: name, withExtension: "mp4")!
          let result = try await VideoPreparation.export(source: source, directory: docs.appendingPathComponent(name)) { _ in }
          let asset = AVURLAsset(url: URL(string: result.uri)!)
          let track = try await asset.loadTracks(withMediaType: .video).first!
          let size = try await track.load(.naturalSize)
          let fps = try await track.load(.nominalFrameRate)
          let transform = try await track.load(.preferredTransform)
          let audio = try await asset.loadTracks(withMediaType: .audio)
          receipts.append(["name": name, "width": size.width, "height": size.height, "fps": fps, "audio": !audio.isEmpty, "bytes": result.size, "transform": NSCoder.string(for: transform)])
        } catch { receipts.append(["name": name, "error": error.localizedDescription]) }
      }
      try! JSONSerialization.data(withJSONObject: receipts, options: .prettyPrinted).write(to: docs.appendingPathComponent("results.json"))
      let label = UILabel(frame: controller.view.bounds)
      label.text = "Video checks finished"; label.textAlignment = .center
      controller.view.addSubview(label)
    }
    return true
  }
}
