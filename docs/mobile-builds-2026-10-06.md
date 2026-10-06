# Mobile 0.8.0 builds, 6 October 2026

I merged the local-first task implementation in [#437](https://github.com/opencore-x/lucidity/pull/437) with all 127 commits preserved, then merged the version-only [#440](https://github.com/opencore-x/lucidity/pull/440). Both EAS builds finished and passed signed-artifact verification from clean merged source `e75b1251a29b7b7b6cf3db603ad60a5ef6e27661`.

**iOS:** 0.8.0 (1205), [EAS build `ab8d3551`](https://expo.dev/accounts/ankitsejwal/projects/lucidity/builds/ab8d3551-c1ae-459d-9446-ece113e71144), profile `testflight`.

**Android:** 0.8.0 (1204), [EAS build `705cc8bb`](https://expo.dev/accounts/ankitsejwal/projects/lucidity/builds/705cc8bb-1500-4b1a-83b5-3052ab130020), profile `play-internal`.

I submitted the existing iOS build after it was reported missing from TestFlight. [Submission `b5f26fc9`](https://expo.dev/accounts/ankitsejwal/projects/lucidity/submissions/b5f26fc9-8aff-4128-9a88-e933307ce4f6) finished successfully. App Store Connect confirms 0.8.0 (1205), build `3412783d-67ae-488e-8ea8-2e15b5c29da4`, is `VALID` / `IN_BETA_TESTING` and available to internal testers. No replacement build was needed. Android remains built but unsubmitted; Google Play internal testing remains on 0.7.2 (1203).

Both actual packages contain `com.lucidity.app`, the production API, live Clerk and channel `beta`. iOS uses runtime `8-icloud-journal-watch-powersync` with iCloud Notes; Android uses `6-android-powersync` with local Notes. Task sync is explicitly disabled in both builds until the hosted service is ready. No public App Store release or OTA publication was performed.

The original IPA passes ZIP integrity, strict code-signature checks, distribution profiles and entitlements for the main app, Watch app and complications extension. All three targets contain version 0.8.0 (1205). The AAB passes JAR signature verification with the known production upload certificate and validation with official bundletool 1.18.3. Every ARM64 native library passes the static 16 KiB ELF LOAD alignment check; this is not a physical 16 KiB device test.

Both artifacts' embedded configuration, source commit, runtime, beta channel, Hermes bundle and native PowerSync/OP-SQLite components match their build records. Their cloud-generated Settings stamps report `edited: true`; the uploaded local checkout was clean, and EAS metadata and both embedded commits match `e75b1251`. These are static artifact checks, separate from the earlier native acceptance. Physical installation of either new store binary remains unverified.

The IPA is 63,220,307 bytes with SHA-256 `77f4b33f9607b33ebea1ea25f7b1d46195c17351533c903e69daca4771bab20d`.

The AAB is 94,491,687 bytes with SHA-256 `d4d9c86979090f07723ee4dc5787640c2c6d143e697918f39c3d88d43430cbda`.

Offline project tasks now show **Number after sync** until the server assigns their project number. UUIDs remain stable through creation, project moves, restart and replay. The follow-up also fixes concurrent REST moves that could clear an already allocated number. See [the sync checkpoint](mobile-sync-design.md) for the UUID/number contract, source commits and proof limits.

Final local verification passes 456 mobile unit tests, 41 real SQLite tests and 391 API tests. Mobile types and brand assets pass; the changed task-sheet files retain four existing lint warnings. Expo Doctor remains at 18/21 with the previously recorded local EAS CLI, direct config-plugins and recommended SDK-patch findings. Earlier signed-in native acceptance remains separately scoped to its recorded source; the numbering follow-up adds real SQLite/checkpoint and PostgreSQL concurrency regressions.

The feature merge started Render deployment `dep-db24ffjl550s73c1i8t0` from `7c18fbe71fe1c8d53e3b363d6d348d80df081c40`. Its build and pre-deploy migration step succeeded, and it became live at 01:04:57 UTC. The Render hostname and `https://api.lucidity.my` return HTTP 200 for health and HTTP 401 for an unauthenticated profile request. This is the existing API hosting pipeline, separate from the unprovisioned DigitalOcean PowerSync service. Logical replication and mobile task sync remain disabled.

Protected build requests, logs and verification receipts are under `.context/native-acceptance/release-0.8.0/`; unchanged signed artifacts and `testflight-verified.json` are retained in `~/.lucidity/releases/0.8.0-eas-2026-10-06/`. Lucidity #486 is complete with the iOS submission follow-up recorded in its comments. #471 retains hosting and activation for the next session; parent #25 remains open for the wider feature audit.
