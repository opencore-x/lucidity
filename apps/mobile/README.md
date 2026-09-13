# Lucidity mobile

The Expo app for iOS, iPadOS, and Android. Tasks, projects, and journal storage
use the hosted API; connecting a computer adds AI and explicitly enabled local
capabilities.

## Try the company pilot

The mobile pilot uses **iOS 0.2.0 (1180)** in internal TestFlight and
**Android 0.2.0 (1181)** in Google Play internal testing. Android publishing access
is connected to Expo; physical Play installation/update acceptance is still pending.
Follow the [teammate setup guide](../../docs/company-pilot.md)
and [Play setup guide](../../docs/play-internal-testing.md).
See [release evidence and remaining work](../../docs/pilot-readiness.md) before
using it for ongoing company work. Android's advanced editing and sharing controls
are still incomplete.

The release apps run independently of Metro. Local development requires a native
development build containing this project's modules; Expo Go is not sufficient.

## Development

From the monorepo root, use Node.js 22+ and the pinned package manager:

```sh
corepack pnpm install --frozen-lockfile
corepack pnpm dev:mobile
```

The second command starts Metro. Connect an installed native development build.
On a Mac with Xcode and a configured device, `corepack pnpm ios:local` builds and
runs the iOS development app. EAS development and simulator profiles are in
[eas.json](eas.json). The `ios` and `android` package scripts start Metro and open
a client; they do not compile a new native binary.

[app.config.ts](app.config.ts) reads environment files from the monorepo root:
development loads `.env` followed by `.env.local`; `APP_ENV=production` loads
`.env.production`. Configure `EXPO_PUBLIC_API_URL` and
`EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY` for the intended API/auth environment. Public
variables are bundled into the app. See the root
[environment guidance](../../README.md#environment) and
[repository instructions](../../CLAUDE.md) for backend setup and native gotchas.

## Validation and releases

For a signed Android build and automatic Google Play internal-test submission, run
`pnpm --filter @lucidity/mobile android:release:internal` from the repository root.
Complete the [one-time Play publishing setup](../../docs/play-internal-testing.md#connect-google-play-to-expo-once)
first. The command starts an EAS workflow and waits for its result; the existing
`android:release` script only builds locally.

Run from the monorepo root:

```sh
corepack pnpm --filter @lucidity/mobile check-types
corepack pnpm --filter @lucidity/mobile lint
corepack pnpm --filter @lucidity/mobile check-android
corepack pnpm --filter @lucidity/mobile test
```

Also inspect Expo Doctor before release builds and perform native acceptance on
both platforms. Matching platform filenames and passing TypeScript do not prove
feature parity. Follow the [pilot device matrix](../../docs/pilot-readiness.md#first-real-device-session)
and verify persisted values through the API when testing native text fields.

EAS owns remote build counters and increments production/pilot builds. Verify the
version and build number inside the signed artifact as well as the EAS dashboard.
Native dependency changes require new binaries and compatible runtime versions;
see [release maintenance](../../docs/pilot-readiness.md#distribution-and-later-maintenance)
before publishing an OTA update.
