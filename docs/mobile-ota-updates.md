# Mobile OTA releases

Latest verified beta publication: [27 September 2026 release receipt](mobile-release-2026-09-27.md).

TestFlight (`testflight`) and Play internal testing (`play-internal`) use the
`beta` EAS Update channel. Public store builds use the separate `production`
profile/channel. A channel belongs to the binary, not to a TestFlight group:
do not promote a beta binary to the public store if it should receive production
updates. Preview/pilot/simulator builds use `preview`.

Local `ios:testflight` and `android:release` scripts embed `beta` too. They pin
iOS to iCloud Notes and Android to local Notes, matching the cloud profiles.
Override `LUCIDITY_UPDATE_CHANNEL=production` for a deliberate public build.
Build 0.2.7 and earlier did not embed a channel and need a new store build first.

## Tester experience

On a full launch, the installed app starts immediately and checks for updates in
the background. Returning to the app also checks, at most every 15 minutes. Once
an update has downloaded, an "Update ready" toast offers Restart or Later;
nothing reloads on its own, so an active chat or draft is never interrupted.
Without a restart the update applies on the next full launch. Builds before the
toast shipped only apply it on the next full launch.

TestFlight/Play build numbers do not change when an OTA is installed. Settings
shows the store version and build next to an Update row: "Built in" or the
running update's publish time and id. Expo's embedded-update fallback and error
recovery remain enabled.

## Publish a compatible update

First follow the [development and prerelease workflow](development-workflow.md).
From a clean checkout of current `main` with a passing prerelease receipt that
includes native keyboard verification:

```sh
cd apps/mobile
pnpm update:beta all "Describe the user-visible fix" --dry-run
pnpm update:beta all "Describe the user-visible fix"
```

Use `ios` or `android` instead of `all` to publish only one platform. The script
exports each platform separately, inheriting its build profile environment and
loading production EAS environment variables. This is essential: the iOS bundle
must use iCloud Notes and its iCloud runtime, while Android uses local Notes.
Do not replace this with a single `eas update --platform all` invocation.

`pnpm update:production all "Release message"` targets public builds separately.
Publishing requires EAS authentication. Neither a commit nor a merge publishes
an OTA automatically. If one platform fails, check `eas update:list` before
retrying just that platform; the preceding upload may already have succeeded.

The wrapper also requires authenticated GitHub access (`gh auth login`, or
`GH_TOKEN` with Actions read access). It checks the exact source tree against the
passing `Prerelease` run. Failed/skipped checks and stale receipts stop publication.
Before uploading either platform, it generates each platform's native fingerprint
under its release profile and requires a matching finished EAS store build with
a runtime. No matching build or missing fingerprint metadata blocks the OTA;
build and distribute a compatible binary first. Do not bypass this with raw
`eas update`. `--dry-run` prints the export plan without claiming release approval.

Create each channel once (`eas channel:create beta --non-interactive`) and verify
its branch mapping with `eas channel:view beta`. The EAS update branch is separate
from the Git branch. Verify published platform/runtime pairs with `eas update:view`.

## Native compatibility and rollback

Read the current runtime values from `apps/mobile/app.config.ts` and verify the
target binary's runtime and native fingerprint in EAS. Historical runtime numbers
in release notes do not establish compatibility with today's source.
Native dependency/module, SDK, permission, entitlement or other native changes
need a new runtime and store build before publishing dependent JavaScript.

Android push uses the public `apps/mobile/google-services.json` configuration for
both `com.lucidity.app` and `com.lucidity.app.dev` in Firebase project
`opencore-lucidity`. The private FCM service-account key belongs in EAS Credentials,
never this file or the repository. Both identifiers need an FCM V1 assignment.

Inspect the actual signed artifact before upload: iOS `Expo.plist` must contain
`EXUpdatesRequestHeaders` with `expo-channel-name: beta`; Android's manifest must
contain the corresponding updates request-header metadata. Verify the runtime,
production API/authentication and platform Notes storage in the artifact too.

For a bad OTA, use `eas update:rollback` and select the affected channel/runtime;
roll back to a known-good update or the embedded bundle. Confirm the resulting
update with `eas update:list`. Devices must connect to fetch a rollback.

References: [Expo deployment](https://docs.expo.dev/eas-update/deployment/),
[update behavior](https://docs.expo.dev/eas-update/download-updates/),
[runtime versions](https://docs.expo.dev/eas-update/runtime-versions/).
