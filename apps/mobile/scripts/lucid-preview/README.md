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

Both iOS and Android JavaScript exports, mobile types and 11 focused mobile tests passed. Android native acceptance remains open: the existing API 36.1 emulator repeatedly showed System UI/app ANRs; a separate temporary data image booted but did not produce a working preview before the session was interrupted. The original emulator data was not wiped. Android appearance, large text and interaction are **not verified** by the bundle export. Physical devices, production builds, live provider execution and hosted message delivery were not tested.
