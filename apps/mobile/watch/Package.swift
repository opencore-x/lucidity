// swift-tools-version: 5.9
import PackageDescription
let package = Package(
  name: "WatchCaptureCore",
  platforms: [.macOS(.v13), .watchOS(.v10)],
  products: [.library(name: "WatchCaptureCore", targets: ["WatchCaptureCore"])],
  targets: [
    .target(name: "WatchCaptureCore", path: "Core"),
    .testTarget(name: "WatchCaptureCoreTests", dependencies: ["WatchCaptureCore"], path: "Tests"),
  ]
)
