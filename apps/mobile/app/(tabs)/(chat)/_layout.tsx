import { Stack } from 'expo-router';
import { LARGE_TITLE_SCREEN_OPTIONS } from '@/lib/headerConfig';

export const unstable_settings = { initialRouteName: 'chat' };

export default function ChatLayout() {
  return <Stack screenOptions={LARGE_TITLE_SCREEN_OPTIONS} />;
}
