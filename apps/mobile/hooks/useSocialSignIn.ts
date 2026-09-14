import { useSSO } from '@clerk/clerk-expo';
import { useEffect, useSyncExternalStore } from 'react';
import { Platform } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import { createSocialSignInController, type SocialStrategy } from '@/lib/auth/socialSignIn';
import { ssoRedirectUrl } from '@/lib/auth/redirect';
import { useAuthSheetStore } from '@/stores/authSheetStore';

WebBrowser.maybeCompleteAuthSession();

const controller = createSocialSignInController(
  Platform.OS === 'ios' ? () => WebBrowser.dismissAuthSession() : undefined
);

export function isSocialSignInPending() {
  return controller.getSnapshot().activeProvider !== null;
}

export function useSocialSignInState() {
  return useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
}

export function useSocialSignIn() {
  const { startSSOFlow } = useSSO();
  const open = useAuthSheetStore((state) => state.open);
  const state = useSocialSignInState();

  useEffect(() => {
    if (Platform.OS !== 'android') return;
    void WebBrowser.warmUpAsync().catch(() => {});
    return () => {
      void WebBrowser.coolDownAsync().catch(() => {});
    };
  }, []);

  return {
    ...state,
    signIn: (strategy: SocialStrategy) =>
      controller.start(strategy, startSSOFlow, ssoRedirectUrl(), () => open('second-factor')),
  };
}
