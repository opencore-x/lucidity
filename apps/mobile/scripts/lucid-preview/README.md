# Lucid invocation preview

From `apps/mobile`:

```sh
EXPO_PUBLIC_API_URL=http://127.0.0.1:4230 EXPO_PUBLIC_TASK_SYNC_ENABLED=0 node scripts/lucid-preview/metro.config.cjs
```

Metro listens on 4231. Launch a compatible iOS simulator debug client with `-RCT_jsLocation 127.0.0.1:4231`. This fixture uses the production chat route, task sheet, comment/message composers, invocation status, mention picker, query hooks and sheet store. Authentication, API responses, people, tasks, voice and notification registration are synthetic; no real account, message, push service or daemon is contacted. It reuses the mention preview's fallback API and resolver. Keep task sync disabled.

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
