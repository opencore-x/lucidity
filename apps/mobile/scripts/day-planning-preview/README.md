# Native daily planning preview

Uses the real planning screen, native Expo UI controls, floating tab bar, native
stack, Dashboard, Today planning, Due today, Deck, task sheet, SQLite drafts, API routes and PostgreSQL migrations.
Authentication, speech recognition, AI responses, notifications and unrelated
navigation destinations are fixtures. No paid provider calls.
The model fixture replaces `day-plan-thinking`; extraction and matching responses still pass through the real `/context`, `/candidates` and `/review` routes. It is for native interaction checks, not assessing free-form model quality.
The first successful save loses its response intentionally, so Retry exercises
the server's mutation idempotency. This does not verify the microphone, a live
provider or real account access. Chat and Search destinations are placeholders.

Run on a dedicated local simulator with an existing compatible Lucidity native
client installed. The normal phone Metro can remain on 8098. Do not point a real
account or phone at this fixture.

## Start

Build the shared packages first. Create a disposable local PostgreSQL database
whose name ends in `_day_plan_preview`. The server **resets that database** on
startup and refuses remote hosts or other names.

From the repository root, in separate terminals:

```sh
TEST_DATABASE_URL=postgresql://127.0.0.1:55349/lucidity_day_plan_preview \
  pnpm --filter @lucidity/api exec tsx ../mobile/scripts/day-planning-preview/server.mts
```

```sh
cd apps/mobile
APP_ENV=development node scripts/day-planning-preview/start.cjs
```

The API binds to 127.0.0.1:3121; preview Metro binds to 127.0.0.1:8097.
Fonts are served by the fixture API because standalone Metro does not use Expo
CLI's monorepo asset handling. The Android fixture uses the emulator's 10.0.2.2.

```sh
xcrun simctl launch --terminate-running-process SIMULATOR_UUID \
  com.lucidity.app -RCT_jsLocation localhost:8097
```

## iOS regression checks

Requires Xcode and Ruby's `xcodeproj` gem (also installed with CocoaPods).
Generate only a UI test runner; no native app rebuild is needed:

```sh
ruby apps/mobile/scripts/day-planning-preview/create-ui-tests.rb .context/day-plan-ui-tests
xcodebuild test \
  -project .context/day-plan-ui-tests/DayPlanningUITests.xcodeproj \
  -scheme DayPlanningUITests \
  -destination 'platform=iOS Simulator,id=SIMULATOR_UUID' \
  -derivedDataPath .context/day-plan-ui-derived \
  -resultBundlePath .context/day-plan-ui-results.xcresult \
  CODE_SIGNING_ALLOWED=NO
```

Run the full suite against a freshly started fixture database and no saved draft
in this simulator's app. The first test creates the plan used by the second.
Tests start on Dashboard, open planning through its Today icon, and cover the Due today footer and return from Deck, closing/resuming a draft, the
separate task picker, immediate recording state, existing-task linking, focus,
lost-save retry, completion/undo, reopening, fast native typing, SQLite recovery
while the API is unavailable, and opening the real task sheet. The test runner
disables Xcode 26’s animation-idle heuristic when available because it waits
indefinitely on the floating bar. Explicit element waits and interaction checks
remain enabled; production animations are unchanged.
The third scenario clears only the synthetic user's plan and checks first-tap
typing, closing/resuming, review and explicit draft discard. It leaves no plan
or draft, ready for another visual review.

The fourth scenario injects a failed interpretation and verifies that its message
stays beside Review, preserves the words, and allows a successful retry. The fifth
checks Speak as the empty primary action, spoken/typed Clear and Undo, keyboard
dismissal, persisted empty text after reopening, and manual task selection. Run
them as `test04ReviewFailureStaysBesideAction` and
`test05SpeakWhenEmptyAndClearWords`. The fixture's
`POST /__preview/interpretation/unavailable` and `/available` endpoints switch only
interpretation failures; ordinary task reads keep working.

The sixth scenario, `test06StopThinkingKeepsWordsAndAllowsRetry`, delays the model response through `POST /__preview/interpretation/slow`, verifies Stop retains the exact typed words, then restores `/available` and retries. It also captures the thinking progress state for contrast inspection. The simulated delay is 12 seconds; it does not call Claude or Codex.

Repeat the third scenario at an accessibility text size to check that the writing
surface, wrapping task titles and primary actions remain usable:

```sh
xcrun simctl ui SIMULATOR_UUID content_size accessibility-large
xcodebuild test \
  -project .context/day-plan-ui-tests/DayPlanningUITests.xcodeproj \
  -scheme DayPlanningUITests \
  -destination 'platform=iOS Simulator,id=SIMULATOR_UUID' \
  -only-testing:DayPlanningUITests/DayPlanningUITests/test03TypingAndClosingDraft \
  -derivedDataPath .context/day-plan-ui-derived \
  -resultBundlePath .context/day-plan-large-text-results.xcresult \
  CODE_SIGNING_ALLOWED=NO
xcrun simctl ui SIMULATOR_UUID content_size large
```

Use a new result-bundle path on repeat runs. Screenshots are XCTest attachments:

```sh
xcrun xcresulttool export attachments --path .context/day-plan-ui-results.xcresult \
  --output-path .context/day-plan-ui-attachments
```

If a failed test leaves the fixture offline, restore it before inspection:

```sh
curl -X POST http://127.0.0.1:3121/__preview/network/online
```

Stop these two fixture processes and remove only the dedicated simulator and
derived data after inspection. Keep useful screenshots with dated provenance in
`docs/assets/ui/`. Never delete another workspace's simulator or build artifacts.

## Android inspection

Use an emulator with an existing compatible SDK 57 Lucidity debug client. For
an existing AVD, start a disposable overlay so fixture data never replaces its
normal app state:

```sh
emulator -avd YOUR_AVD -port 5580 -read-only -no-snapshot -memory 2048 -cores 2
```

In that emulator's React Native developer settings, set the debug server host to
`10.0.2.2:8097`, then reload. This is stored in the default shared preferences
(`com.lucidity.app_preferences.xml`), not `ReactNativeDevPrefs.xml`. The fixture
automatically uses `10.0.2.2:3121` for the local API. Do not change a physical
phone's settings or its app data for this fixture.

Check both appearances, first-tap typing/recording, review, task selection, the
intentional failed-save response and Retry, completion/undo, and cold reopening.
With the native keyboard visible, edit a task title and tap Save; read back the
saved title to verify both input and action accessibility. Also check capture's
Review action above the keyboard. These use real native controls and local
storage, with synthetic speech/model responses.

Capture originals with `adb -s emulator-5580 exec-out screencap -p > .context/NAME.png`.
Finish with `adb -s emulator-5580 emu kill` and stop only the two fixture servers.
Do not delete the existing AVD. The 28 September Android 16 / API 36.1 pass and
its focused fixes are recorded in [daily planning](../../../../docs/daily-planning.md).
