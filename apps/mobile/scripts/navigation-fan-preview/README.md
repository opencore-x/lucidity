# Native navigation fan verification

This fixture renders the production `LucidTabBar`, menu, gestures, geometry,
materials and destination matching. Account membership, saved tab choices,
voice settings and routing use synthetic in-memory adapters. It does not sign
in, change preferences or visit live destinations.

Start Metro from the repository root:

```sh
node apps/mobile/scripts/navigation-fan-preview/metro.config.cjs
```

Use a disposable iOS debug client with the checkout's Expo, React Native, Blur,
Linear Gradient, Haptics, Masked View, Gesture Handler, Reanimated, Worklets, SVG
and Safe Area Context versions. Its debug bundle URL is:
`http://localhost:8108/apps/mobile/scripts/navigation-fan-preview/index.bundle?platform=ios&dev=true&minify=false`.
The XCTest runner expects bundle ID `com.lucidity.fan-preview`.

Generate the test project with a Ruby environment containing `xcodeproj`:

```sh
ruby apps/mobile/scripts/navigation-fan-preview/create-ui-tests.rb .context/fan-ui-tests
xcrun simctl uninstall SIMULATOR_ID com.lucidity.fan-ui-tests.xctrunner
xcodebuild test -project .context/fan-ui-tests/FanUITests.xcodeproj \
  -scheme FanUITests -destination 'platform=iOS Simulator,id=SIMULATOR_ID' \
  -derivedDataPath .context/fan-ui-runner CODE_SIGNING_ALLOWED=NO
```

Run at normal and accessibility text sizes. Uninstall the disposable runner
between runs so the simulator uses its newly built test code. The test runner
uses the existing Today fixture’s Xcode 26 idle-animation workaround; app
animations stay enabled. Orientation is established before launch. Tests cover a stationary bar,
menu destinations, utility actions, repeated opening, outside/trigger dismissal,
minimum targets, long-menu scrolling and landscape. Native screenshots are
retained as XCTest attachments. Manual VoiceOver and physical-device acceptance
are separate checks; this isolated fixture does not verify the full app shell.

Verified on 24 November 2026 with an iPhone 17 Pro simulator running iOS 26.5:
both navigation and landscape long-menu checks passed at normal (`large`) and
enlarged (`accessibility-large`) text sizes. Set these with
`xcrun simctl ui SIMULATOR_ID content_size SIZE`. The native client build,
mobile typecheck and focused lint also passed. The screenshot is retained at
`docs/assets/ui/2026-11-24/navigation-fan-iphone.png`.
