# Empty coding conversations

Run from the repository root with `LUCIDITY_PORT=4380 node apps/mobile/scripts/code-empty-preview/metro.config.cjs`, then launch an installed compatible simulator client with `xcrun simctl launch --terminate-running-process UDID com.lucidity.app.dev -RCT_jsLocation localhost:4381`.

The menu opens Main, Worktree, loading Main, creating a worktree, running setup, a setup failure and a populated history; Appearance switches light/dark. It renders the production chat surface, composer and empty state. Sending adds a synthetic local message; Retry setup changes to the ready worktree. Services, model choices and floating session controls are synthetic. A noninteractive placeholder uses the bottom navigation's real geometry. No live messages or worktrees are created. The font endpoint uses port 4381.

Run the native regression before releasing a Code empty-state or composer layout change, including an OTA. With the preview running and a dedicated simulator containing a compatible development client:

```sh
ruby apps/mobile/scripts/code-empty-preview/create-ui-tests.rb .context/code-keyboard/ui-tests
xcrun simctl uninstall "$SIMULATOR_UDID" com.lucidity.code-keyboard-tests.xctrunner
xcodebuild test -project .context/code-keyboard/ui-tests/CodeKeyboardUITests.xcodeproj -scheme CodeKeyboardUITests -destination "platform=iOS Simulator,id=$SIMULATOR_UDID" -derivedDataPath .context/code-keyboard/derived CODE_SIGNING_ALLOWED=NO
```

The generator requires the `xcodeproj` Ruby gem (available through the local CocoaPods installation). Remove only this fixture's test runner between builds: iOS reused an older installed runner even when Xcode had compiled the expanded test. Confirm the result contains all named captures. Repeat at accessibility-large with `xcrun simctl ui "$SIMULATOR_UDID" content_size accessibility-large`, then restore `large`. The test types short and long drafts, measures Send above the keyboard prediction strip, taps it and checks the submitted text. Inspect its screenshots too. An accessible button alone does not establish visibility or successful submission.

On 29 October 2026, the layout was inspected on iPhone 17 Pro and iPad Pro 13-inch simulators running iOS 26.5. Capture details and remaining checks are recorded alongside the review images in `.context/empty-chat/`.

On 30 October 2026, the native iPhone 17 Pro / iOS 26.5 regression passed 16 actual local sends across Main/worktree, both appearances, short/long drafts and normal/accessibility-large text. At normal text, loading Main, creation and running setup passed six more sends across both themes; setup failure and Retry passed in both themes. The populated-history test dismissed the keyboard by scrolling, reopened it by tapping the transcript, checked the retained draft, and sent it. These are isolated production-component checks with synthetic services; they do not establish live setup completion, provider delivery or physical-device behavior. Reviewed captures are indexed in [UI references](../../../../docs/design-references/lucidity-ui.md#code-keyboard-and-preparation-30-october-2026).
