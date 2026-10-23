# Mobile 0.12.0 beta release

The user authorized EAS builds and uploads to TestFlight and Google Play internal testing. Both builds use clean merged main `166a44698611e1dc53f9128d79be1edc179e8a2d`. The version-only commit in [PR #474](https://github.com/opencore-x/lucidity/pull/474) already prepared `0.12.0`; the stores and EAS were still on `0.11.0`, so another marketing-version bump was unnecessary. Open PR #475 is outside this release.

## Verified store availability

Both builds and store submissions finished. Independent store checks at 20:13 UTC on 23 October (24 October in India) confirm:

- **iOS 0.12.0 (1211) is available in internal TestFlight.** Apple build `7ae57a12-056a-485b-82af-7ab9a9618f0c` is `VALID` / `IN_BETA_TESTING`. [EAS submission `86184ea8`](https://expo.dev/accounts/ankitsejwal/projects/lucidity/submissions/86184ea8-f7da-42bf-bf77-630a29f09502) finished. Apple initially processed the upload without errors or warnings before making it available.
- **Android 0.12.0 (1210) is available on Google Play's internal track.** Release `0.12.0` is `completed`, and Google's uploaded bundle SHA256 matches the verified AAB exactly. [EAS submission `406ff4dc`](https://expo.dev/accounts/ankitsejwal/projects/lucidity/submissions/406ff4dc-8e49-43df-b5a3-ccc2ec4fad3a) finished.

Do not duplicate these builds or submissions. Neither path required a new browser sign-in.

| Platform | Version | Profile | EAS build |
| --- | --- | --- | --- |
| iOS | 0.12.0 (1211) | `testflight` | [`ac7e532a`](https://expo.dev/accounts/ankitsejwal/projects/lucidity/builds/ac7e532a-9624-43e5-a9ee-fe048c9b11f6) |
| Android | 0.12.0 (1210) | `play-internal` | [`f91299a9`](https://expo.dev/accounts/ankitsejwal/projects/lucidity/builds/f91299a9-8929-471e-8813-9630d1698de2) |

Both profiles use the production API and live Clerk configuration, the beta update channel and enabled task sync. iOS Notes uses production iCloud; Android Notes remains local. EAS incremented the remote build counters and reused the existing signing credentials.

The iOS IPA is 63,323,160 bytes, SHA256 `3d45cfbc9873253e8d9e491b6d6ab5c691dad46456953f98d35052fa40f100f9`. All three signed targets contain version `0.12.0` and build `1211`. Signatures, production app/iCloud/push entitlements, embedded configuration, beta channel and required frameworks passed verification. The embedded source commit is `166a446`; the builder records branch `HEAD` and `edited: true`, while the uploaded local checkout was clean. The artifact has not been repackaged or resigned.

The Android AAB is 94,531,882 bytes, SHA256 `fe1996b193794e03d1bd0bef51650f5d3de47a68fc3f16e7cc31cc54e72b0b2b`. Its compiled manifest contains `com.lucidity.app`, version `0.12.0`, code `1210`. Bundletool validation, production configuration, beta channel, signing verification and 16 KiB alignment of all 42 arm64 native libraries passed. The signing certificate matches the previous verified Play artifact; its SHA256 is `69:5C:97:ED:8A:08:D4:59:F6:78:A1:7E:C0:B9:9A:E4:BA:D3:37:11:3B:51:83:D6:68:95:44:3D:98:E6:07:6A`. Its embedded source stamp matches the iOS artifact. The AAB has not been repackaged or resigned.

Original artifacts, verification receipts, EAS identifiers and independent store-status receipts are retained under `~/.lucidity/releases/0.12.0-eas-2026-10-24/`.

## Preflight and limitations

- Frozen dependency installation succeeded in an isolated checkout of the exact source commit.
- The scoped mobile CI command passed all four Turbo tasks using matching cached results: shared build, mobile types, lint and 527 tests (481 unit/script tests and 46 sync integrations). The release PR records the original execution. Branding verification also passed in the isolated checkout.
- Expo Doctor completed with **18 of 21 checks passing**. The three findings are the project-local EAS CLI, the direct `@expo/config-plugins` dependency, and package-version recommendations covering 31 packages. The hosted iOS Doctor reports the same findings. This is not a clean Doctor pass.
- The dependency lockfile, native modules, config plugins, app configuration and EAS profiles are unchanged from the successfully delivered `0.11.0` source `431f9b38`. React Native remains `0.86.3`, matching the installed SDK. This release retains those dependencies; a dependency upgrade requires separate validation.
- Physical-device installation and UI acceptance have not been performed for `0.12.0`.

## Release commands

This release used the project-local EAS CLI from an isolated clean checkout of main. The global launcher currently points at a missing module. Existing public production settings were loaded into the local process so app configuration could resolve before EAS loaded its hosted production environment; no credentials were copied into the checkout.

Build profiles were `testflight` and `play-internal`. After signed-artifact verification, each submission used its exact build ID with `APP_ENV=production`, using submit profile `production` for iOS and `play-internal` for Android. Existing EAS signing and service credentials were reused. No npm publication, API deployment or public store release was part of this task. The marketing version is now shipped; a subsequent mobile release needs its own version bump.
