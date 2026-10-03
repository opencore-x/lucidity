# Native Goals preview

Uses the real Deck, goal card, editor, progress and permission screens, Goals API, Card Studio preferences and disposable PostgreSQL. Authentication, Lucid chat, notifications and navigation to unrelated sources are fixtures. No model runs, real account changes or recurring jobs are started.

## Start

Build `@lucidity/shared` and `@lucidity/db`. Create a disposable local PostgreSQL database whose name ends in `_goals_preview`. The server **resets this database** on every startup and refuses remote hosts or other names.

From the repository root, in separate terminals:

```sh
TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55439/lucidity_goals_preview \
  pnpm --filter @lucidity/api exec tsx ../mobile/scripts/goals-preview/server.mts
```

```sh
cd apps/mobile
APP_ENV=development node scripts/goals-preview/start.cjs
```

The API binds to 127.0.0.1:3127; Metro binds to 127.0.0.1:8107. Fonts are served by the fixture API. Use a dedicated simulator with a compatible Lucidity debug client installed. Leave the real phone's Metro and account untouched.

```sh
xcrun simctl launch --terminate-running-process SIMULATOR_UUID \
  com.lucidity.app -RCT_jsLocation localhost:8107
```

## iOS checks

Requires Xcode and Ruby's `xcodeproj` gem (also available with CocoaPods). Generate a standalone UI test runner; a compatible installed app needs no native rebuild:

```sh
ruby apps/mobile/scripts/goals-preview/create-ui-tests.rb .context/goals/ui-tests
xcodebuild test \
  -project .context/goals/ui-tests/GoalsUITests.xcodeproj \
  -scheme GoalsUITests \
  -destination 'platform=iOS Simulator,id=SIMULATOR_UUID' \
  -only-testing:GoalsUITests/GoalsUITests/testGoalCardEditEvidenceAndCreation \
  -derivedDataPath .context/goals/ui-derived \
  -resultBundlePath .context/goals/ui-results.xcresult \
  CODE_SIGNING_ALLOWED=NO
```

Start with a freshly seeded API and the synthetic account's card on its front. The scenario covers light/dark appearances, keyboard dismissal, unchanged card height, unsaved edit retention across flips, explicit save, evidence and link display, approval and cancellation through the real API, and yearly goal creation. Screenshots are XCTest attachments. Use a new result-bundle path for repeat runs.

The fixture displays an October launch example; its actual dates use the current month so the API can record a daily check without a fake clock. It also exposes `POST /__preview/propose` to create one synthetic draft proposal. This endpoint exists only in the local fixture server.

For large text, use a fresh fixture, give the example a long title through its editor, and run the second scenario:

```sh
xcrun simctl ui SIMULATOR_UUID content_size accessibility-extra-extra-extra-large
xcodebuild test \
  -project .context/goals/ui-tests/GoalsUITests.xcodeproj \
  -scheme GoalsUITests \
  -destination 'platform=iOS Simulator,id=SIMULATOR_UUID' \
  -only-testing:GoalsUITests/GoalsUITests/testLargeTextKeepsGoalActionsReachable \
  -derivedDataPath .context/goals/ui-derived \
  -resultBundlePath .context/goals/ui-large.xcresult \
  CODE_SIGNING_ALLOWED=NO
xcrun simctl ui SIMULATOR_UUID content_size large
```

The fixed card caps text scaling at 1.6 and scrolls its content so actions remain reachable. Full goal screens retain unrestricted system text scaling.

```sh
xcrun xcresulttool export attachments --path .context/goals/ui-results.xcresult \
  --output-path .context/goals/attachments
```

## Android and remaining validation

The Android Hermes bundle compiles; the fixture resolves Android components and uses `10.0.2.2:3127` for its API. Use a disposable emulator overlay with a compatible SDK 57 debug client; set its debug server to `10.0.2.2:8107`. Never repoint a physical phone for this fixture.

This is a plain React Native debug client, so an Expo development-client deep link does not configure it. In the disposable emulator, set `debug_http_host` in `/data/user/0/com.lucidity.app/shared_prefs/com.lucidity.app_preferences.xml` through `adb shell run-as com.lucidity.app`, then force-stop and relaunch. The `ReactNativeDevPrefs.xml` file is not the host preference. As a fallback, `adb -s EMULATOR_SERIAL reverse tcp:8081 tcp:8107` maps the default packager port for that emulator only. The fixture suppresses the specific missing Expo devtools websocket warning, whose banner otherwise blocks the bottom of the form.

The repeatable interaction script targets the 1080×2400 Medium Phone emulator. Run it with a freshly seeded fixture and the app open on the Deck. `ADB` can be an absolute path if the Android SDK is not on `PATH`:

```sh
python3 apps/mobile/scripts/goals-preview/android-check.py emulator-5564 .context/goals
python3 apps/mobile/scripts/goals-preview/android-check.py emulator-5564 .context/goals large
```

The large-text scenario changes only the synthetic goal titles, sets font scale to 2.0 and restores the emulator's previous setting afterward. Screenshots are saved directly to the chosen output directory.

On 3 October 2026 the iOS scenarios passed on iPhone 17 Pro / iOS 26.5, including the largest accessibility text size and a long title. Android 16 / API 36.1 also passed creation, yearly review defaults, editing, keyboard dismissal, unsaved flip retention, evidence/context display and approval/cancellation. Its long-title check passed at font scale 2.0. The repository Android checker reports the same missing icons/screens on the baseline and this branch, with no new Goals finding.

Source navigation, private iCloud note access and real Lucid discussions still need a connected-account trial. The backend and daemon tests cover actual source changes, access revocation, reopened tasks, private draft boundaries, cancellation and duplicate execution; model quality is not established by the fixture.

Stop only the preview processes and dedicated simulator you started. Keep useful screenshots in `.context/`.
