# Empty coding conversations

The reusable [Code keyboard workflow](../../../../.github/workflows/code-keyboard.yml)
runs this fixture on the dedicated Mac mini runner and a GitHub-hosted Android runner. It builds
fresh debug clients from the candidate source, runs the complete iPhone suite at
normal and accessibility-large text, and runs the Android eight-Send matrix.
Screenshots, iPhone xcresult bundles and logs are retained for 30 days, including
on failure. No provider, signing or production secrets are passed to these jobs.
The workflow can also be dispatched explicitly for an early check on a risky
feature branch. A manual early run is diagnostic, not a release approval.

This automation requires working GitHub Actions billing. Its initial hosted run
must be verified before calling the new runner setup accepted; the local results
below establish the fixture, not this fresh-runner build pipeline.

The synthetic room client must support the production composer's `activity('input')`
call. A missing activity method throws on typing and can dismiss the keyboard before
the Send assertions, even when the tap-only tip check passes.

Run from the repository root with `LUCIDITY_PORT=4380 node apps/mobile/scripts/code-empty-preview/metro.config.cjs`, then launch an installed compatible simulator client with `xcrun simctl launch --terminate-running-process UDID com.lucidity.app.dev -RCT_jsLocation localhost:4381`.

The menu opens Main, Worktree, loading Main, creating a worktree, running setup, a setup failure and a populated history; Appearance switches light/dark. It renders the production chat surface, composer and empty state. Sending adds a synthetic local message; Retry setup changes to the ready worktree. Services, model choices and floating session controls are synthetic. A noninteractive placeholder uses the bottom navigation's real geometry. No live messages or worktrees are created. The font endpoint uses port 4381.

For tagged replies on either platform, open **Tagged reply**, type a draft, then long-press either saved message. Check that Reply sits beside Copy and Select Text, opens the keyboard, and preserves the draft. The reference should stay visible after Send. Open **Reply unavailable** to check the update notice and reference removal against a computer without reply support.

Run the native regression before releasing a Code empty-state or composer layout change, including an OTA. With the preview running and a dedicated simulator containing a compatible development client:

```sh
ruby apps/mobile/scripts/code-empty-preview/create-ui-tests.rb .context/code-keyboard/ui-tests
xcrun simctl uninstall "$SIMULATOR_UDID" com.lucidity.code-keyboard-tests.xctrunner
xcodebuild test -project .context/code-keyboard/ui-tests/CodeKeyboardUITests.xcodeproj -scheme CodeKeyboardUITests -destination "platform=iOS Simulator,id=$SIMULATOR_UDID" -derivedDataPath .context/code-keyboard/derived CODE_SIGNING_ALLOWED=NO
```

The generator requires the `xcodeproj` Ruby gem (available through the local CocoaPods installation). Remove only this fixture's test runner between builds: iOS reused an older installed runner even when Xcode had compiled the expanded test. Confirm the result contains all named captures. Repeat at accessibility-large with `xcrun simctl ui "$SIMULATOR_UDID" content_size accessibility-large`, then restore `large`. The test types short and long drafts, measures Send above the keyboard prediction strip, taps it and checks the submitted text. Inspect its screenshots too. An accessible button alone does not establish visibility or successful submission.

`testEmptyTipsFollowKeyboard` additionally checks Main and worktree tips before typing, their disappearance with the software keyboard, and their return after scroll dismissal in both appearances.

For Android, use a disposable emulator overlay (`-read-only -no-snapshot`) with a compatible debug client. Forward port 4381 with `adb -s "$ANDROID_SERIAL" reverse tcp:4381 tcp:4381`, set that client's `debug_http_host` preference to `localhost:4381`, and launch the preview. With its menu open, run:

```sh
ADB="$HOME/Library/Android/sdk/platform-tools/adb" python3 apps/mobile/scripts/code-empty-preview/android-check.py "$ANDROID_SERIAL" .context/code-keyboard/android
```

The Android check opens Main/worktrees in both appearances, checks tips hide with the keyboard and return after Back dismisses it, verifies the retained short/long draft, then taps Send and checks the submitted local message and cleared editor. Inspect the keyboard screenshots. Use an emulator with enough resources (four cores and 4 GB RAM were used for this check); do not change a signed-in physical phone's debug host.

On 29 October 2026, the layout was inspected on iPhone 17 Pro and iPad Pro 13-inch simulators running iOS 26.5. Capture details and remaining checks are recorded alongside the review images in `.context/empty-chat/`.

On 30 October 2026, the native iPhone 17 Pro / iOS 26.5 regression passed 16 actual local sends across Main/worktree, both appearances, short/long drafts and normal/accessibility-large text. At normal text, loading Main, creation and running setup passed six more sends across both themes; setup failure and Retry passed in both themes. The populated-history test dismissed the keyboard by scrolling, reopened it by tapping the transcript, checked the retained draft, and sent it. These are isolated production-component checks with synthetic services; they do not establish live setup completion, provider delivery or physical-device behavior. Reviewed captures are indexed in [UI references](../../../../docs/design-references/lucidity-ui.md#code-keyboard-and-preparation-30-october-2026).

The later 30 October tip-visibility follow-up passed `testEmptyTipsFollowKeyboard` and eight iPhone Send checks at normal text. Android 16 / API 36.1, Medium Phone, compatible debug client 0.2.6 (1338) passed all eight short/long Main/worktree sends in both appearances, including tip restoration and exact draft retention. Keyboard screenshots were inspected in both themes. Evidence remains in `.context/code-keyboard/tip-toggle.xcresult`, `tip-send.xcresult` and `android/` in the originating checkout. This follow-up has not been published OTA; the existing 0.16.1 receipt covers only the earlier keyboard/preparation fixes.
