# Quick capture status — 19 September 2026

Implementation branch: `feat/native-quick-capture`, isolated worktree `/private/tmp/lucidity-native-quick-capture`.

## Implemented

- Built-in **Add Task** action and Siri phrases, enabled through Expo prebuild.
- Automatic account-bound enrollment after normal sign-in; no manually generated API token.
- Private device Keychain storage, renewal, sign-out and account-switch protection.
- Personal Inbox capture with session validation and atomic retry deduplication.
- Clear missing-sign-in, offline and uncertain-delivery errors.
- Database migration and automated API, registration and native tests.

## Validation completed

- API/mobile/database TypeScript checks and focused mobile lint.
- All 8 quick-capture API tests against real PostgreSQL migrations, including concurrent retries, authorization boundaries, expiry, revoked sessions and self-revocation.
- All 205 mobile tests, including 6 enrollment lifecycle tests.
- All 10 Swift networking and actual Keychain lifecycle tests.
- Repeated Expo iOS prebuild and native module autolinking.
- iOS simulator compile check of the Expo bridge against the installed Expo native dependencies.
- Isolated iOS validation app built from the actual intent/client/store sources. Xcode emitted `Metadata.appintents` and trained all three Siri phrases.

The broader API suite passed 194/195 tests initially. The unchanged stale-request reminder test hit a timing-sensitive assertion; its entire test file passed on rerun (73/73). No reminder code was changed.

## Local iPhone testing — 19 September 2026

- Applied migration `0040_native_quick_capture` to the Neon database configured by this worktree's `.env`; verified both new tables.
- Stopped the previous checkout's API/Metro and started this worktree's API on **3001** and Metro on **8081**. Phone API URL: `http://mac-mini.local:3001`.
- Ran the existing `luc-ios` helper locally. The full build exposed Swift import visibility differing from Expo's generated provider; the intent now explicitly uses `internal import QuickCapture`.
- Full signed iPhone build succeeded with zero errors/warnings. Installed and launched **0.2.5 (1287)** on Ankit's iPhone 14 Pro. The actual app contains the Add Task metadata and the intended local API URL.
- Existing normal sign-in automatically enrolled a native capability: `PUT /api/quick-capture/credential` returned 200 and one active credential was verified. No manual API token was needed.
- Swift tests passed again (10/10). The iOS Metro bundle returned HTTP 200 and normal app API requests succeeded.

The two development servers are intentionally left running. From this worktree, use `pnpm dev:api` and `APP_ENV=development pnpm --filter @lucidity/mobile exec expo start --host lan --port 8081`; `luc-ios --no-bundler` can rebuild/install while Metro is already running.

## Remaining release and Siri acceptance

Production API deployment, store distribution and full end-to-end Siri/lock-screen acceptance remain. GitHub CI could not start because of an account payment/spending-limit block. The configured development API database is migrated; verify any other database target before its release.

With the installed local build:

1. Sign in with Google, Apple or email. Confirm **Lucidity → Add Task** is visible in Shortcuts without generating an API key.
2. Run it with the app closed; verify one task in the personal Inbox.
3. Say “Siri, add a task in Lucidity”; provide a title and verify the confirmation.
4. Add it to a Lock Screen/Action Button control and test while locked after the first unlock.
5. Sign out, then switch accounts; confirm captures cannot go to the previous account.
6. Try offline and after remote session revocation; confirm there is no false success.

Physical Siri discovery, lock-screen execution, full app packaging and store distribution are not claimed by the isolated build/test results.

See [implementation](QUICK_CAPTURE_IMPLEMENTATION.md) and [user setup](IOS_SHORTCUT_SETUP.md). The older claims that this was a five-minute plugin toggle or required Toolbox Pro were stale: the referenced Swift implementation was missing, and the new action uses its own native credential flow.
