import { ExpoConfig, ConfigContext } from 'expo/config';
import * as dotenv from 'dotenv';
import * as path from 'path';

const APP_ENV = process.env.APP_ENV || 'development';

const envFile = APP_ENV === 'production' ? '.env.production' : '.env';
dotenv.config({ path: path.resolve(__dirname, '../..', envFile), override: true });

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: 'Lucidity',
  slug: 'lucidity',
  version: '0.1.0',
  orientation: 'portrait',
  icon: './assets/images/icon.png',
  scheme: 'lucidity',
  // Dark whatever the OS is set to — see hooks/useColorScheme.ts, which is the JS half of the
  // same decision. This one covers launch, before JS is up: 'automatic' let a light-mode device
  // flash a white window behind the (black) splash.
  userInterfaceStyle: 'dark',
  assetBundlePatterns: ['**/*'],
  ios: {
    supportsTablet: true,
    bundleIdentifier: 'com.lucidity.app',
    infoPlist: {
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
      'com.apple.security.application-groups': ['group.com.lucidity.app'],
    },
  },
  android: {
    adaptiveIcon: {
      foregroundImage: './assets/images/adaptive-icon.png',
      backgroundColor: '#000000',
    },
    package: 'com.lucidity.app',
  },
  web: {
    bundler: 'metro',
    output: 'static',
    favicon: './assets/images/favicon.png',
  },
  plugins: [
    'expo-router',
    // Build Expo modules from source instead of the SDK 56 precompiled binaries.
    // The prebuilt ExpoModulesCore.xcframework carries a direct `SwiftUICore`
    // autolink that Xcode 26+ rejects ("not an allowed client of it") at link time.
    [
      'expo-build-properties',
      {
        ios: {
          usePrecompiledModules: false,
          // react-native-executorch (Kokoro on-device TTS, #293) requires iOS 17.0.
          deploymentTarget: '17.0',
        },
      },
    ],
    [
      'expo-splash-screen',
      {
        image: './assets/images/splash.png',
        resizeMode: 'contain',
        backgroundColor: '#000000',
      },
    ],
    'expo-status-bar',
    'expo-secure-store',
    'expo-web-browser',
    'expo-sharing',
    'expo-font',
    '@react-native-community/datetimepicker',
    // 'expo-notifications',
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
    // './plugins/withAppIntents',  // TODO: Fix Swift file path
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
    // MUST be last: strips aps-environment + app-groups (autolinked by
    // expo-notifications) so a free/personal Apple team can sign device builds.
    // Local task reminders still work; remove once on a paid Apple team.
    './plugins/withFreeTeamSigning',
    // Pins the FluidAudio pod to a git tag — CocoaPods trunk is eight minor versions stale and
    // has no streaming ASR at all. See the plugin for why this can't live in the podspec.
    './plugins/withFluidAudioPod',
  ],
  experiments: {
    typedRoutes: true,
    reactCompiler: true,
  },
  extra: {
    APP_ENV,
    clerkPublishableKey: process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY,
    apiUrl: process.env.EXPO_PUBLIC_API_URL,
  },
});
