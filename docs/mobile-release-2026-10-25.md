# Mobile 0.13.0 beta release

EAS builds and submission to TestFlight and Google Play internal testing are authorized. This release combines main `8492063c` with the compact archive browser and restore toast. The isolated checkout is `/private/tmp/lucidity-mobile-0.13.0`, branch `release/mobile-0.13.0`; the working feature checkout and local main were preserved. No branch has been pushed or merged through GitHub for this release.

Both builds use version 0.13.0 and build 1212. iOS source is `5b49acb7110982b215b920a68a8f37f5eec760ce`; Android source is `84be98b33d1bb2f4c1844d0fce48be0090486e45`. Their only source difference is the Android native runtime identifier and its comment. The iOS override stays `10-icloud-chat-artifacts`; Android is `8-android-chat-artifacts`.

| Platform | Profile | EAS build |
| --- | --- | --- |
| iOS | testflight | [9b5a21d1](https://expo.dev/accounts/ankitsejwal/projects/lucidity/builds/9b5a21d1-bae6-45bb-8c49-cffe214c4588) |
| Android | play-internal | [5ba5102a](https://expo.dev/accounts/ankitsejwal/projects/lucidity/builds/5ba5102a-6c27-41b6-8fd3-ae367c2ad9e6) |

The first Android build, `aeb6f80d-8c02-44d6-a014-c8f428dd8d45` (1211), was canceled before completion or submission. Main added the native document picker after 0.12.0 but retained Android's previous runtime, so a focused release fix separates future updates from binaries missing that module. The iOS runtime was already updated and its build continued.

A frozen install and branding verification passed. The integrated mobile check passed types, lint (105 existing warnings, no errors), 535 unit/script tests and 46 sync integration tests. It caught the old Repo settings entry in the route registry and the missing archive-browser entry; `f45de4ee` fixes both in the feature checkout, included in the release as `b053b2e0`. Both EAS profiles resolved to the production app ID, API and live Clerk key, beta channel and enabled task sync. iOS uses production iCloud; Android Notes stays local. The Android runtime correction passed profile configuration and focused lint.

Hosted Expo Doctor reports 18 of 21 checks passing on both platforms, with the three existing project/dependency findings. This is not a clean Doctor pass. The archive browser was checked with 60 synthetic worktrees on an iPhone 14 Pro in both appearances. The restore-toast follow-up's phone check was blocked by the lock screen. These checks do not establish installation or live recovery on the release binaries.

iOS is available in internal TestFlight: Apple build `a9f6feb1-e6fe-43b7-8ece-90be6b018588` is `VALID` / `IN_BETA_TESTING`, independently checked at 14:12 UTC. [EAS submission `799a9243`](https://expo.dev/accounts/ankitsejwal/projects/lucidity/submissions/799a9243-21e8-41ff-9fea-9d6ebc27b37d) finished. Android is available on Google Play internal testing: release `0.13.0`, version code `1212`, is `completed`, independently checked at 14:24 UTC. [EAS submission `18b65275`](https://expo.dev/accounts/ankitsejwal/projects/lucidity/submissions/18b65275-7f6c-4efe-b2c3-628165e7bc81) finished. Google’s bundle SHA256 matches the verified original AAB. EAS identifiers and subsequent original artifacts and receipts are retained under `~/.lucidity/releases/0.13.0-eas-2026-10-25/`. Verify the exact build IDs before retrying any submission.

The original iOS IPA is 63,507,782 bytes, SHA256 `f21b71a9e664fdb4d2996426eb0d1a2afb1bea92fc7e23f41d2aa4a9c932e37c`. All three signed targets contain 0.13.0 (1212). Signatures, production app/iCloud/push entitlements, embedded services, beta channel, native runtime and required frameworks passed verification. Embedded source is `5b49acb`; the builder reports `edited: true`, while the uploaded checkout was clean. The artifact was not repackaged or resigned.

The original Android AAB is 96,980,133 bytes, SHA256 `8bccb85dd6d6ebd5e6672963b4c1e39e62eee44ebdfa5be11843362cf4a5b6ed`. Its compiled manifest contains `com.lucidity.app`, 0.13.0 and version code 1212. Bundletool validation, signature, the previous Play upload certificate, production settings, beta channel and all 42 arm64 libraries’ 16 KiB alignment passed. Its embedded source is `84be98b`; the original signed bundle was not repackaged or resigned.
