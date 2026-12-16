import { useRouter } from 'expo-router';
import { usePendingDeviceSignIns } from '@/hooks/useAccountDevices';
import { useUnreadCount } from '@/hooks/useNotifications';
import { HeaderGlassButton } from './HeaderGlassButton';

export function ActivityHeaderButton() {
  const router = useRouter();
  const hasSignIns = (usePendingDeviceSignIns().data?.length ?? 0) > 0;
  const hasUnread = (useUnreadCount().data ?? 0) > 0;
  const label = hasSignIns ? 'Activity, new device sign-ins' : hasUnread ? 'Activity, unread notifications' : 'Activity';

  return <HeaderGlassButton
    systemImage={hasSignIns || hasUnread ? 'bell.badge' : 'bell'}
    accessibilityLabel={label}
    onPress={() => router.push('/notifications')}
  />;
}
