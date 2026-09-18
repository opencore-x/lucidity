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
- Ankit confirmed the native action works, assigned it to the Lock Screen in place of Camera, and successfully captured a task there. No imported HTTP shortcut or manual API token was needed.

The two development servers are intentionally left running. From this worktree, use `pnpm dev:api` and `APP_ENV=development pnpm --filter @lucidity/mobile exec expo start --host lan --port 8081`; `luc-ios --no-bundler` can rebuild/install while Metro is already running.

## Remaining release and Siri acceptance

Production API deployment, distribution of this native build, spoken Siri acceptance and the remaining physical-device edge cases remain. Shortcuts and Lock Screen capture are owner-confirmed locally. GitHub CI could not start because of an account payment/spending-limit block. The configured development API database is migrated; verify any other database target before its release.

With the installed local build:

1. Say “Siri, add a task in Lucidity”; provide a title and verify the confirmation.
2. Exercise capture after force-quitting the app and after reboot/first unlock.
3. Sign out, then switch accounts; confirm captures cannot go to the previous account.
4. Try offline and after remote session revocation; confirm there is no false success.

Physical Siri discovery and store distribution of this build are not claimed by the isolated build/test results. Full app packaging, installation, enrollment and owner-confirmed Lock Screen capture have separate evidence above.

## Lock Screen icon follow-up

Ankit wants only the Lucid head/star silhouette, without the purple square app
badge, tinted by iOS like the flashlight. The original transparent vector is
`packages/shared/assets/brand/lucidity-mark-ink.svg`; preserve its existing paths
and star cutout.

The current button is Apple's Shortcuts control. The installed iOS SDK's
`AppShortcut` initializer accepts `systemImageName`, not a custom symbol asset.
A dedicated WidgetKit control can use a custom symbol and system rendering;
see [Apple's controls guidance](https://developer.apple.com/design/human-interface-guidelines/controls)
and [custom symbol assets](https://developer.apple.com/documentation/uikit/creating-custom-symbol-images-for-your-app).

The owner explicitly requires preserving the current Lock Screen capture flow:
opening Lucidity is not an acceptable alternative. This is an icon-only request.
Do not introduce an app-opening control as a solution to it.

Apple confirms that
[controls cannot present snippet views](https://developer.apple.com/forums/thread/760793).
That answer alone does not prove that every parameter prompt is unsupported,
but the current research has not established a supported way to retain this
input flow in a custom control. A custom control's ability to preserve capture
must be tested before treating it as a viable icon solution. The previous
app-opening proposal was rejected and is not part of the implementation plan.

Apple's Shortcuts editor supports choosing a built-in glyph without editing
the shortcut's actions; this does not provide our custom Lucid head. See
[shortcut icon settings](https://support.apple.com/guide/shortcuts/apd5ad5a2128/ios).
No icon or capture behavior has been changed; the custom-head icon is unresolved.

See [implementation](QUICK_CAPTURE_IMPLEMENTATION.md) and [user setup](IOS_SHORTCUT_SETUP.md). The older claims that this was a five-minute plugin toggle or required Toolbox Pro were stale: the referenced Swift implementation was missing, and the new action uses its own native credential flow.
