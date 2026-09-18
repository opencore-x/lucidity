# Native quick capture

Normal Lucidity sign-in enables the built-in **Add Task** action in Siri and Shortcuts. Users do not generate an API key or import a shortcut. Captures create a personal Inbox task and return its ID after the server confirms the save.

## Architecture

1. `useNativeQuickCapture` observes the current Clerk user and session. Registration runs in the background and never blocks rendering.
2. The local Expo module generates a 256-bit capability and saves it in the app-private iOS Keychain, accessible after the first device unlock. It is device-only; no App Group or shared API key is required.
3. `PUT /api/quick-capture/credential` authenticates the normal Clerk session and registers the capability hash. Its expiry is the earlier of 30 days or the Clerk session expiry. Foregrounding renews it when less than a day remains.
4. `QuickCaptureIntent` and `LucidityAppShortcuts` are compiled into the app target by `withAppIntents`. Xcode extracts their metadata so the action is discoverable. The client/store/Expo bridge are autolinked as the local `QuickCapture` pod.
5. The native action reads the credential and sends `POST /api/quick-capture/tasks` using URLSession. It works independently of React Native and can run without opening the app UI.
6. The endpoint checks the actual Clerk session on every capture, then atomically inserts a receipt and an Inbox task in one SQL statement. This works with Neon HTTP as well as PostgreSQL. A retry reuses the operation UUID; a deleted task is never recreated by a replay.
7. The mobile app refreshes its task queries when it returns to the foreground.

## Account and network behavior

- Sign-out clears local credentials synchronously and attempts self-revocation. Remote Clerk session revocation also prevents capture.
- Account, session and API environment changes replace the local credential before registering again. Late responses cannot restore an old account.
- A matching credential survives app restarts. A UserDefaults installation marker prevents an uninstalled/reinstalled app from inheriting a surviving Keychain credential.
- The capability cannot use general task APIs, read existing data, choose another user/project, or rotate existing user API keys.
- One network retry uses the same operation ID. Success requires a valid server acknowledgment. Offline errors do not claim a save; ambiguous delivery asks the user to check the Inbox before trying again.
- This version does **not** queue captures offline. There is no guaranteed three-second latency: network and Clerk session checks affect timing.
- Lock-screen execution uses `alwaysAllowed`; Keychain requires the first unlock after reboot. Siri/device privacy settings can still affect availability.
- Android and older iOS binaries treat the optional native module as unavailable and continue normally.

## Source map

- `modules/quick-capture/native/QuickCaptureIntent.swift`: App Intent, parameter prompt and Siri phrases.
- `modules/quick-capture/ios/`: Keychain store, native network client and Expo bridge.
- `lib/quickCapture/`: cancellable background enrollment, renewal and revocation.
- `hooks/useNativeQuickCapture.ts`: Clerk and app lifecycle integration.
- `plugins/withAppIntents.js`: copies the intent into the generated app target and sets the API URL.
- `apps/api/src/routes/quickCapture.ts`: scoped API endpoints.
- `packages/db/drizzle/0040_native_quick_capture.sql`: credentials and idempotency receipts.

## Rollout order

1. Merge/review the API and database changes. Apply the checked-in migration using `pnpm --filter @lucidity/db db:migrate` with the intended database environment; never use `db:push`.
2. Deploy the API so enrollment and capture endpoints exist.
3. Build iOS locally after Expo prebuild and CocoaPods installation. This requires a new native binary; Metro or an OTA alone cannot add an App Intent.
4. The branch uses iOS runtime `4-quick-capture`; Android remains runtime `3`. If combined with the parallel iCloud native work, assign one new runtime for the combined binary before shipping. Do not send either native bundle to a binary missing its modules.
5. Install, sign in normally, and follow the device acceptance steps in [the status document](QUICK_CAPTURE_STATUS.md).

The user's existing manually authenticated shortcut continues to work independently. The new action never modifies its API key.

## Automated validation

From repository root:

```sh
pnpm --filter @lucidity/shared --filter @lucidity/db build
pnpm --filter @lucidity/api --filter @lucidity/mobile check-types
# TEST_DATABASE_URL must be a disposable database: the harness resets its tables.
TEST_DATABASE_URL=postgresql://localhost/lucidity_quick_capture_test pnpm --filter @lucidity/api test
pnpm --filter @lucidity/mobile test
swift test --package-path apps/mobile/modules/quick-capture --scratch-path /tmp/lucidity-quick-capture-swift-tests
```

Swift tests use controlled networking and a uniquely named temporary Keychain entry. The Swift package compiles the same client, store and intent sources; the Expo bridge is built separately by CocoaPods.
