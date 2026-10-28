import { useSegments } from 'expo-router';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useComputerStore } from '@/stores/computerStore';
import { getSharedRoomClient } from '@/lib/roomClient';
import { StatusBanner } from './StatusBanner';

/** Code already has this banner for connection and worktree progress. */
export function ComputerUpdateBanner({ topInset }: { topInset: number }) {
  const segments = useSegments();
  const { colorScheme } = useColorScheme();
  const machine = useComputerStore((state) => state.presence?.machine ?? null);
  if (segments.some((segment) => segment === '(code)')) return null;
  return <StatusBanner state="healthy" machine={machine} topInset={topInset} colorScheme={colorScheme}
    onReconnect={() => getSharedRoomClient()?.reconnect()} />;
}
