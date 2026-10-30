# Mobile 0.16.1 iOS OTA, 30 October 2026

Published to beta for native runtime `13-icloud-live-activity` after the user
requested immediate publication. [EAS update group](https://expo.dev/accounts/ankitsejwal/projects/lucidity/updates/d2a2ed15-13f1-4080-903a-7b22c61da9ca).

- Group: `d2a2ed15-13f1-4080-903a-7b22c61da9ca`.
- iOS update: `01a18ba0-a284-7651-806a-4f13f99725ba`.
- Release source: `abddad6b2c676aef4814fff53ed3b7a00f21de80`, local branch
  `release/mobile-0.16.1`, retained in the shared repository.
- Base: signed 0.16.0 (1217), source `f66eaa5`. Its retained IPA independently
  confirms beta channel, enabled updates and runtime `13-icloud-live-activity`.
  This was a local build and is absent from the EAS cloud build list.
- Only the Code keyboard fix and preparation logo/tip fix were cherry-picked,
  followed by the 0.16.1 version commit. Native code and dependencies are unchanged.
  Original fix commits: `034fdfb2`, `93739a1c`; release equivalents: `500d8707`,
  `ae636cfe`. No Android OTA or GitHub push was performed.

## Validation

The exact release files match the simulator-tested Code components. Main/worktree,
both appearances, long drafts and accessibility-large passed actual local Send
checks. Preparation, Retry and scroll dismissal/reopening were also checked.
[Capture details](design-references/lucidity-ui.md#code-keyboard-and-preparation-30-october-2026).
Release checkout TypeScript passed, focused lint had zero errors (seven existing
warnings), keyboard unit tests passed 3/3 and OTA script tests passed 5/5.

Production export succeeded. Source-map contents independently matched both fixed
production files. The first upload failed at Expo DNS resolution before publication;
the retry reused that export. After publication, a protocol-1 request to the Expo
update endpoint with iOS, beta and runtime 13 returned the exact update above.
Its launch-asset SHA256 matched the local Hermes bundle. The served manifest
confirmed version 0.16.1, clean source `abddad6b`, production API/live Clerk,
iCloud Notes and enabled task sync. Raw export, logs and served manifest remain in
`.context/` of the originating checkout; the isolated release clone is
`.context/mobile-0.16.1-ota/`.

This establishes publication and server delivery for the matching runtime, not
installation or physical-iPhone acceptance. Launching the compatible TestFlight
app downloads the update; the existing Update ready toast offers Restart.
Older native runtimes require their own compatible release and do not receive this OTA.
