# Native task sheet preview

This fixture renders the production iOS and Android task sheets and task handoff screen with synthetic tasks, projects and goals. API writes stay in memory. Authentication, navigation, computer availability and worker dispatch are fixtures; no model runs or real workspaces are created.

From `apps/mobile`, start the isolated Metro server:

```sh
APP_ENV=development EXPO_PUBLIC_API_URL=http://127.0.0.1:55490 EXPO_PUBLIC_TASK_SYNC_ENABLED=0 node scripts/android-task-preview/start.cjs
```

Use a dedicated simulator with a compatible Lucidity debug client already installed. Leave the real phone's Metro and account untouched.

```sh
xcrun simctl launch --terminate-running-process SIMULATOR_UUID \
  com.lucidity.app -RCT_jsLocation localhost:8099
```

The standalone iOS UI runner requires Xcode and a Ruby environment with the `xcodeproj` gem:

```sh
ruby apps/mobile/scripts/android-task-preview/create-ui-tests.rb .context/task-sheet/ui-tests
xcodebuild test \
  -project .context/task-sheet/ui-tests/TaskSheetUITests.xcodeproj \
  -scheme TaskSheetUITests \
  -destination 'platform=iOS Simulator,id=SIMULATOR_UUID' \
  -derivedDataPath .context/task-sheet/ui-derived \
  -resultBundlePath .context/task-sheet/results.xcresult \
  CODE_SIGNING_ALLOWED=NO
```

The five scenarios cover status changes and repeated menu opening, multiple goal links, unlinking, readable description editing and saving, the head mark's placement, both handoff paths, light/dark themes, read-only tasks and offline start controls. Screenshots are XCTest attachments. Use a new result path for each run.

For Android, set the disposable emulator's `debug_http_host` to `10.0.2.2:8099` in the app's `shared_prefs/com.lucidity.app_preferences.xml`, then relaunch. This is a plain React Native debug client; an Expo development-client link does not configure its packager. The fixture buttons allow changing theme, opening a read-only task, failing the next save and disconnecting the synthetic computer. Check the Goal row, both Lucid destinations, description editor and offline buttons. Repeat at system font scale 1.4 and restore the setting afterward.

The native checks exercise the real UI and handoff controller with local adapters. The pure handoff tests verify worker creation order, retained drafts, access loss, account/computer changes and bounded task context. A live model turn and store-installed app remain separate integration checks.

The Trash deletion fixture seeds one synthetic task dated 25 October 2026. `testTrashPermanentDeletion` uses the development client (`com.lucidity.app.dev`) and checks the scheduled deletion label, confirmation, cancellation and successful removal in both appearances. Run it with `-only-testing:TaskSheetUITests/TaskSheetUITests/testTrashPermanentDeletion`. The API adapter deletes only in-memory fixture content; the PostgreSQL integration suite separately verifies authorization, subtree cleanup, identity reservations and retention boundaries.
