# Lucid invocation preview

From `apps/mobile`:

```sh
EXPO_PUBLIC_API_URL=http://127.0.0.1:4230 EXPO_PUBLIC_TASK_SYNC_ENABLED=0 node scripts/lucid-preview/metro.config.cjs
```

Metro listens on 4231. Launch a compatible iOS simulator debug client with `-RCT_jsLocation 127.0.0.1:4231`. This fixture uses the production chat route, task sheet, comment/message composers, invocation status, mention picker, query hooks and sheet store. Authentication, API responses, people, tasks, voice and notification registration are synthetic; no real account, message, push service or daemon is contacted. It reuses the mention preview's fallback API and resolver. Keep task sync disabled.

On 25 October, the older Android debug client kept its splash visible even though fonts were loaded and the fixture had rendered. The root safe-area provider now also dismisses the splash after its first layout, covering font readiness before the native content view is ready. This correction is limited to preview startup; no timer or diagnostic entry is required.

The menu selects comment/chat requests in queued, running, completed, failed and invalidated states. Stop updates the synthetic request. Completed replies link back to their exact source; “Older request link” puts the source behind 55 later messages to exercise the exact-message query. Another person's request must have no Stop control. “Handle collision” supplies a human named Lucid instead of the assistant. Type `@lu` in either composer and select the distinctly labelled assistant. Sending records a synthetic request in the fixture's `writes` array.

## Native checks

`LucidInvocationUITests.swift` runs against an installed `com.lucidity.app` debug client. Generate an external test project with Ruby and the installed `xcodeproj` gem:

```sh
ruby scripts/lucid-preview/create-ui-tests.rb /tmp/lucid-ui
xcodebuild test -project /tmp/lucid-ui/LucidInvocationUITests.xcodeproj \
  -scheme LucidInvocationUITests \
  -destination 'platform=iOS Simulator,id=YOUR_SIMULATOR_ID' \
  -derivedDataPath /tmp/lucid-ui/build CODE_SIGNING_ALLOWED=NO
```

On 24 October 2026, all five tests passed on iPhone 17 Pro / iOS 26.5, native debug client 1455, 1206×2622. The final run used `accessibility-large` text and the software keyboard. It checked Stop, source/reply navigation including an older source, other-invoker controls, both appearances, comment mention selection, and sending a new DM request. Earlier normal-text checks also passed. Visual review confirmed wrapping, attribution, contrast and reachable controls. This exposed and fixed the iOS chat composer sitting behind the keyboard (`9ab8d137`). Product UI source is `bbcaa222`; final captures were taken at 14:24–14:25 IST and are linked from the [native reference](../../../../docs/design-references/lucidity-ui.md).

The 25 October keyboard regression supersedes the iOS offset conclusion above. This fixture now gives chat the same transparent header options as the production route. `testMessageKeyboardGap` reproduced a 171-point Send-to-keyboard accessibility gap with the old offset, then 55 points after removing it. That measurement includes iOS's prediction strip; the inspected screenshots show the normal six-point composer spacing. The test types `@lucid` directly, sends and checks clearing in both appearances; `testMessageComposerSubmission` separately exercises suggestion selection. The two tests pass at normal and accessibility-large text sizes. Captures are in the [native reference](../../../../docs/design-references/lucidity-ui.md). These synthetic requests do not prove hosted invocation availability.

The 25 October chat design separates message content from invocation state. Human requests keep their outgoing blue bubble; status, waiting explanations and controls sit below it. Lucid answers have an incoming bubble and a separate author label. `testChatStatusHierarchy` checks this separation across queued, running, completed, failed and invalidated states in both appearances, including keyboard and scrolled larger-text captures. Cancellation, source/reply navigation, other-invoker controls, long-press Reply, mention/send and keyboard spacing also passed. Visual review caught a clipped final line at accessibility-large; using the font's natural line metrics fixed it. Mobile types and focused tests pass; full lint has zero errors and 105 existing warnings. The Android runner's labels are updated, but this design revision has not been rerun on Android or a physical phone. All conversation data is synthetic.

### Android

Use a disposable emulator data image and a compatible installed debug client. Set its React Native debug server host to `10.0.2.2:4231`, then cold-start `com.lucidity.app/.MainActivity`. The Android fixture serves its installed DM Sans fonts through the bounded `/__preview/font/WEIGHT` route because Android normalizes the parent-directory segments in pnpm asset URLs. Font-loading errors are visible in the preview. These overrides apply only to this fixture.

From the repository root, with the preview menu open:

```sh
ADB="$HOME/Library/Android/sdk/platform-tools/adb" python3 \
  apps/mobile/scripts/lucid-preview/android-check.py \
  emulator-5554 .context/lucid-android
```

