import { Stack } from 'expo-router';
import { LARGE_TITLE_SCREEN_OPTIONS } from '@/lib/headerConfig';

/** Also the stack for Milestones / Notes / Today — they're pushed from the Dashboard now
 *  rather than being tabs of their own (#320).
 *
 *  Every screen in this stack runs full-height and lets its content bleed behind the translucent
 *  bar: the index is an RN ScrollView (bottom padding), the other three are SwiftUI lists that
 *  reserve the bar's height with a `ListBottomInset` row. So there's no frame-shortening to pay
 *  here — see `(tabs)/_layout.tsx`. */
/** The Dashboard's own index is where launch lands; see `unstable_settings` in `(tabs)/_layout.tsx`. */
export const unstable_settings = { initialRouteName: 'index' };

export default function DashboardLayout() {
  return <Stack screenOptions={LARGE_TITLE_SCREEN_OPTIONS} />;
}
