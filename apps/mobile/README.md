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

The EAS `simulator` profile creates a standalone iOS preview using production
services without incrementing the store build number. Use `simulator-dev` for a
development build that connects to Metro.

[app.config.ts](app.config.ts) reads environment files from the monorepo root:
development loads `.env` followed by `.env.local`; `APP_ENV=production` loads
`.env.production`. Configure `EXPO_PUBLIC_API_URL` and
`EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY` for the intended API/auth environment. Public
variables are bundled into the app. See the root
[environment guidance](../../README.md#environment) and
[repository instructions](../../CLAUDE.md) for backend setup and native gotchas.

### Social sign-in setup

Clerk's Development and Production instances have separate social connections.
Enabling GitHub in Production does not enable it for a development build. Select
the instance matching the app's publishable key, then open **Configure → SSO
connections** and enable Apple, Google, and GitHub for sign-up and sign-in.
Development can use Clerk's shared provider credentials; Production needs custom
credentials. See [Clerk's social connection setup](https://clerk.com/docs/guides/configure/auth-strategies/social-connections/overview).

Keep the native return URLs registered: `lucidity://` (iOS sign-in),
`lucidity://sso-callback` (Android sign-in), and `lucidity://github-connect`
(Dashboard account linking). See [GitHub card setup](../../docs/github-contribution-deck.md)
for the API migration and refresh behavior. Reload the app after changing a connection so
Clerk refreshes its settings. Check both an existing account and a new sign-up on
a device: reaching GitHub's authorization page verifies the provider handoff,
while returning to a signed-in Lucidity screen verifies the complete flow.

## Validation and releases

The app icon, launch screens, and sign-in artwork are generated from the original
[shared brand SVGs](../../packages/shared/assets/brand/README.md), also used by the
connect-computer page. Run `corepack pnpm --filter @lucidity/mobile brand:sync` after
changing that artwork; `brand:check` verifies the committed PNGs match the sources.
The chalk mark sits on a violet aurora gradient for the app icon and on transparency
for launch and sign-in. The gradient uses the sign-in backdrop's palette and soft
light pools. Android keeps it in a separate adaptive-icon background so themed icons
can use the transparent monochrome mark. Android assets include padding for their
circular masks. A small leftward optical offset balances the head in icons and on
sign-in (6 points); the wordmark stays centered with its original arrow and aspect ratio.

Icon and native launch-screen changes need a new app build; an OTA update only
updates the in-app artwork. Verify launch screens in a preview or production build,
as described in the [Expo splash-screen guide](https://docs.expo.dev/develop/user-interface/splash-screen-and-app-icon/).

Mobile releases are explicit. Run [Mobile beta release](../../.github/workflows/mobile-beta.yml) manually from `main`, choosing Android, iOS or both. It uploads the selected main commit to [the EAS workflow](.eas/workflows/beta-release.yml), which verifies mobile code, builds the selected signed apps, and submits them to TestFlight or Google Play internal testing. Ordinary merges do not release apps. The repository's `EXPO_TOKEN` secret authenticates a
dedicated Expo CI user; signing and store submission credentials stay in EAS.
Store processing happens after submission and can delay availability to testers.

GitHub exits after EAS accepts the workflow and puts its run link in the job summary. A green dispatch does not prove a successful build or store submission. Follow that link for the release result. Another active beta workflow blocks a new GitHub dispatch; finish or cancel it in EAS before retrying. Compatible JavaScript-only changes can use `update:beta` instead of a native build.

To release a reviewed checkout manually without building on this Mac:

```sh
corepack pnpm --filter @lucidity/mobile release:beta
```

Wait for both build and submission jobs before treating a release as delivered.
Use the existing build ID to retry a failed submission instead of rebuilding.
The `ios:testflight` and `android:release` scripts are legacy local-build tools;
use `release:beta` for cloud releases.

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
