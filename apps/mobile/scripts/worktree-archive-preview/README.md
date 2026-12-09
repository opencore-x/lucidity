# Worktree archive preview

Renders the production archive recovery browser and existing native Liquid Glass
Toast with a synthetic worktree and computer. No live workspace or provider is used.

From `apps/mobile`, run:

```sh
EXPO_PUBLIC_API_URL=https://example.invalid node scripts/worktree-archive-preview/metro.config.cjs
xcrun simctl launch --terminate-running-process <simulator-udid> com.lucidity.app -RCT_jsLocation localhost:4271
```

Use the row’s Restore icon to check success. Reset puts the synthetic worktree back.
Swipe a row to Delete it (Android has a trash button). The first sample reports unmerged
work, so deleting it asks both questions and names `dev` as the base branch. Delete was
added on 7 December 2026 and has not been seen on a simulator or device.
Fail restore checks inline failure and retry; Disconnect checks disabled recovery.
Toast displays the single-line production message with Undo and settings icons.
Settings marks the fixture header as opened; production navigates to Repo settings. Count reports synthetic
restore calls. Theme switches appearance. The header controls are fixture-only.

Verified 25 October 2026 on iPhone 17 Pro / iOS 26.5, client 1455:
restore failure/retry, disconnected recovery disabled, toast Undo restored once,
and the existing Liquid Glass toast in light and dark. Mobile TypeScript and lint
checks also passed. The daemon archive/restore regression independently verified
committed and uncommitted file recovery. Android native and physical-device checks
were not run.

The compact-toast follow-up also verified both icon callbacks, dismissal, and
44-point native accessibility targets in light and dark. Three toast-store tests
cover action isolation, dismissal and replacement by an ordinary Undo toast.

To check the actual bottom navigation and native stack, start Metro with
`ARCHIVE_NAV_PREVIEW=1` before the same command. This entry uses the production
Repo settings route and LucidTabBar, with synthetic Code/Dashboard destinations
and repository data. Open Repo settings from Code, switch to Dash and back, then
tap Code again to pop to its home screen. Scroll to Save to check bar clearance.
On 25 October 2026 these interactions passed on the same iOS simulator in light
and dark; Save ended above the bar at y=648–707 points on the 874-point screen.


## Large archive browser on a physical iPhone

The navigation preview now starts in the production archive browser with 60 synthetic
worktrees, including repeated titles and distinct branches. Settings has one archive
entry with the current count. Search uses the native header; rows restore independently.
The default toast/error preview keeps one synthetic worktree.

For a paired iPhone on the same network, bind the preview explicitly to the LAN:

```sh
ARCHIVE_NAV_PREVIEW=1 ARCHIVE_PREVIEW_HOST=0.0.0.0 EXPO_PUBLIC_API_URL=https://example.invalid node scripts/worktree-archive-preview/metro.config.cjs
xcrun devicectl device process launch --device <core-device-id> --terminate-existing com.lucidity.app.dev -- -RCT_jsLocation <mac-hostname>:4271
```

`ArchiveBrowserUITests.swift` is a standalone XCTest UI-test source targeting the
installed development client. Build it in a signed iOS UI-test runner, then run
`test-without-building` against the paired device. Relaunch the preview before each
run to reset the in-memory worktrees. The test activates the client without replacing
its bundle URL. It requires the 60-row fixture before attempting a restore.
It checks visible row density, branch search across duplicate titles, 44-point restore
targets, keyboard dismissal on restore, the success toast’s Open chat action,
its exact worktree ID at the fixture Code destination, Settings count and reopening.
It captures both appearances. Start in dark appearance for the named captures. iOS 26 labels search dismissal “Close”.

Verified 25 October 2026, 18:55–18:56 IST on the user's physical iPhone 14 Pro,
iOS 26.5.2, development client 0.12.0 (2238), default text. The full UI test passed
with synthetic data, including both appearances and count 60 → 59. Mobile TypeScript, focused lint and both search/order tests passed. Android native
and live daemon recovery were not rerun for this layout change.


The restore-toast follow-up uses the production root Toast in the navigation preview.
The Code destination remains synthetic and displays the worker parameter received by
`dismissTo`; it does not load a live conversation. The product Code route keeps that
parameter until the refreshed worktree is available, so a recently restored archive
is selected after the daemon list refresh completes.

For the restore-toast follow-up, TypeScript, focused lint (existing warnings only)
and six search/toast tests passed. The updated iPhone UI runner built successfully,
but launch was blocked by the locked phone; this follow-up's native tap/capture
check remains pending. The earlier browser captures do not show the new toast.
