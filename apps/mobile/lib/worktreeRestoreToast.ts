import { router } from 'expo-router';
import { useToastStore } from '@/stores/toastStore';

export function showWorktreeRestoredToast(workerId: string) {
  useToastStore.getState().showToast(
    'Worktree restored',
    () => router.dismissTo({ pathname: '/(tabs)/(code)', params: { worker: workerId } }),
    { actionLabel: 'Open chat' }
  );
}
