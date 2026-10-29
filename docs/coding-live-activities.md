# Coding Live Activities

## Current checkpoint: 29 October 2026

M14 task #537 (`01a1867d-8f53-7331-a244-b6acfa658cf6`) remains in progress until physical-device acceptance. The user approved iOS implementation first, with richer Dynamic Island presentation next (#538) and Android later (#539). Local focused commits are authorized; pushing, merging, production deployment and a physical-phone launch have not been requested in this session.

Workspace/branch: `wt/opencore-lucidity/01a18656-7c21-778e-bbd4-541402e10d64`. Implementation commits: `53b92bfe` (daemon feed), `175649f4` (API/APNs + migration), `e2f37187` (ActivityKit/WidgetKit), `b3bc850b` (mobile opt-in and navigation). Focused review fixes: `69d06dc7` (Unicode boundaries, three tracker tests passed) and `3b11773f` (conservative dismissal recovery across process restarts, both Swift SDK type checks passed). No unrelated work was present at the start.

### Implemented

- One opt-in combined activity, started while Lucidity is foregrounded. The daemon tracks up to 32 coding conversations; the API sends the top three with counts. The Lock Screen shows two rows, reducing to one at larger text sizes. Input requests sort first. A finished reply is labelled **Reply ready**, not task completion. No transcript, prompt or tool input enters the status payload.
- Dedicated ActivityKit APNs delivery, five-second coalescing, 60-second daemon snapshots, three-minute stale dates, terminal-row expiry and activity end when the feed empties. Current daemon ownership and computer identity are checked before accepting frames. APNs updates continue independently of the phone WebSocket.
- Session/account/computer-scoped, eight-hour credentials; hashed capability secrets in the DB and device-only Keychain storage. Rotating APNs tokens use monotonic revisions. Push delivery checks the issuing Clerk session and current pairing. Sign-out, account deletion, opt-out and dismissal end/revoke the local activity.
- WidgetKit extension `.codingactivity`, required minimal Island regions, repeatable Expo plugin and iOS runtime boundary `13-live-activity` / `13-icloud-live-activity`. Android runtime is unchanged.
- Settings > Live Activities > Follow coding sessions. Pending session links survive authentication, wait for worktree hydration and guard account/computer identity. These navigation paths are implemented but not yet physically exercised.

### Verified evidence

- `corepack pnpm --filter @lucidity/shared build`, dependency builds and daemon build/type checks passed. Daemon room/client/computer/activity tests passed (58 tests before the later Unicode regression).
- `corepack pnpm --filter @lucidity/db build` and API build/type checks passed. `db:generate --name=coding_live_activities` generated `0082_coding_live_activities.sql`; snapshot comparison found exactly one added table and no changed existing tables. **Migration has not been applied.**
- `corepack pnpm --filter @lucidity/api exec node --import tsx --test src/liveActivities/engine.test.ts src/room/room.integration.test.ts`: 18 passed, including real loopback WebSocket ownership/spoofing/disconnect checks. APNs tests check signing, headers and bounded state; they do not send to Apple.
- Mobile `tsc --noEmit` passed. Session-link and account-deletion tests: seven passed. The extension plugin's idempotency/embedding test passed.
- Coordinator/attributes/store passed `xcrun swiftc -typecheck` against both iPhoneSimulator26.5 and iPhoneOS26.5 SDKs, targeting iOS 17. This does not compile the Expo bridge in the full app.
- The production WidgetKit extension and standalone SwiftUI host built with Xcode. The isolated iPhone 17 Pro simulator created an ActivityKit activity with synthetic sessions. The production card was inspected inside the labelled preview host. Screenshot: `.context/coding-activity/native-card-preview.png`, attached to chat and saved under `Artifacts/Lucidity/0d54f4eb-573f-48d6-98b2-7de04fdb3bab/native-card-preview.png` in Notes.
- Lock Screen menu automation timed out (`AppleEvent -1712`); a subsequent accessibility capture reported the isolated simulator unavailable. Neither actual Lock Screen rendering nor larger-text visual acceptance is claimed. No physical device was launched. The full signed React Native app has not been built, installed or published.

### Next actions, in order

1. Review the local commits. Before pushing/deploying, obtain the user's explicit authorization required by the checkout workflow. No new permission is needed for further local fixes or checks.
2. Configure the hosted API with `LIVE_ACTIVITIES_ENABLED=true`, `LIVE_ACTIVITY_APNS_KEY_ID`, `LIVE_ACTIVITY_APNS_TEAM_ID`, and `LIVE_ACTIVITY_APNS_PRIVATE_KEY` (P8 contents, literal newlines or escaped `\n`). Use an APNs key authorized for the host app's topic. None of these names was configured in the current process or the shared local Expo env file when checked; remote configuration was not inspected. Never put the key/token in logs, task comments or this file.
3. Apply migration 0082 through the existing database release process and deploy the API and updated daemon. The existing single-instance room architecture remains a constraint. Test registration, expiry, revocation and token rotation against the real database before enabling broadly; those DB paths have not had a live integration test.
4. Clean-prebuild/sign the full iOS app, including the new extension and existing push entitlement. `CodingActivityAPIURL` must match the mobile `ROOM_API_URL`; defaults use `https://api.lucidity.my`. An overridden relay URL currently follows the app's development-only relay selection, so verify both JS and plist values for custom builds. Check actual provisioning environment (development uses sandbox APNs, distribution uses production).
5. Inspect phone lock state and follow the repository's physical-device launch rule before installing/launching. Prove one actual coding turn changes on the locked phone with the app suspended. Then check two worktrees, input request/resolution, reply ready, failure, cancellation, disconnect/stale/reconnect, dismissal, OS-disabled activities, sign-out/account change and cold authenticated navigation. Test force-quit separately; do not infer it from background success.
6. Finish #537 only after that evidence is captured. If the process misses an activity end/dismissal, reopening the app requires opting in again rather than silently recreating the activity. Push-to-start is a follow-up: this version requires opening Lucidity to create a new activity and cannot start a fresh one while the app is closed. Polish Island presentation in #538; leave Android to #539.

Entry points: `apps/daemon/src/room/codingActivity.ts`, `apps/api/src/liveActivities/`, `apps/api/src/routes/codingActivities.ts`, `apps/mobile/modules/quick-capture/ios/CodingActivity*`, `apps/mobile/widgets/CodingActivity/`, `apps/mobile/hooks/useNativeCodingActivities.ts`. The [isolated preview](../apps/mobile/scripts/coding-activity-preview/README.md) is reproducible without a live account or daemon.
