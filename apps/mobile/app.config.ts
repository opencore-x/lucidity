import { ExpoConfig, ConfigContext } from 'expo/config';
import { execSync } from 'child_process';
import * as dotenv from 'dotenv';
import * as path from 'path';
import { version } from './package.json';
import aurora from './assets/aurora.json';
import privacyManifests from './privacy/ios-privacy.json';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { gitSource } = require('./scripts/gitSource.cjs');

const APP_ENV = process.env.APP_ENV || 'development';

const envFile = APP_ENV === 'production' ? '.env.production' : '.env';
dotenv.config({ path: path.resolve(__dirname, '../..', envFile), override: true });

// `.env.local` is the per-machine override, loaded after the shared file and winning over it.
// It is gitignored, so nothing here reaches anyone else's checkout.
//
// It earns its place on Android: the emulator cannot resolve `mac-mini.local` (that is mDNS, and
// the emulator does no Bonjour), so with only the shared `.env` every query hangs and the screen
// sits on a spinner with no error anywhere. `adb reverse tcp:3001 tcp:3001` plus
// `EXPO_PUBLIC_API_URL=http://localhost:3001` in `.env.local` points it at the same API the Mac
// is running. Note a shell variable will NOT do instead: `override: true` above means the shared
// file beats the environment, which is exactly the trap CLAUDE.md records.
if (APP_ENV !== 'production') {
  dotenv.config({ path: path.resolve(__dirname, '../..', '.env.local'), override: true });
}

const iCloudVaultEnabled = process.env.LUCIDITY_ICLOUD_VAULT === '1';

// Development builds install as a separate app, "Lucidity Dev", beside the TestFlight and store
// one, so installing either never replaces the other. Everything tied to the bundle ID follows it:
// the link scheme (so Clerk hands sign-ins back to the right app), the App Group and the iCloud
// container (so a dev build can't touch the real app's data). The project name stays Lucidity, so
// both variants share one ios/ project and the release scripts' paths.
const devVariant = APP_ENV !== 'production';
const productionDisplayName = 'Lucidity Build';
const syncAcceptance = process.env.LUCIDITY_SYNC_ACCEPTANCE === '1';
if (syncAcceptance && (
  !devVariant ||
  process.env.EXPO_PUBLIC_API_URL !== 'http://localhost:58081' ||
  process.env.EXPO_PUBLIC_TASK_SYNC_ENABLED !== '1' ||
  iCloudVaultEnabled
)) {
  throw new Error('Sync acceptance requires the development app, isolated API, enabled sync and local Notes.');
}
const bundleId = devVariant ? 'com.lucidity.app.dev' : 'com.lucidity.app';
const scheme = devVariant ? 'lucidity-dev' : 'lucidity';
const appGroup = `group.${bundleId}`;
const iCloudContainer = devVariant ? 'iCloud.my.lucidity.dev' : 'iCloud.my.lucidity';
const iCloudVaultPlugin: [string, { container: string; name: string }] = [
  './plugins/withICloudVault',
  { container: iCloudContainer, name: devVariant ? 'Lucidity Dev' : 'Lucidity' },
];

const clerkPublishableKey = process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY;
const apiUrl = process.env.EXPO_PUBLIC_API_URL;
const hostedApiUrl = process.env.EXPO_PUBLIC_HOSTED_API_URL;
const roomOverride = process.env.EXPO_PUBLIC_ROOM_API_URL;
const buildApiUrl = 'https://api.lucidity.build';
const usesBuildDomain = !devVariant && [apiUrl, hostedApiUrl, roomOverride].some(
  url => url?.replace(/\/+$/, '') === buildApiUrl,
);
if (!devVariant) {
  if (!clerkPublishableKey?.startsWith('pk_live_')) {
    throw new Error('Production mobile builds require a live Clerk publishable key.');
  }
  if (usesBuildDomain && hostedApiUrl !== buildApiUrl) {
    throw new Error('Set EXPO_PUBLIC_HOSTED_API_URL to https://api.lucidity.build for the domain cutover.');
  }
  if (hostedApiUrl && (apiUrl !== hostedApiUrl || (roomOverride && roomOverride !== hostedApiUrl))) {
    throw new Error('Use the same hosted API URL for REST, the relay, and Live Activities in production builds.');
  }
  if (usesBuildDomain) {
    const clerkFrontend = Buffer.from(clerkPublishableKey.slice('pk_live_'.length), 'base64').toString();
    if (clerkFrontend !== 'clerk.lucidity.build$') {
      throw new Error('lucidity.build production builds require the matching Clerk publishable key.');
    }
  }
}
// Keep updates for the old Clerk domain off the new binaries and vice versa.
const runtimeDomainSuffix = usesBuildDomain ? '-lucidity-build' : '';

