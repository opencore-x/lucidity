// swift-tools-version: 5.9
import PackageDescription

// Lightweight native verification without rebuilding React Native. The Expo
// module is compiled by CocoaPods; the exact client/store/intent sources are
// also built here so their behavior can be tested with controlled networking.
let package = Package(
  name: "QuickCapture",
  platforms: [.iOS(.v17), .macOS(.v14)],
  products: [.library(name: "QuickCapture", targets: ["QuickCapture"])],
  targets: [
    .target(name: "QuickCapture", path: "ios", exclude: ["QuickCaptureModule.swift", "WatchCaptureModule.swift", "QuickCapture.podspec"]),
    .target(name: "QuickCaptureIntents", dependencies: ["QuickCapture"], path: "native"),
    .testTarget(name: "QuickCaptureTests", dependencies: ["QuickCapture"], path: "Tests"),
  ]
)
