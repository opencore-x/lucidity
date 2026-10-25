# Worktree archive preview

Renders the production Repo settings recovery section and existing native Liquid Glass
Toast with a synthetic worktree and computer. No live workspace or provider is used.

From `apps/mobile`, run:

```sh
EXPO_PUBLIC_API_URL=https://example.invalid node scripts/worktree-archive-preview/metro.config.cjs
xcrun simctl launch --terminate-running-process <simulator-udid> com.lucidity.app -RCT_jsLocation localhost:4271
```

Use Restore worktree to check success. Reset puts the synthetic worktree back.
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
