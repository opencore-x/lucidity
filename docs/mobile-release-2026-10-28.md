# Mobile 0.15.0 and computer maintenance, 28 October 2026

All feature PRs were merged before release preparation, including daemon preparation
[491](https://github.com/opencore-x/lucidity/pull/491), mobile/API readiness 497,
MCP task context 500, Android readiness 501 and automatic-update foundation
[502](https://github.com/opencore-x/lucidity/pull/502). Release preparation
[503](https://github.com/opencore-x/lucidity/pull/503) preserves source commit
`d7b128518d6c4ea6707b6e2923ff71bdd15a82e0`, merged at `98d71699`.
Merges preserve commit history. This release is for internal testing.

## Validation and API

Local checks passed: 574 mobile unit/script tests, 46 SQLite integration tests,
mobile types and branding. Lint has zero errors and 174 warnings. Expo Doctor
passed 18/21, retaining the known local EAS CLI, direct config-plugins and SDK
package-version findings. These results do not establish physical-device acceptance.
GitHub Actions remains blocked before execution by account billing.

API revision `ec42e40ba96bfcbacc1df73b05c5b9f2c8408f40` is deployed on the existing
DigitalOcean host. A clean frozen Linux AMD64 build with Node 24.22.1 and pnpm
10.28.1 passed 515 API tests and 17 deployment tests, with no skips, plus packaged
runtime checks. The verified PostgreSQL 17 backup is
`/opt/apps/lucidity-api/backups/pre-0.15.0-20261028-pg17.dump`.
Authenticated routes, sync keys, daemon presence and unauthenticated update-endpoint
rejection passed after deployment. Production environment contents are unchanged,
colocated services remain healthy, and temporary SSH access was removed.
See the [deployment receipt](../infra/api/test/results/production-2026-10-28.json).

## iOS

**0.15.0 (1214) is available in internal TestFlight**. Apple independently reports
`VALID` / `IN_BETA_TESTING`.
[EAS build 7e27b11f](https://expo.dev/accounts/ankitsejwal/projects/lucidity/builds/7e27b11f-cab2-454f-bf21-8cce76667f83)
and [submission 837792d8](https://expo.dev/accounts/ankitsejwal/projects/lucidity/submissions/837792d8-6e5e-43f9-ba25-1851eb68a416)
are finished. The `testflight` profile embeds production services, live Clerk,
beta channel, enabled task sync and production iCloud. The new app privacy manifest
requires native runtime `12-icloud-privacy`; non-iCloud iOS uses `9-privacy`.

The unchanged signed IPA is 63,560,302 bytes, SHA256
`eb883010bb6c9abbc44653a761ef3a21ada12a07538d2abe300591653d43d3dc`.
All three targets have the expected version/build. Deep strict signature checks,
production push/iCloud/app-group entitlements, native ComposerKeyboard presence,
embedded configuration and all 13 app privacy declarations passed. Embedded source
is `d7b1285`; generated EAS config reports `edited: true` despite the clean upload.

## Android

Android **0.15.0 (1215)** built successfully using local EAS preparation and the
`play-internal` profile from the same source as iOS. Production services, beta
channel, enabled task sync, local Notes and runtime `8-android-chat-artifacts`
are verified. The cloud quota rejected the first attempt before creating a build
artifact, consuming version code 1214; the quota resets on 1 November.

Local EAS used CLI 23.2.0, local-build plugin 23.1.0, Node 22.17.0, pnpm 10.28.1
and Java 17.0.20.1. Gradle's distribution download timed out; the official Gradle
9.3.1 archive was independently SHA256-verified and cached. Gradle then resumed in
the preserved EAS native project with its original signing/version configuration.
The interrupted session required another incremental resume, which passed all
1,295 tasks (560 executed, 735 up-to-date). Local tracking ID is
`9e847dfb-94fc-43d0-954d-e81b8a4de272`; it is not a cloud build ID.

The unchanged signed AAB is 97,009,445 bytes, SHA256
`b3c570be773a54c44f821aa777b35da6f2223c8b4efb855a1221b0c13a67053f`.
Bundletool validation, package/version/runtime, production configuration, embedded
Firebase identity, target SDK 36 and the existing Play upload certificate passed.
All 42 arm64 libraries have 16 KiB segment alignment. The original bundle was not
repackaged or resigned.

**0.15.0 (1215) is available on Google Play internal testing.**
[EAS submission 7f6ce512](https://expo.dev/accounts/ankitsejwal/projects/lucidity/submissions/7f6ce512-a90d-4332-83b0-245666a2b86f)
finished successfully. Independent Google verification at 08:45 UTC confirmed the
internal release is `completed` and its bundle SHA256 matches the original above.
The completed disposable EAS build, including its temporary signing copy, was
removed after retaining and verifying the artifact.

## Daemon and MCP

Ordinary daemon/MCP 0.9.6 was rebuilt from `ec42e40b`. Local package verification
passed CLI, SQLite, speech, provider/Codex RPC and both MCP entry points; 27 MCP
tests passed. The verified package is installed outside the checkout at
`~/.lucidity/installations/0.9.6-ec42e40b/`. Claude and Codex standalone MCP
configurations now use that installation, preserving credentials and other
settings. A fresh process exposed 48 tools, the updated task schema and a successful
authenticated task read. Existing clients may need to reconnect their MCP process.

Daemon migration/restart **completed at 08:10 UTC**, with receipt status `verified`.
Launchd runs PID 86318 from the retained installation; authenticated API checks and
relay presence passed. The CLI also uses the retained package. The one-shot helper
`my.lucidity.release-refresh.20261028` explicitly disabled KeepAlive, acquired an
exclusive durable execution marker and unloaded itself after success. Its files,
backups and receipt are retained at `~/.lucidity/release-maintenance/20261028/`.
Success/rollback/repeat-guard tests passed before scheduling it.

The daemon no longer depends on this checkout. Preserve `~/.lucidity`, its retained
installation, state and backups. Existing untracked `.pnpm-store/` and `app.json`
were untouched and need separate consideration before cleanup. The Android build
was interrupted when the old daemon session ended; it resumed incrementally with
the same signing configuration and version code.

## Remaining work and retained evidence

Task #524 remains the automatic-update decision/resume store. Mandatory updates
have no settings toggle. They are not enabled by this ordinary rebuild: signed
production catalogs, trust/bootstrap setup, mobile release identities, supervisor
migration and full platform/active-work acceptance remain pending. No npm package
was published and no managed installation was enrolled.

Task #527 retains physical iPhone/iPad/Android acceptance, including upgrade/data
preservation, consent/deletion/reporting, account isolation, notifications, Notes
and paired-computer behavior. Public release decisions and promotion remain in
#509 and #528. Store availability does not prove device installation or interaction.

Signed artifacts and verification/store receipts are retained outside the checkout
under `~/.lucidity/releases/0.15.0-2026-10-28/`. Detailed build/deployment logs and
the exact API archive are in `.context/release-2026-10-28/`. Local build credentials
and raw worker logs are private; do not attach or commit them.
