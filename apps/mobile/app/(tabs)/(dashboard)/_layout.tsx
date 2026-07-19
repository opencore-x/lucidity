import { Stack } from 'expo-router';
import { LARGE_TITLE_SCREEN_OPTIONS } from '@/lib/headerConfig';

/** Also the stack for Milestones / Notes / Today — they're pushed from the Dashboard now
 *  rather than being tabs of their own (#320). */
export default function DashboardLayout() {
  return <Stack screenOptions={LARGE_TITLE_SCREEN_OPTIONS} />;
}
