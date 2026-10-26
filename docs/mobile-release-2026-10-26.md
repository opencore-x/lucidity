# Mobile 0.14.0 and API release — 26 October 2026

This release integrates the iPad navigation/composer work, native keyboard shortcuts,
attachment picker simplification and queue placement fixes with the private Lucid
invocation replies and MCP task tools from the other agent. On wide iPad chats, the
composer omits its duplicate Stop button while navbar Stop is available; it restores
Stop when the keyboard covers the navbar. Phone behavior is preserved.

PRs [492](https://github.com/opencore-x/lucidity/pull/492),
[493](https://github.com/opencore-x/lucidity/pull/493),
[494](https://github.com/opencore-x/lucidity/pull/494) and
[495](https://github.com/opencore-x/lucidity/pull/495) are merged, preserving commit
history. PR 494 first preserves the previously shipped 0.13.0 archive-browser work.
PR 495 corrects a test to compare task detail before/after daily-plan updates using
the same GET representation, including the new nullable assignee field.

## Checks and production API

Mobile TypeScript, lint and branding passed, along with 545 mobile unit/script tests,
46 sync integration tests and 101 focused daemon tests. The Linux AMD64 API build
passed all 494 API tests and 17 deployment tests with no skips. The packaged runtime
also passed health, authentication and authenticated user/Lucid endpoint checks.
Hosted Expo Doctor reported 18/21 checks on Android, retaining the existing local
EAS CLI, direct config-plugins dependency and SDK patch-version findings. This is
not a clean Doctor pass. No simulator or emulator was used for this release
continuation. These checks do not establish installation or interaction with the
final store binaries on devices.

GitHub Actions was blocked by account billing, so the existing manual deployment
path installed API revision `e39b93672b4dfb4a8167515e7be1a52cc7815cbd` on the existing
DigitalOcean host. A PostgreSQL 17 backup was verified before applying the additive
private-reply migration. The backup is
`/opt/apps/lucidity-api/backups/pre-0.14.0-20261026-pg17.dump` (1,701,095 bytes).
The former API release `bcfddae99925ddc9c7f04775a17e5c0b0af1e8a4` remains available
for rollback.

The new container is healthy with its existing read-only filesystem and 512 MiB
limit. Protected environment contents are unchanged. Authenticated health, user,
tasks, conversations, Lucid, sync keys and observer relay checks passed after deploy;
unauthenticated user access returned 401. The colocated sync and invoicing services
remained healthy. The temporary deployment SSH firewall rule was removed and its
absence verified. Temporary local build/test containers and their cache image were
removed to recover disk space.

## Mobile artifacts

Both builds are **0.14.0 (1213)** from clean source
`4072b18dd71e12e885fe571b4ef3475d315b3a96`. The subsequent API test correction does
not change mobile or daemon runtime code. Both embed production services, live Clerk,
beta channel and enabled task sync. iOS uses production iCloud and native runtime
`11-icloud-composer-keyboard`; Android uses local Notes and retains
`8-android-chat-artifacts`.

| Platform | Profile | EAS build |
| --- | --- | --- |
| iOS | testflight | [431deb50](https://expo.dev/accounts/ankitsejwal/projects/lucidity/builds/431deb50-4b0f-45fc-a141-5a574c9778a9) |
| Android | play-internal | [38ff7f56](https://expo.dev/accounts/ankitsejwal/projects/lucidity/builds/38ff7f56-3804-4d28-b0cc-e4bd191a26f6) |

The original iOS IPA is 63,539,237 bytes, SHA256
`aa97050a1e86c75556eef34489421ff542b4003a77c3565df097ce740b311089`.
All three signed targets contain 0.14.0 (1213). Deep strict signature verification,
production app/iCloud/push entitlements, embedded production settings and presence
of the native ComposerKeyboard module passed. Embedded source is `4072b18`; EAS
reports `edited: true` in the generated app config while the uploaded checkout was
clean. The original artifact was not repackaged or resigned.

The original Android AAB is 96,993,598 bytes, SHA256
`22dad1deff557b957523f78c8cb603780f9d7fc6af397055e049e014e20cf9e8`.
Bundletool validation, package/version manifest values, compiled native runtime,
beta channel, production configuration, signature and the previous Play upload
certificate passed verification. All 42 arm64 native libraries have 16 KiB segment
alignment. The original bundle was not repackaged or resigned.

iOS is available in internal TestFlight: Apple reports 0.14.0 (1213) as `VALID` /
`IN_BETA_TESTING`.
[EAS submission 0be01729](https://expo.dev/accounts/ankitsejwal/projects/lucidity/submissions/0be01729-db36-4d0d-ac7a-c3ca4346c86c)
finished successfully.

Android is available on Google Play internal testing: release `0.14.0`, version
code `1213`, is `completed`, independently checked at 21:57 UTC on 25 October
(03:27 IST on 26 October). Google's bundle SHA256 matches the original above.
[EAS submission 959ed8c8](https://expo.dev/accounts/ankitsejwal/projects/lucidity/submissions/959ed8c8-b281-4f16-b0e8-7889728128f5)
finished. Initial submission `14386f65-d445-4028-b5bf-b28b4463e52b` failed with a
deleted Play edit after an overlapping inspection. Retrying the same verified
build succeeded; no additional build or version code was created. The runbook now
requires waiting for EAS to finish before opening a Play inspection edit.

Original artifacts and receipts are retained under
`~/.lucidity/releases/0.14.0-eas-2026-10-26/`. Detailed local validation/deployment
logs and the exact API archive are in `.context/release-2026-10-26/`. Verify these
exact IDs and store receipts before retrying a submission. No public-store
promotion or tester invitations were performed.

## Daemon restart incident and recovery

The daemon and its workspace dependencies rebuilt successfully from `e39b9367`.
Later commits only document this release. To avoid terminating the coding session
before release completion, the restart was delegated to an idle-waiting helper
submitted as `my.lucidity.release-restart.20261026`.

That helper was incorrectly described as one-shot. Inspection on 26 October found
the submitted launchd job had `keepalive` enabled and had run 157 times. Each new
invocation waited for idle and restarted the daemon again. The daemon consequently
started and shut down approximately once per minute; these were requested shutdowns,
not application crashes. The helper also overwrote its previous receipt on each run.

The helper was removed with `launchctl bootout`, leaving daemon PID `64483` running.
Its absence was verified, and no corresponding persistent LaunchAgent/LaunchDaemon
plist was found. The local helper entry point now exits without restarting anything;
the original script and last overwritten receipt are retained for diagnosis.
`daemon-restart.json` now records `helper_removed`, rather than claiming a successful
one-shot restart. Recovery checks are stored in
`.context/release-2026-10-26/api-after-restart-loop-fix.json` and
`daemon-restart-loop-recovery.json`.
Authenticated API and daemon relay checks passed after removal. Observation across
the previous restart intervals found the same PID and launch count, with no new
shutdown or startup log entries. Executing the retired helper confirmed it refuses
to perform another restart.

Do not use `launchctl submit` for a presumed one-shot restart. Any future deferred
restart must explicitly disable KeepAlive and acquire a durable, exclusive execution
marker before sending a restart command, so a relaunched helper cannot repeat it.
Verify the loaded job configuration and ensure the helper is unloaded after use.