The runner checks Stop, invoker attribution and controls, exact source/reply links including an older source, comment mention selection followed by more typing, and DM send/clear. It also captures comments and chat in both appearances at 1.4 text scale, then restores the previous scale. It requires fresh accessibility dumps rather than reusing a stale tree after an Android transition. Set `LUCID_CHECK_FROM_COMPOSERS=1` to resume from the composer checks or `LUCID_CHECK_COMPOSERS_ONLY=1` for those checks alone.

On 24 October 2026 these phases passed on Medium Phone / Android 16 API 36.1, 1080×2400, native debug client 0.2.6 (1338), using a separate temporary data image with 4 GB RAM and four cores. The original emulator data was not wiped. The review found and fixed mention caret placement and the editor action's foreground color. A subsequent visual check at 1.4 text scale found cramped Cancel/Post comment spacing; the final padding change was checked in both appearances. Captures and exact source revisions are in the [native reference](../../../../docs/design-references/lucidity-ui.md).

Both iOS and Android JavaScript exports, mobile types and 11 focused mobile tests passed; the Android editor changes also passed targeted lint and native checks. Physical devices, production native builds and hosted message delivery remain untested. The separate [live-provider smoke check](../../../../docs/lucid-invocations.md) passed with Codex for comments and DMs; Claude could not run because subscription authentication was unavailable.

## Task Activity comment design

The 25 October `Activity queued` and `Activity completed` scenarios open the full
native task sheet, matching the reported comment surface. Status and controls
sit below the request; the answer is another comment headed “Lucid,” with the
requesting person on the secondary metadata line. Focused comment links use the
same hierarchy and status copy as chat. All text and task data are synthetic.

`testCommentActivityPresentation` checks cancellation and round-trip request/reply
navigation in both appearances. `testCommentStopAndComposer` checks stopping and
mention selection with the software keyboard. Both passed on iPhone 17 Pro / iOS
26.5, native client 1455, at default text size. The Activity flow also passed at
accessibility-large in both appearances. Visual inspection caught a truncated
waiting explanation; unlimited lines and ideal vertical sizing restored its full
ending in the final 02:59–03:00 captures. The existing fixed task header leaves
a shorter scrolling viewport at that size. Mobile types, 15 focused tests and
lint passed (zero errors, 105 existing warnings). Native Android, physical phones and hosted reply delivery
remain unverified for this revision. See the [native reference](../../../../docs/design-references/lucidity-ui.md)
for the inspected captures.

## Repository routing and saved choices

The “Repository request” scenario opens the production repository screen from a DM invocation. Its two synthetic repositories exercise separate hosted-routing consent and revocation, a changed destination, Stop, preserved worktree history, an explicit conversation link and removal of both linked and learned choices. The fixture pairs a synthetic computer; Code navigation ends at a labelled placeholder. It does not execute a provider, create a real worktree or mutate a real account. API and daemon tests cover those backend boundaries separately.

Run the iOS flow with the generated project above and `-only-testing:LucidInvocationUITests/LucidInvocationUITests/testRepositoryConsentChangeStopAndWorktree`. For Android, use the same setup as above and run:

```sh
ADB="$HOME/Library/Android/sdk/platform-tools/adb" python3 \
  apps/mobile/scripts/lucid-preview/android-routing-check.py \
  emulator-5554 .context/repository-routing-android
```

The iOS flow passed on 24 October at 18:03–18:04 IST with default text, then again at 18:10–18:12 at accessibility-large text, in light and dark appearance on the same iPhone 17 Pro / iOS 26.5 client. It confirms that changing saved choices leaves the stopped request and both worktrees intact. Android passed the same actions in both appearances at 1.4 text scale, with captures at 18:06–18:08 IST. Native list rows can be absent from the accessibility tree until scrolled into view; the iOS test scrolls before asserting offscreen actions. Allow a cold Android emulator to finish startup and dismiss any System UI startup warning before running its accessibility checks.

Mobile types, focused view tests, targeted lint and full Expo lint passed; the latter has 105 existing warnings and zero errors. Native checks use synthetic services and do not establish live Jev selection quality, provider verification or real Code execution. See the [routing/learning handoff](../../../../docs/repository-routing-learning.md) for migration, replay and rollout limits.

## Private contextual follow-ups

The reminder scenarios mount the production private editor and list. The API fixture
can return an unavailable source or fail the first save; it retains subsequent writes
so navigation back to the editor verifies the saved text. The saved-notification
scenarios mount `useReminderLifecycle` with a synthetic OS response already present.
They never register a device, schedule a real notification or contact a push provider.

Run these iOS methods individually with `-only-testing`:

- `testPrivateFollowupSaveCancelAndSource`: condition selection, native time picker,
  save, exact-message navigation and cancellation in both appearances.
