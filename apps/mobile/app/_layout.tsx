import { useNativeCodingActivities } from '@/hooks/useNativeCodingActivities';
import { LucidProvider } from '@/hooks/useLucidAsk';
import { NAV_THEME } from '@/lib/theme';
import { ApiProvider } from '@/providers/ApiProvider';
import { AccountDeletionBoundary } from '@/components/account-deletion-boundary';
import { ClerkProvider, useAuth } from '@clerk/clerk-expo';
import { tokenCache } from '@clerk/clerk-expo/token-cache';
import { resourceCache } from '@clerk/clerk-expo/resource-cache';
import { taskSyncEnabled } from '@/lib/local-sync/task-config';
import Constants from 'expo-constants';
import { ThemeProvider } from 'expo-router/react-navigation';
import { PortalHost } from '@rn-primitives/portal';
import { Toast } from '@/components/Toast';
import { ActPill } from '@/components/act/ActPill';
import { UpdateToast } from '@/components/UpdateToast';
import { DevBadge } from '@/components/DevBadge';
import { BottomSheetModalProvider } from '@gorhom/bottom-sheet';
import { Stack } from 'expo-router';
import * as Font from 'expo-font';
import { CODE_SELECTION_ITALIC_ASSETS, FONT_ASSETS } from '@/lib/fonts';
import { LARGE_TITLE_SCREEN_OPTIONS } from '@/lib/headerConfig';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useColorScheme } from '@/hooks/useColorScheme';
import * as React from 'react';
import { Platform } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useReminderLifecycle } from '@/hooks/useReminderLifecycle';
import { useQuickActions } from '@/hooks/useQuickActions';
import { useNativeQuickCapture } from '@/hooks/useNativeQuickCapture';
import { GlobalTaskSheet } from '@/components/TaskSheet/GlobalTaskSheet';
import { GlobalProjectSheet } from '@/components/ProjectSheet/GlobalProjectSheet';
import { GlobalRequestSheet } from '@/components/RequestSheet/GlobalRequestSheet';
import { GlobalModelSheet } from '@/components/native/GlobalModelSheet';
import { TranscriptSheet } from '@/components/native/voice/TranscriptSheet';
import { UsageSheet } from '@/components/usage/UsageSheet';
import { HandlePromptSheet } from '@/components/handle-prompt/HandlePromptSheet';
import { KokoroProvider } from '@/lib/voice/tts/KokoroProvider';
import { CardStudioProvider } from '@/hooks/useCardStudio';

export { AppErrorBoundary as ErrorBoundary } from '@/components/AppErrorBoundary';

// Match the API URL's build-time environment. Android debug builds can retain an
// older app.config asset while Metro serves a bundle for a different environment.
const clerkPublishableKey =
  process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY ||
  Constants.expoConfig?.extra?.clerkPublishableKey;

export default function RootLayout() {
  const { colorScheme } = useColorScheme();
  const [fontsLoaded, setFontsLoaded] = React.useState(false);

  React.useEffect(() => {
    // The catch is load-bearing, not defensive dressing. This promise gates the whole
    // tree: without it a rejection leaves `fontsLoaded` false forever, so RootLayout
    // returns null, `Routes` never mounts, `SplashScreen.hideAsync()` is never reached,
    // and the app sits on the splash screen looking like a black screen with no error
    // anywhere. Losing the custom font is a cosmetic problem, so render regardless and
    // let the system font stand in.
    let done = false;
    const settle = () => {
      if (done) return;
      done = true;
      setFontsLoaded(true);
    };
    // Also time-boxed, because a rejection is not the only way this blocks. In dev the
    // assets come over the network from Metro, and a request that hangs never settles
    // the promise at all, so neither catch nor finally ever runs.
    const timer = setTimeout(() => {
      console.warn('[boot] font load timed out after 5s, rendering with the system font');
      settle();
    }, 5000);
    const assets = Platform.OS === 'ios' && !Platform.isPad
      ? { ...FONT_ASSETS, ...CODE_SELECTION_ITALIC_ASSETS }
      : FONT_ASSETS;
    Font.loadAsync(assets)
      .catch((err) => {
        console.warn('[boot] font load failed, falling back to the system font', err);
      })
      .finally(() => {
        clearTimeout(timer);
        settle();
      });
    return () => clearTimeout(timer);
  }, []);

  if (!fontsLoaded) {
    return null;
  }

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <ClerkProvider publishableKey={clerkPublishableKey} tokenCache={tokenCache}
        __experimental_resourceCache={taskSyncEnabled ? resourceCache : undefined}>
        <AccountDeletionBoundary>
          <ApiProvider>
            <ThemeProvider value={NAV_THEME[colorScheme === 'dark' ? 'dark' : 'light']}>
              <BottomSheetModalProvider>
                <StatusBar style={colorScheme === 'dark' ? 'light' : 'dark'} />
                <Routes />
                <PortalHost />
                <Toast />
                <UpdateToast />
                <DevBadge />
                {/* Mounts the on-device Kokoro TTS engine only while it's the selected reply
                      voice (#293); renders null otherwise. Safe here — lazy + guarded. */}
                <KokoroProvider />
              </BottomSheetModalProvider>
            </ThemeProvider>
          </ApiProvider>
        </AccountDeletionBoundary>
      </ClerkProvider>
    </GestureHandlerRootView>
  );
}

