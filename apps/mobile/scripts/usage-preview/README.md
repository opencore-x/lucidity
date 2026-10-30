# Usage preview

Uses the production Usage sheets, query hook, percentage formatting, cache and orb. Authentication, account presence, API and provider readings are synthetic. No inference, paid requests, live account settings or production data are involved. Preview controls are separate from the sheet.

From `apps/mobile`, run `node scripts/usage-preview/start.cjs`. Metro binds only to `127.0.0.1`, using `LUCIDITY_PORT + 1` when set or 8123 otherwise; use that port in the commands below. The fixture supplies its local API URL and serves DM Sans assets from the bundle origin. Open an existing compatible debug client on a dedicated iOS simulator:

```sh
xcrun simctl launch --terminate-running-process SIMULATOR_UDID com.lucidity.app -RCT_jsLocation localhost:8123
```

Generate the native test runner from the repository root (Ruby with the `xcodeproj` gem, also bundled with CocoaPods):

```sh
ruby apps/mobile/scripts/usage-preview/create-ui-tests.rb .context/usage-ui-tests
xcodebuild test -project .context/usage-ui-tests/UsageUITests.xcodeproj \
  -scheme UsageUITests -destination 'platform=iOS Simulator,id=SIMULATOR_UDID' \
  -derivedDataPath .context/usage-ui-derived -resultBundlePath .context/usage-ui-results.xcresult \
  -only-testing:UsageUITests/UsageUITests/testUsageStates CODE_SIGNING_ALLOWED=NO
```

The state check covers loading, light/dark, cached offline readings, additional provider windows, unavailable data, Fast AI alone and account isolation. For large text, use `xcrun simctl ui SIMULATOR_UDID content_size accessibility-extra-extra-extra-large`, run only `testLargeText`, inspect its screenshots, then restore `content_size large`. Use a fresh result-bundle path each run.

For Android, use a disposable emulator overlay (`-read-only -no-snapshot`), set `debug_http_host` in the app's default shared preferences to `10.0.2.2:8123`, and launch the existing debug client. This is a plain React Native client, not an Expo development-client deep link. Run `ADB=/path/to/adb python3 apps/mobile/scripts/usage-preview/android-check.py emulator-SERIAL .context/usage-android` from the repository root. The checker only accepts emulators. Stop the preview servers and devices you started when finished.

Verified 24 October 2026: the iPhone 17 Pro / iOS 26.5 state checks and corrected largest-text layout passed. Original screenshots and result bundles are in `.context/usage-ios-shots`, `.context/usage-ui-results-2.xcresult`, and `.context/usage-ui-large-fixed.xcresult`. The initial large-text interaction test passed despite visual clipping; screenshots led to the vertical layout correction. The Android Hermes bundle compiles. Native verification is pending: the emulator took several minutes to boot, then its System UI stopped responding before the preview could be inspected. The attempted checker and screenshot are retained under `.context/usage-android` and `.context/usage-android-current.png`.

## Loading timing checks, 30 October 2026

These scenarios clear cached readings when selected:

- `staggered`: Fast AI arrives at 250 ms, Claude at 2.5 seconds, Codex at 4.5 seconds. The orb stays visible until all three finish.
- `slow-provider`: Codex takes 10 seconds. The six-second fallback reveals Fast AI and Claude, with Codex still checking; Codex fills in later without hiding the other bars.
- `failed-provider`: Codex fails after 4.5 seconds. Show the successful readings with its error notice.

The shared loading hook has deterministic tests for the deadline, partial arrivals, failed providers, cached refreshes, closing/reopening and switching accounts. Run `node --import tsx --test hooks/useUsageLoading.test.ts lib/aiUsage.test.ts lib/thinkingOrb.test.ts` from `apps/mobile`.

The existing iPad Pro 13-inch (M5), iOS 26.5 development client displayed the 160-point orb without clipping in dark and light appearance. Native accessibility snapshots confirmed staggered readings stayed hidden, the six-second fallback showed available readings, and Codex appeared after its delayed completion. Captures and snapshots are retained in `.context/usage-wait`; selected captures are linked in the design references. TypeScript, focused lint, 14 usage/orb tests and the Android Hermes preview bundle passed. This check did not cover iPhone, larger text or native Android rendering; the earlier Android emulator blocker remains unresolved.