- `testPrivateFollowupFailedSavePreservesEdits`: failed save, retained edits, retry
  and reopen with the persisted value.
- `testSavedFollowupNotificationResponse`: a retained notification opens the exact
  source, inaccessible content opens the private unavailable state, and the wrong
  account is rejected before navigation.

These checks passed on 24 October 2026 with the iOS 26.5 / client 1455 setup above.
The editor flow passed at default and accessibility-large text; recovery and saved
notification checks passed at accessibility-large. The initial recovery test's
screen swipe hit the software keyboard; targeting the list corrected the test
gesture. A fresh test project/DerivedData directory was needed after Xcode's old
test discovery reported zero tests for a newly added method. Zero discovered tests
are not a passing acceptance result.

The Android equivalent is:

```sh
ADB="$HOME/Library/Android/sdk/platform-tools/adb" python3 \
  apps/mobile/scripts/lucid-preview/android-followup-check.py \
  emulator-5554 .context/followups/android
```

The Android flow passed at 19:54–19:57 IST on 24 October with the API 36.1 /
client 0.2.6 (1338) setup above, both appearances and 1.4 text scale. It checked
the native time dialog, explicit reply condition, save, exact source, cancellation
and redacted unavailable state. Startup System UI hangs were recovered before the
passing run. Accessibility dumps retry transient null roots. The test now selects
the clickable condition control rather than its separate same-text label. Avoid
editing preview modules during a run: Metro reloads reset the fixture's navigation
and can falsely fail a source-link assertion.

Product source is `55aaa65f`, including the Android interactive-bubble fix
`0f98d385`. [Inspected captures](../../../../docs/design-references/lucidity-ui.md)
record device, text size and fixture limits. Eight focused mobile tests, mobile
types and full Expo lint passed (105 existing warnings, zero errors). Saved OS
response handling was exercised natively on iOS; actual APNs/FCM delivery,
physical phones and current production native builds remain release checks.

See the [follow-up handoff](../../../../docs/contextual-followups.md) for backend
checks, migration prerequisites, reply-resolution semantics and live-delivery limits.

### Android design review, 25 October

The updated chat and focused comments passed the native Android runner on API 36.1, 1080×2400, installed debug client 0.2.6 (1338), using a disposable data image. Checks covered cancellation, source/reply links including an older source, invoker controls, both mention composers, send/clear and both appearances at 1.4 text scale. Visual inspection confirmed keyboard spacing and complete answer text. An A/B send check reproduced missing message bubbles with Android list clipping enabled; `de699aa5` disables clipping and passes the same check. Mobile types and lint passed (zero errors, 105 existing warnings). This is synthetic UI coverage using an older native client, not current production Android or live file/delivery validation.

The full native Activity waiting/cancel/reply flow also passed in both appearances at 1.0 and 1.4 text scale. Run it separately with `LUCID_CHECK_ACTIVITY_ONLY=1` and the Android command above. The runner scrolls to Activity, expands it and uses the native Close task button before returning to the fixture menu. Inspected captures show the complete waiting explanation and reply, separate requester metadata and a 16-point Lucid mark.

## Private replies, 26 October 2026

“Private message reply” and “Private comment reply” open requester-only answers through the production controls. The first share fails deliberately; the edited draft must remain available for retry. `testPrivateReplyPreviewAndShare` covers opening, preview, cancel, editing and retry. This new native check has not completed: device validation was stopped at the owner's request due to low disk space. Do not treat the earlier shared-reply captures above as evidence for this private flow.

## Floating message composer, 28 October 2026

Messages now shares the native glass card with Code/Lucid and floats it over the
iOS transcript. Reply context is inside the measured card. The bottom content
reserve tracks its height so the latest message remains readable.

`testMessageKeyboardDismissAndResumeOnIPad` exercises the system Hide keyboard
button, intact drafts, reopening and sending in both orientations and appearances.
It passed on the disposable iPad Pro 13-inch (M5), iOS 26.5, alongside
`testMessageKeyboardGap` and `testLinkedMessageReply`. The keyboard-gap check
allows the iPad's taller prediction strip, which is excluded from its accessible
keyboard frame. Inspected portrait captures retain the six-point visible gap.
The reported system-arrow failure was not reproduced, including before this
layout change; these checks do not establish a fix for that report. Physical
devices and Android have not been rerun for this change.

`testMessageDragDismissal` reproduced the separate missing downward-drag
behavior: the keyboard remained visible. Enabling native `keyboardDismissMode`
on the transcript makes the same check pass, preserving the draft and allowing
it to be reopened. iOS follows the drag interactively; Android uses on-drag
dismissal. This was exercised natively on iPad only.
