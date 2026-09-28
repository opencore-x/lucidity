# Mobile 0.6.2 beta, 29 September 2026

Fresh native builds include the iOS task-sheet priority menu and separate Upcoming/History sections, stable Dashboard card geometry, provider/model names in the composer, Today without the personal greeting, subtle planning transitions, and immediate Fast mode listening without the extra Chat icon. Fast mode resumes after silence and still exposes microphone permission errors.

Source: clean merged commit `026264b632868ecbd36453b084541d69c3bd88d4`. PRs [419](https://github.com/opencore-x/lucidity/pull/419), [420](https://github.com/opencore-x/lucidity/pull/420), [421](https://github.com/opencore-x/lucidity/pull/421), [422](https://github.com/opencore-x/lucidity/pull/422) and [423](https://github.com/opencore-x/lucidity/pull/423) preserve their focused commits. No public store rollout or OTA publication was performed.

## iOS

**0.6.2 (1199)** uploaded directly to Apple with delivery/build ID `009269ef-4296-48d9-a354-7b176b3f56f7`. App Store Connect confirms `VALID` / `IN_BETA_TESTING`; the existing Neucleosoft internal group has this build and includes the owner. Install it by updating regular Lucidity in TestFlight. Physical installation of this new build remains unverified.

The signed IPA is 60,196,415 bytes, SHA256 `0e5e93ade597ea6ed410ae6d41ab8ef2e1dc4fe10b8a4aec7a4ab2529efb76a6`. Artifact checks verify all three app/Watch bundle versions, distribution signing, production APNs/iCloud entitlements, production API/live Clerk, beta update channel, clean source, iCloud Notes and runtime `7-icloud-journal-watch-capture`.

## Android

**0.6.2 (1200)** is submitted to the existing Play internal track through [EAS submission `22cda59b-0aac-413f-9653-7ac59ae03abb`](https://expo.dev/accounts/ankitsejwal/projects/lucidity/submissions/22cda59b-0aac-413f-9653-7ac59ae03abb). The Google Play API confirms internal release `0.6.2`, version code `1200`, status `completed`. The other tracks remain empty. Existing internal testers can update through Google Play.

The signed AAB is 92,225,940 bytes, SHA256 `8d3f783a0cda0db64a2b4f617fb3d47dad2a2b1588f05b6471288b589a2ee6f4`. Bundletool validation, ZIP integrity, JAR signature and existing upload-certificate comparison pass. The embedded manifest verifies version/code/package, clean source, release mode, production API/live Clerk, beta channel, local Notes and runtime `5-android-push-speech`. Physical Android installation and reminder delivery remain pending; the owner has no Android phone. The existing Android acceptance task remains open.

## Validation and build environment

400 mobile tests and 142 shared tests pass. Shared build, mobile types and brand checks pass; lint has no errors and 105 existing warnings. Native iOS checks passed separately for the changed surfaces, with synthetic data/provider/speech fixtures. They do not establish real microphone or physical release-device acceptance. See the individual UI verification records.

Expo Doctor passes 18/21. Existing findings concern the local EAS CLI dependency, direct config-plugins dependency and SDK patch suggestions. The existing Android twin audit also remains nonzero for shim-backed screens, unmapped icons and a platform-specific task-sheet export. These are recorded separately from successful native compilation. GitHub checks could not start because of account billing limits; local checks are the validation evidence.

Cloud build credits were exhausted on both platforms, so both artifacts were built locally with existing signing identities. Android's first attempt exhausted its 512 MiB Java Metaspace limit. The retry used two workers, a 3 GiB heap and 1.5 GiB Metaspace and passed. The first iOS archive also encountered disk exhaustion; sequential native builds succeeded after cleanup. No subscription purchase, new signing key or dependency upgrade was needed.

The root `.gitignore` now explicitly excludes Conductor `.context` contents. EAS archive inspection showed that its copy step did not honor the existing worktree-local exclusion. The corrected upload archive was checked for scratch contents, private environments, signing files and installed dependencies before upload.

Signed artifacts, full Xcode archive/dSYMs and receipts are preserved under `~/.lucidity/releases/0.6.2-2026-09-29/`. Older release archives and two daemon rollback backups were losslessly compressed, checked against every original file, and retained as ZIPs. Regenerable downloads, copied device symbols, disposable verification installs and this release's generated build output were removed. Roughly 11 GiB is now free, up from about 0.3 GiB at the start.

The preview stack remains on this workspace: Metro 8098, API 3001 and local PostgreSQL 55349. The Mac's LAN address changed to `192.168.1.6`; `.env.local` and the isolated API launcher were updated. The API launcher rejects a nonlocal database and runs no reminder workers. Production reminder sending remains enabled. No personal source, simulator userdata, database files or signed release artifacts were deleted.
