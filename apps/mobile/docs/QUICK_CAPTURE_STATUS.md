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

## Release and physical acceptance still pending

The API migration has only been applied to a disposable local test database. This branch has not been deployed or installed as a full Lucidity binary on the user's phone.

After API rollout and a new iOS build:

1. Sign in with Google, Apple or email. Confirm **Lucidity → Add Task** is visible in Shortcuts without generating an API key.
2. Run it with the app closed; verify one task in the personal Inbox.
3. Say “Siri, add a task in Lucidity”; provide a title and verify the confirmation.
4. Add it to a Lock Screen/Action Button control and test while locked after the first unlock.
5. Sign out, then switch accounts; confirm captures cannot go to the previous account.
6. Try offline and after remote session revocation; confirm there is no false success.

Physical Siri discovery, lock-screen execution, full app packaging and store distribution are not claimed by the isolated build/test results.

See [implementation](QUICK_CAPTURE_IMPLEMENTATION.md) and [user setup](IOS_SHORTCUT_SETUP.md). The older claims that this was a five-minute plugin toggle or required Toolbox Pro were stale: the referenced Swift implementation was missing, and the new action uses its own native credential flow.
