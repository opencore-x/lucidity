# Native task sheet preview

This fixture renders the production iOS and Android task sheets and task handoff screen with synthetic tasks, projects and goals. API writes stay in memory. Authentication, navigation, computer availability and worker dispatch are fixtures; no model runs or real workspaces are created.

From `apps/mobile`, start the isolated Metro server:

```sh
APP_ENV=development EXPO_PUBLIC_API_URL=http://127.0.0.1:4390 EXPO_PUBLIC_TASK_SYNC_ENABLED=0 node scripts/android-task-preview/start.cjs
```

Metro uses `LUCIDITY_PORT + 1` in a Lucidity worktree and 8099 otherwise. Match that port in the launch command and `TASK_PREVIEW_URL` when generating the test project.

Use a dedicated simulator with a compatible Lucidity debug client already installed. Leave the real phone's Metro and account untouched.

```sh
xcrun simctl launch --terminate-running-process SIMULATOR_UUID \
  com.lucidity.app.dev -RCT_jsLocation localhost:8099
```

The standalone iOS UI runner requires Xcode and a Ruby environment with the `xcodeproj` gem:

```sh
TASK_PREVIEW_URL=localhost:8099 ruby apps/mobile/scripts/android-task-preview/create-ui-tests.rb .context/task-sheet/ui-tests
xcodebuild test \
  -project .context/task-sheet/ui-tests/TaskSheetUITests.xcodeproj \
  -scheme TaskSheetUITests \
  -destination 'platform=iOS Simulator,id=SIMULATOR_UUID' \
  -derivedDataPath .context/task-sheet/ui-derived \
  -resultBundlePath .context/task-sheet/results.xcresult \
  CODE_SIGNING_ALLOWED=NO
```

The original five scenarios cover status changes and repeated menu opening, multiple goal links, unlinking, readable description editing and saving, the head mark's placement, both handoff paths, light/dark themes, read-only tasks and offline start controls. Screenshots are XCTest attachments. Use a new result path for each run.

For Android, set the disposable emulator's `debug_http_host` to `10.0.2.2:8099` in the app's `shared_prefs/com.lucidity.app_preferences.xml`, then relaunch. This is a plain React Native debug client; an Expo development-client link does not configure its packager. The fixture buttons allow changing theme, opening a read-only task, failing the next save and disconnecting the synthetic computer. Check the Goal row, both Lucid destinations, description editor and offline buttons. Repeat at system font scale 1.4 and restore the setting afterward.

The native checks exercise the real UI and handoff controller with local adapters. The pure handoff tests verify worker creation order, retained drafts, access loss, account/computer changes and bounded task context. A live model turn and store-installed app remain separate integration checks.

The sharing check verifies Share on the left, Lucid on the right, the full touch targets, swipe dismissal, the separate Comments card, the comment menu and native task/comment share sheets in both appearances. Copy uses synthetic links and sends nothing to another person. The fixture now gives the first comment a UUID so it exercises the same share validation as saved comments.

Verified on 29 October 2026 with an iPhone 17 Pro simulator, iOS 26.5, default text size and the installed development client: `testShareControlsAndComments`, `testSharedCommentDestination` and `testLucidHandoffAndDescription` passed. The copied comment URL included the exact task and comment UUIDs. On this iOS version the share panel exposes Copy as a cell, not a button.

The preview serves fonts from Metro and replaces SecureStore with memory, so a fresh disposable simulator needs no Keychain entitlement or live account. It opens from the explicit Open task button after fonts load. Shared comment link renders the production destination with synthetic authentication and API responses. Real sign-in continuation, cross-account permissions, Android native sharing and physical devices remain separate integration checks; Android bundle and type checks passed.

The compact-attribution checks cover the main task sheet in both appearances and the linked-comment view: rows show the handle with the provider mark; full names, provider, model and client appear as noninteractive menu details. All synthetic comments use UUIDs so Share stays enabled like a saved comment.

The inline-time refinement also checks timestamps against the author icon's vertical position. Menu details are now smaller native section text, with Share and Report remaining full-size actions; the same three attribution checks pass in the main sheet's light/dark appearances and the focused view.

The Trash deletion fixture seeds one synthetic task dated 25 October 2026. `testTrashPermanentDeletion` uses the development client (`com.lucidity.app.dev`) and checks the scheduled deletion label, confirmation, cancellation and successful removal in both appearances. Run it with `-only-testing:TaskSheetUITests/TaskSheetUITests/testTrashPermanentDeletion`. The API adapter deletes only in-memory fixture content; the PostgreSQL integration suite separately verifies authorization, subtree cleanup, identity reservations and retention boundaries.