// Local Xcode/Gradle builds derive their build number from Git unless explicitly overridden.
// EAS cloud builds use remote version management and autoIncrement in eas.json. The cloud
// upload has no Git history: its app.config.ts evaluation can fall back to 1 even when the
// EAS dashboard recorded the local commit count. Inspect the signed artifact before upload.
// Local release scripts run prebuild before archiving so their native versions stay in sync.
const commitCount = (() => {
  try {
    return execSync('git rev-list --count HEAD', {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return '1';
  }
})();

// Each platform gets its own override so a re-upload of the same commit to one store does not
// silently move the other's number.
const iosBuildNumber = process.env.IOS_BUILD_NUMBER || commitCount;
// Play wants an integer, and a versionCode it has already accepted can never come back down.
const androidVersionCode = Number(process.env.ANDROID_VERSION_CODE || commitCount);

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: 'Lucidity',
  slug: 'lucidity',
  // The EAS account that owns this project.
  owner: 'ankitsejwal',
  version,
  orientation: 'portrait',
  icon: './assets/images/icon.png',
  scheme,
  // Dark whatever the OS is set to — see hooks/useColorScheme.ts, which is the JS half of the
  // same decision. This one covers launch, before JS is up: 'automatic' let a light-mode device
  // flash a white window behind the splash.
  userInterfaceStyle: 'dark',
  assetBundlePatterns: ['**/*'],
  // EAS Update. The URL is `eas update:configure`'s own output; it could not write it here
  // because a dynamic config is not machine-editable.
  updates: {
    ...(syncAcceptance ? { enabled: false } : {}),
    url: 'https://u.expo.dev/cd406c63-77b9-4afb-ae66-866595e8482e',
    // EAS embeds the profile's channel. Local Xcode/Gradle builds need the same
    // header explicitly; both release scripts set LUCIDITY_UPDATE_CHANNEL.
    ...(process.env.LUCIDITY_UPDATE_CHANNEL
      ? { requestHeaders: { 'expo-channel-name': process.env.LUCIDITY_UPDATE_CHANNEL } }
      : {}),
    // Download quietly on launch, then apply on the next cold start. Never
    // reload an active chat or discard an unsaved draft to install an update.
    checkAutomatically: 'ON_LOAD',
    fallbackToCacheTimeout: 0,
  },
  // An explicit string, not either of the policies, and the reason is worth keeping.
  //
  // Runtime version is the compatibility boundary: an update only installs onto a build whose
  // runtime version matches. `appVersion` ties that boundary to the marketing version, which
  // can change independently of native code. Keeping it unchanged across native changes could
  // install an update onto a binary that cannot run it.
  //
  // `fingerprint` is the right idea and does not work in this repo. It hashes the native project
  // including source paths, and pnpm stores packages under content-addressed directories
  // (`node_modules/.pnpm/expo-updates@57.0.21_<hash>/`) that do not match the layout EAS installs
  // on its workers, which also inject `expo-eas-client` of their own. Build 1137 failed on exactly
  // that: local computed 17648e10, EAS computed 8721d532. The two can never agree, so every update
  // would be published against a runtime version no build has.
  //
  // So the boundary is named by hand. Bump it whenever NATIVE code changes: a new native module, a
  // native dependency upgrade, an SDK bump, a config plugin that touches the native project. Do
  // not bump it for JS, which is the whole point of shipping over the air. Marketing `version`
  // above is deliberately separate, since a release with no native change should not strand
  // updates for builds that could have taken them.
  // DocumentPicker adds native file selection for chat attachments on Android.
  runtimeVersion: `8-android-chat-artifacts${runtimeDomainSuffix}`,
  ios: {
    // App-owned collection declarations survive clean prebuilds. SDK reason APIs still merge in.
    privacyManifests,
    // Code task taps use the transcript's native openURL modifier.
    runtimeVersion: `${iCloudVaultEnabled ? '15-icloud-code-task-links' : '15-code-task-links'}${runtimeDomainSuffix}`,
    supportsTablet: true,
    bundleIdentifier: bundleId,
    buildNumber: iosBuildNumber,
    // The paid Individual team (Ankit Sejwal). Automatic signing needs it in the pbxproj, and a
    // clean prebuild would otherwise leave DEVELOPMENT_TEAM empty and make xcodebuild ask.
    appleTeamId: 'H4JB3X394X',
    config: {
      // Only HTTPS/TLS, which is exempt. Without this every TestFlight upload sits in "Missing
      // Compliance" until someone answers the export question in App Store Connect by hand.
      usesNonExemptEncryption: false,
    },
    infoPlist: {
      // The home-screen name. `name` stays Lucidity because it also names the Xcode project.
      CFBundleDisplayName: devVariant ? 'Lucidity Dev' : productionDisplayName,
      // iOS shows this at the first local network request, which paired LAN reads make only when switched on.
      NSLocalNetworkUsageDescription: 'Lucidity reads your conversations directly from your Mac when the internet is down.',
      // iPhone stays portrait (the top-level `orientation: 'portrait'`), but iPad gets all four so
      // it's a real large-screen app instead of a portrait-locked phone blow-up. iOS reads the
      // `~ipad` variant on iPad and falls back to the base key everywhere else. (M9 #298)
      'UISupportedInterfaceOrientations~ipad': [
        'UIInterfaceOrientationPortrait',
        'UIInterfaceOrientationPortraitUpsideDown',
        'UIInterfaceOrientationLandscapeLeft',
        'UIInterfaceOrientationLandscapeRight',
      ],
    },
    entitlements: {
      'com.apple.security.application-groups': [appGroup],
    },
  },
  android: {
    // Public Firebase client configuration contains both the release and development package IDs.
    googleServicesFile: './google-services.json',
    adaptiveIcon: {
      foregroundImage: './assets/images/adaptive-icon.png',
      monochromeImage: './assets/images/adaptive-icon.png',
      backgroundImage: './assets/images/adaptive-icon-background.png',
      backgroundColor: '#020626',
    },
    package: bundleId,
    versionCode: androidVersionCode,
  },
  web: {
    bundler: 'metro',
    output: 'static',
    favicon: './assets/images/favicon.png',
  },
  plugins: [
    'expo-router',
    ...(!devVariant ? [['./plugins/withAndroidAppName', productionDisplayName] as [string, string]] : []),
    // Store profiles enable iCloud on iOS and retain local storage on Android.
    // This is a build-time rollout switch, not a user provider picker.
    ...(iCloudVaultEnabled ? [iCloudVaultPlugin] : []),
    // Build Expo modules from source instead of the SDK 56 precompiled binaries.
    // The prebuilt ExpoModulesCore.xcframework carries a direct `SwiftUICore`
    // autolink that Xcode 26+ rejects ("not an allowed client of it") at link time.
    [
      'expo-build-properties',
      {
        ...(syncAcceptance ? { android: { usesCleartextTraffic: true } } : {}),
        ios: {
          usePrecompiledModules: false,
          // react-native-executorch (Kokoro on-device TTS, #293) requires iOS 17.0.
          deploymentTarget: '17.0',
        },
      },
    ],
    // Must register before expo-splash-screen so the gradient is added after its logo.
    './plugins/withSplashGradient',
    [
      'expo-splash-screen',
      {
        image: './assets/images/splash.png',
        imageWidth: 144,
        resizeMode: 'contain',
        backgroundColor: '#000000',
        android: {
          // Keep the entire head/star inside the circular mask, including the square chin.
          // The generated transparent canvas includes that safe-area padding.
          image: './assets/images/splash-android.png',
          imageWidth: 288,
          // Android's system launch screen only supports a solid background.
          backgroundColor: aurora.palettes.violet.mid,
        },
      },
    ],
    'expo-status-bar',
    'expo-secure-store',
    'expo-web-browser',
    'expo-sharing',
    'expo-font',
    '@react-native-community/datetimepicker',
    // Adds aps-environment. It was commented out while a free personal team had to sign device
    // builds; the paid team signs push, and #405 needs the entitlement in the App Store build.
    'expo-notifications',
    'expo-quick-actions',
    // Voice mode (M8): mic + on-device speech recognition permission strings. `expo-speech`
    // (TTS) needs no plugin.
    [
      'expo-speech-recognition',
      {
        microphonePermission: 'Lucid uses the microphone so you can talk to it instead of typing.',
        speechRecognitionPermission:
          'Lucid transcribes your speech on-device to understand what you say.',
      },
    ],
    // Android's stock widgets default to AppCompat's teal accent, which is what every bare
    // ActivityIndicator in the app was spinning in. See the plugin.
    './plugins/withAndroidAccent',
    './plugins/withAppIntents',
    ['./plugins/withWatchCapture', { displayName: devVariant ? 'Lucidity' : productionDisplayName }],
    './plugins/withCodingActivity',
    // Attach photos to Lucid (#157): library + camera permission strings for the composer
    // attach button. Downscaling/paste use expo-image-manipulator/expo-clipboard (no plugin).
    [
      'expo-image-picker',
      {
        photosPermission:
          'Lucid uses your photos so you can attach a screenshot or picture to a message.',
        cameraPermission: 'Lucid uses the camera so you can attach a photo you take to a message.',
      },
    ],
    // Pins the FluidAudio pod to a git tag — CocoaPods trunk is eight minor versions stale and
    // has no streaming ASR at all. See the plugin for why this can't live in the podspec.
    './plugins/withFluidAudioPod',
    // Release signing and the arm64-only ABI pin for the Play build. Both have to be a plugin
    // because /android/ is gitignored, so a hand edit is untracked and a prebuild resets it. The
    // ABI pin already got reset that way once; see the plugin.
    './plugins/withAndroidRelease',
  ],
  experiments: {
    typedRoutes: true,
    reactCompiler: true,
  },
  extra: {
    APP_ENV,
    taskSyncEnabled: process.env.EXPO_PUBLIC_TASK_SYNC_ENABLED === '1',
    notesStorage: iCloudVaultEnabled ? 'icloud' : 'local',
    clerkPublishableKey,
    apiUrl,
    hostedApiUrl,
    // Read by lib/keychain.ts, which shares the API key with App Intents through the group.
    appGroup,
    // The branch and commit a release build or OTA update was made from, shown in Settings.
    source: gitSource(__dirname),
    // Written by hand because `eas init` cannot edit a dynamic config. Every EAS command resolves
    // the project through this, so a build or an update with it missing targets nothing.
    eas: { projectId: 'cd406c63-77b9-4afb-ae66-866595e8482e' },
  },
});
