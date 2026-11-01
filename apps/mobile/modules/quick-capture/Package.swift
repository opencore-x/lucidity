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
    // Expo wrappers and ActivityKit/UIKit integration are built by CocoaPods in
    // the iOS client. This macOS test target exercises the shared capture core.
    .target(name: "QuickCapture", path: "ios", exclude: [
      "QuickCaptureModule.swift", "WatchCaptureModule.swift", "QuickCapture.podspec",
      "CodingActivityModule.swift", "CodingActivityCoordinator.swift", "CodingActivityAttributes.swift",
    ]),
    .target(name: "QuickCaptureIntents", dependencies: ["QuickCapture"], path: "native"),
    .testTarget(name: "QuickCaptureTests", dependencies: ["QuickCapture"], path: "Tests"),
  ]
)