On 30 October, the task sheet changed to one chronological timeline with All/Comments filters, connected markers, activity overflow menus and a fixed Write a comment action. Secondary properties and recurrence controls now expand through More details. `testUnifiedActivity` checks filtering, the activity menu and keyboard opening; `testCompactDetailsAndTimeline` checks disclosure, reopening and both themes; `testGoalLinks` still verifies linking and unlinking through the expanded controls. All three passed on a dedicated iPhone 17 Pro simulator with iOS 26.5 and synthetic data. The preview initially lost its localhost connection; the final disclosure run used `127.0.0.1` and waited for expansion before scrolling. Types without Expo’s generated route declaration, lint (four existing warnings), seven activity/comment-link tests, the full iOS bundle and Android preview bundle passed. Android native rendering, large text and physical-phone acceptance were not exercised in this pass.

Starting Expo generated a route declaration that exposes an existing `(code)`/`never` error in `app/(tabs)/_layout.tsx:105`. The task-sheet type check passes in the clean-checkout configuration without that generated file; no navigation source was changed.

The iPad task page uses a full-screen presentation with independently scrolling task content and properties. `testIPadTaskPage` passed on 30 October 2026 on a dedicated iPad mini (A17 Pro), iOS 26.5, in portrait and landscape and both themes. It covers sidebar placement, status edits, subtask/back navigation, Close/reopen, native sharing, overflow actions, read-only controls and the comment keyboard. Screenshots use `XCUIScreen.main.screenshot()` because app-only captures cropped the landscape modal. The iPhone 17 Pro disclosure/timeline regression and `testReadOnlyTaskProperties` also passed; controlled drags replaced a fast swipe that skipped More details. Inspection confirmed both iPad orientations and the iPhone sheet. Narrow multitasking windows fall back to a Properties toggle; window resizing, large text and physical devices were not exercised.

The iOS preview bundle, seven activity/comment-link tests and focused lint passed (four existing warnings). Mobile types pass with the ignored Expo-generated route declarations excluded through a temporary verification config; the normal check still reports the pre-existing `(code)`/`never` error described above. No native rebuild was needed for the full-screen presentation.

The GitHub-inspired conversation pass on 30 October adds bordered comment headers
and bodies, event-specific badges, a continuous rail and compact actor/action/date
text. Small multi-field updates show their changes directly. Description cards use
the same border treatment. iPad has an Add a comment entry after the conversation;
it opens the existing native editor, while iPhone retains its fixed shortcut.
Separate activity events are not grouped, and relationship changes still lack
resolved names/links.

`testConversationCards` passed on the dedicated iPhone 17 Pro and iPad mini (A17
Pro), iOS 26.5, in light/dark appearances; iPad screenshots cover portrait and
landscape. It checks activity/comment menus and opens the comment keyboard. Native
inspection caught a rail gap and inherited duplicate accessibility labels, both
fixed before the final runs. The phone test now dismisses menus with an explicit
tap inside the sheet rather than an ambiguous application-center tap that could
close the sheet. Seven activity/comment-link tests, focused lint (four existing
warnings), and mobile types with the generated Expo route declaration excluded
passed. The normal route-type limitation above still applies. Android styling,
large text, and physical-device visual acceptance were not exercised in this pass.

`testTaskFooterIcons` verifies the circular footer controls on iPhone, their right alignment and measured touch targets, light/dark themes, read-only restrictions and comment-keyboard opening. It passed on 10 November 2026 with iPhone 17 Pro / iOS 26.5 and the existing development client. The fixture must use **Editable task** after **Read-only task**, which changes the synthetic project's access. Captures and scope are recorded in the [native UI reference](../../../../docs/design-references/lucidity-ui.md#task-footer-icons-10-november-2026).

The fixed-footer follow-up also checks that the list viewport ends above the action buttons before and after scrolling. It passed in both themes on the same iPhone simulator on 10 November 2026; the latest captures supersede the earlier floating footer.

The final 10 November correction supersedes the fixed footer: Report and Delete now scroll with the end of the task list. `testTaskFooterIcons` checks that they start offscreen, become reachable at the end and disappear when scrolling back, while retaining touch-target, theme, read-only and comment-keyboard checks. This passed on the same iPhone simulator; mobile types, focused lint (existing warnings only) and the Android preview bundle also passed.

The 23 November iPhone comment shortcut correction moves the icon into the
transparent list overlay on the left. `testTaskFooterIcons` now checks its initial
hidden state, reveal before reaching the end actions, left alignment, minimum
touch target, stable vertical position during further scrolling and the list
extending behind it. The revised native assertions have not been run: this
checkout has no configured iOS simulator device/development client. Earlier
native passes do not validate this changed layout.
