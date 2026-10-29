# Worktree lifecycle preview

Runs the production `useWorktrees` hook, StatusBanner, Toast, archive glow and
WorkspaceMenu against a synthetic computer. Account, room, cache and navigation
edges are isolated; it never archives a real folder or calls a provider.

From `apps/mobile`:

```sh
EXPO_PUBLIC_API_URL=https://example.invalid node scripts/worktree-lifecycle-preview/metro.config.cjs
xcrun simctl launch --terminate-running-process <simulator> com.lucidity.app.dev -RCT_jsLocation localhost:4431
```

Waiting offers Details. Archiving/Deleting show the existing progress banner and
glow. Archived hides the worker from the FAB, and Undo restores it. Deleted removes
it; “Missed delete then refresh” omits the live event to check authoritative list
recovery. Failure and Blocked expose their full reason through Details. Reset
restores the synthetic worker; Theme switches appearance. “Finish + archive” sends a
synthetic final reply and archive update in the same React batch to verify the
reply remains in history. These fixture controls
are not product UI.

Verified 29 October 2026 on a dedicated iPhone 17 Pro / iOS 26.5 simulator:
waiting Details, archive progress, Undo, active count and FAB removal, deletion,
missed-event refresh, archive failure, blocked deletion and same-batch final-reply
preservation. Light/dark default text and accessibility-extra-large interactions
passed. At that text size, the existing large toast temporarily overlays the FAB;
menu checks wait for it to dismiss. Fixture controls keep a fixed font so only the
production surfaces scale. Backend tests separately
verify the real Git lifecycle. No Android device was connected; Android native and
physical-phone verification remain untested.

After editing hooks or rebuilding shared modules, relaunch the development app.
Hot reload can hit the existing Expo UI modifier registration exception; it is not
an archive operation failure.