SplashScreen.preventAutoHideAsync();

function Routes() {
  const { isSignedIn, isLoaded, userId } = useAuth();
  useReminderLifecycle();
  // Set up quick actions for signed-in users
  useQuickActions();
  useNativeQuickCapture();
  useNativeCodingActivities();

  React.useEffect(() => {
    if (__DEV__) {
      // Boot is a chain of gates that each render null, so when the app sits on the splash
      // this line is the only way to tell "Clerk is still resolving" from "something above
      // it never settled". Cost one wasted emulator session to learn.
      console.log('[boot] clerk isLoaded =', isLoaded, 'isSignedIn =', isSignedIn);
    }
    if (isLoaded) {
      SplashScreen.hideAsync();
    }
  }, [isLoaded, isSignedIn]);

  if (!isLoaded) {
    return null;
  }

  const screens = (
    <>
      {/* Back is a bare chevron everywhere, including on routes nobody declares below. */}
      <Stack screenOptions={{ headerBackButtonDisplayMode: 'minimal' }}>
        {/* Screens only shown when the user is NOT signed in */}
        <Stack.Protected guard={!isSignedIn}>
          {/* One route for the whole signed-out flow. Sign-up, verify-email, forgot- and
              reset-password were four more screens; they are steps of the landing's bottom
              sheet now, so nothing pushes and the artwork never leaves. */}
          <Stack.Screen name="(auth)/sign-in" options={SIGN_IN_SCREEN_OPTIONS} />
        </Stack.Protected>

        {/* Screens only shown when the user IS signed in */}
        <Stack.Protected guard={isSignedIn}>
          {/* Auth falls back to the first available screen. Land in the app; the tabs'
              hydration/onboarding gate takes new installs through welcome when needed. */}
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          {/* The one-time welcome. Registered here and REDIRECTED to below —
              `Stack.Protected` decides whether a route exists, not which one you land
              on, so gating alone left it reachable and never shown. */}
          <Stack.Screen name="live-activities" options={{ title: 'Live Activities' }} />
          <Stack.Screen name="messaging-safety" options={{ title: 'Messaging safety', headerBackButtonDisplayMode: 'minimal' }} />
          <Stack.Screen name="ai-features" options={{ title: 'AI features', headerBackButtonDisplayMode: 'minimal' }} />
          <Stack.Screen name="account/delete" options={{ title: 'Delete account', headerBackButtonDisplayMode: 'minimal' }} />
          <Stack.Screen name="devices" options={{ ...LARGE_TITLE_SCREEN_OPTIONS, title: 'Devices' }} />
          <Stack.Screen name="provider-accounts" options={{ title: 'AI accounts' }} />
          <Stack.Screen name="connect-computer" options={{ title: 'Connect a computer' }} />
          <Stack.Screen name="welcome" options={{ headerShown: false }} />
          <Stack.Screen name="lucid/[id]" options={{ title: 'Private reply', headerBackButtonDisplayMode: 'minimal' }} />
          <Stack.Screen name="repository-routing/[id]" options={{ title: 'Repository', headerBackButtonDisplayMode: 'minimal' }} />
          <Stack.Screen name="code-recovery/[id]" options={LARGE_TITLE_SCREEN_OPTIONS} />
          <Stack.Screen name="project/[id]" options={{ headerShown: false, animation: 'none' }} />
          <Stack.Screen name="project/[id]/settings" options={LARGE_TITLE_SCREEN_OPTIONS} />
          <Stack.Screen name="milestone/[id]" options={LARGE_TITLE_SCREEN_OPTIONS} />
          <Stack.Screen name="profile/[handle]" options={LARGE_TITLE_SCREEN_OPTIONS} />
          <Stack.Screen
            name="settings"
            options={{ ...LARGE_TITLE_SCREEN_OPTIONS, title: 'Settings' }}
          />
          <Stack.Screen
            name="lucid-daemon"
            options={{ ...LARGE_TITLE_SCREEN_OPTIONS, title: 'Computer settings' }}
          />
          <Stack.Screen
            name="tab-bar"
            options={{ ...LARGE_TITLE_SCREEN_OPTIONS, title: 'Tab Bar' }}
          />
          <Stack.Screen name="voice" options={{ ...LARGE_TITLE_SCREEN_OPTIONS, title: 'Voice' }} />
          <Stack.Screen name="task-sync" options={{ ...LARGE_TITLE_SCREEN_OPTIONS, title: 'Saved tasks' }} />
          <Stack.Screen name="trash" options={{ ...LARGE_TITLE_SCREEN_OPTIONS, title: 'Trash' }} />
          <Stack.Screen
            name="apple-watch"
            options={{ ...LARGE_TITLE_SCREEN_OPTIONS, title: 'Apple Watch' }}
          />
          <Stack.Screen
            name="journal/index"
            options={{ ...LARGE_TITLE_SCREEN_OPTIONS, title: 'Journal' }}
          />
          <Stack.Screen name="journal/[date]" options={LARGE_TITLE_SCREEN_OPTIONS} />
          <Stack.Screen name="journal/fix/[segmentId]" options={{ title: 'Fix the words' }} />
          <Stack.Screen
            name="review"
            options={{ ...LARGE_TITLE_SCREEN_OPTIONS, title: 'Review' }}
          />
          <Stack.Screen
            name="api-key"
            options={{ ...LARGE_TITLE_SCREEN_OPTIONS, title: 'API Key' }}
          />

          {/* A route that isn't declared here still WORKS — it just never gets the shared header
              options, and the two symptoms don't look related. Without `headerLargeTitle` the
              screen's own `title` renders as a small inline label, which reads as the heading
              having gone missing; without `headerBackButtonDisplayMode: 'minimal'` the back button
              falls back to labelling itself with the previous route, so it said "‹ (tabs)" from a
              tab and "‹ Standups" from the standups list. Every one of these sets its own title
              inline already, which is exactly why the omission was easy to miss — and why
              `profile/edit/*` had to say `headerLargeTitle: false` to switch off something it was
              never getting.

              Titles stay on the screens rather than moving here: several are dynamic (a note's,
              a standup thread's) and splitting the static ones off would leave no single place
              that answers "what is this screen called". */}
          <Stack.Screen name="note/[id]" options={LARGE_TITLE_SCREEN_OPTIONS} />
          <Stack.Screen name="notifications" options={LARGE_TITLE_SCREEN_OPTIONS} />
          <Stack.Screen name="org/[handle]" options={LARGE_TITLE_SCREEN_OPTIONS} />
          <Stack.Screen name="organizations/index" options={LARGE_TITLE_SCREEN_OPTIONS} />
          <Stack.Screen name="organizations/[id]" options={LARGE_TITLE_SCREEN_OPTIONS} />
          <Stack.Screen
            name="team-organizations"
            options={{
              presentation: 'formSheet',
              sheetAllowedDetents: [0.75, 1],
              sheetGrabberVisible: true,
              headerLargeTitle: false,
              headerTransparent: false,
              headerShadowVisible: false,
            }}
          />
          <Stack.Screen name="procurement/[orgId]" options={LARGE_TITLE_SCREEN_OPTIONS} />
          <Stack.Screen name="standups/[orgId]" options={LARGE_TITLE_SCREEN_OPTIONS} />
          <Stack.Screen name="standup/[id]" options={LARGE_TITLE_SCREEN_OPTIONS} />
          <Stack.Screen name="profile/edit/index" options={LARGE_TITLE_SCREEN_OPTIONS} />
          <Stack.Screen name="profile/edit/handle" options={LARGE_TITLE_SCREEN_OPTIONS} />
          <Stack.Screen name="card-studio" options={LARGE_TITLE_SCREEN_OPTIONS} />
          <Stack.Screen name="automation-create" options={LARGE_TITLE_SCREEN_OPTIONS} />
          <Stack.Screen name="automation/[id]" options={LARGE_TITLE_SCREEN_OPTIONS} />
          <Stack.Screen name="automations" options={LARGE_TITLE_SCREEN_OPTIONS} />
          <Stack.Screen name="automation-run/[id]" options={LARGE_TITLE_SCREEN_OPTIONS} />
          <Stack.Screen name="habits" options={LARGE_TITLE_SCREEN_OPTIONS} />
          <Stack.Screen name="goal" options={LARGE_TITLE_SCREEN_OPTIONS} />
          <Stack.Screen name="goals" options={LARGE_TITLE_SCREEN_OPTIONS} />
          <Stack.Screen name="focus" options={LARGE_TITLE_SCREEN_OPTIONS} />
          <Stack.Screen name="weekly-review" options={LARGE_TITLE_SCREEN_OPTIONS} />
          <Stack.Screen
            name="card-info"
            options={{
              title: 'About this card',
              presentation: 'formSheet',
              sheetAllowedDetents: [0.75, 1],
              sheetGrabberVisible: true,
              headerLargeTitle: false,
              headerTransparent: false,
            }}
          />
          {/* A citation is a quick look from an answer, so it opens over it and swipes away. */}
          <Stack.Screen
            name="recall/source"
            options={{
              title: 'Source',
              presentation: 'formSheet',
              sheetAllowedDetents: [0.75, 1],
              sheetGrabberVisible: true,
              headerLargeTitle: false,
              headerTransparent: false,
              headerShadowVisible: false,
            }}
          />
          <Stack.Screen name="github-connect" options={{ title: 'Connecting GitHub' }} />
        </Stack.Protected>

        {/* Screens outside the guards are accessible to everyone (e.g. not found).
            The invitation and join-link screens HAVE to be among them: their whole reason
            to exist is that the person opening one may not have an account yet, and putting
            them behind the signed-in guard would make the link say "sign in to find out
            what you were invited to". */}
        <Stack.Screen name="coding-activity" options={{ title: 'Coding session' }} />
        <Stack.Screen name="invite/[token]" options={{ title: 'Invitation' }} />
        <Stack.Screen name="join/[token]" options={{ title: 'Join' }} />
        <Stack.Screen name="task/[id]" options={{ title: 'Shared task', headerBackButtonDisplayMode: 'minimal' }} />
      </Stack>

      {/* Single global native sheets (replace per-screen mounts) */}
      {isSignedIn && <GlobalTaskSheet />}
      {isSignedIn && <GlobalProjectSheet />}
      {isSignedIn && <GlobalRequestSheet />}
      {isSignedIn && <GlobalModelSheet />}
      {isSignedIn && <TranscriptSheet />}
      {isSignedIn && <HandlePromptSheet />}
      {isSignedIn && <UsageSheet />}
      {/* Above every screen, pushed ones included, so it stays up while an instruction
          navigates. It covers nothing but itself. */}
      {isSignedIn && <ActPill />}
    </>
  );
  return isSignedIn ? (
    <LucidProvider key={userId}>
      <CardStudioProvider>{screens}</CardStudioProvider>
    </LucidProvider>
  ) : (
    screens
  );
}

const SIGN_IN_SCREEN_OPTIONS = {
  headerShown: false,
  title: 'Sign in',
};
