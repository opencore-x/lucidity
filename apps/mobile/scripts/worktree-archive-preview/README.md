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
Toast displays the production recovery message with Undo. Count reports synthetic
restore calls. Theme switches appearance. The header controls are fixture-only.

Verified 25 October 2026 on iPhone 17 Pro / iOS 26.5, client 1455:
restore failure/retry, disconnected recovery disabled, toast Undo restored once,
and the existing Liquid Glass toast in light and dark. Mobile TypeScript and lint
checks also passed. The daemon archive/restore regression independently verified
committed and uncommitted file recovery. Android native and physical-device checks
were not run.
