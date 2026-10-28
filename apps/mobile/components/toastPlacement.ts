import { usePathname } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useChromeInsets } from '@/components/tabbar/chrome';

// Routes pushed at the root stack (no native tab bar). On these a toast sits snug above the home
// indicator; everywhere else it clears the floating glass tab bar. Anchored on the slash, or
// the Projects TAB (`/projects`) reads as a pushed project and the toast lands on the bar.
const PUSHED_ROUTE = /^\/(?:(?:project|milestone|note)\/|settings(?:\/|$))/;
const TAB_BAR_TOAST_GAP = 16;

/**
 * Where a root-level toast sits. Toasts mount at the root layout, *outside* the inflated
 * safe-area provider in `(tabs)/_layout.tsx`, so they see the real inset and have to add the
 * bar's height themselves, hence `useChromeInsets` rather than a hand-copied number. A pushed
 * detail screen covers the tab shell entirely, rail and all, so on one of those the toast owes
 * the chrome nothing on either axis.
 */
export function useToastPlacement() {
  const insets = useSafeAreaInsets();
  const chrome = useChromeInsets();
  const overChrome = !PUSHED_ROUTE.test(usePathname());
  const barGap = overChrome && chrome.bottom > 0 ? TAB_BAR_TOAST_GAP : 0;
  return {
    bottom: insets.bottom + (overChrome ? chrome.bottom : 8) + barGap,
    leading: overChrome ? chrome.left : 0,
  };
}
