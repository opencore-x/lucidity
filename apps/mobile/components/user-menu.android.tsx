import { disableReminderDelivery } from '@/lib/notifications';
import * as React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useAuth, useUser } from '@clerk/clerk-expo';
import { MenuView, type MenuAction } from '@expo/ui/community/menu';
import { RNMonogram } from '@/components/native/RNMonogram';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useUnreadCount } from '@/hooks/useNotifications';
import { useMe } from '@/hooks/useMe';
import { useTaskSync } from '@/lib/local-sync/TaskSyncProvider';
import { taskSyncLabel } from '@/lib/local-sync/task-status';

const AVATAR_SIZE = 36;

/**
 * Android twin of the account menu. Same destinations, same order, same
 * destructive sign-out at the bottom.
 *
 * Uses `@expo/ui/community/menu`, which really is cross-platform: SwiftUI `Menu` on iOS
 * and a Compose `DropdownMenu` on Android, from one `actions` array. That is worth
 * knowing, because the SwiftUI `Menu` the iOS file uses has no Android counterpart at all
 * and the audit had this component down as needing a hand-rolled popover.
 *
 * No icons on the actions. The Compose `Icon` renders null for a bare SF Symbol string,
 * the same trap that makes `lib/icons/sfToLucide.ts` necessary, and half a menu row's
 * icons showing is worse than none. Titles carry it.
 *
 * The avatar is `RNMonogram` rather than the SwiftUI glass disc, and the unread dot is a
 * plain absolutely-positioned View. It can hang outside the avatar's bounds here, which
 * the iOS one cannot: a `Host` sizes to its contents and clips anything past them, which
 * is why the iOS dot is inset.
 */
export function UserMenu({ showActivity = true }: { showActivity?: boolean }) {
  const { user } = useUser();
  const { signOut } = useAuth();
  const router = useRouter();
  const { colorScheme, setColorScheme } = useColorScheme();

  const dark = colorScheme === 'dark';
  const email = user?.emailAddresses[0]?.emailAddress ?? '';
  const displayName = user?.fullName || email || 'Account';
  const myHandle = useMe().data?.handle ?? null;
  const unread = useUnreadCount().data ?? 0;
  const taskSync = useTaskSync();
  const syncLabel = taskSync ? taskSyncLabel(taskSync) : null;
  const syncNeedsAttention = (taskSync?.recoveryCount ?? 0) > 0;

  const actions = React.useMemo<MenuAction[]>(() => {
    const items: MenuAction[] = [];
    if (myHandle) items.push({ id: 'profile', title: `@${myHandle}` });
    if (showActivity) {
      items.push({ id: 'activity', title: unread > 0 ? `Activity (${unread})` : 'Activity' });
    }
    if (syncLabel) items.push({ id: 'sync', title: syncLabel });
    items.push({ id: 'theme', title: dark ? 'Light Mode' : 'Dark Mode' });
    items.push({ id: 'settings', title: 'Settings' });
    items.push({ id: 'signout', title: 'Sign Out', attributes: { destructive: true } });
    return items;
  }, [myHandle, showActivity, unread, syncLabel, dark]);

  const onPressAction = React.useCallback(
    ({ nativeEvent }: { nativeEvent: { event: string } }) => {
      switch (nativeEvent.event) {
        case 'profile':
          if (myHandle) router.push(`/profile/${myHandle}`);
          return;
        case 'activity':
          router.push('/notifications');
          return;
        case 'sync':
          router.push('/task-sync');
          return;
        case 'theme':
          setColorScheme(dark ? 'light' : 'dark');
          return;
        case 'settings':
          router.push('/settings');
          return;
        case 'signout':
          void disableReminderDelivery().finally(() => signOut());
          return;
      }
    },
    [myHandle, router, setColorScheme, dark, signOut]
  );

  return (
    <MenuView actions={actions} onPressAction={onPressAction}>
      <Pressable accessibilityRole="button" accessibilityLabel="Account menu" style={styles.trigger}>
        <RNMonogram
          name={displayName}
          handle={myHandle}
          avatarUrl={user?.imageUrl}
          size={AVATAR_SIZE}
        />
        {(showActivity && unread > 0) || syncNeedsAttention ? <View style={styles.dot} /> : null}
      </Pressable>
    </MenuView>
  );
}

const styles = StyleSheet.create({
  trigger: { width: AVATAR_SIZE, height: AVATAR_SIZE },
  // A dot, not a number, same reasoning as iOS: out here the only question is whether
  // there is anything at all, and two digits on a 36pt avatar is unreadable.
  dot: {
    position: 'absolute',
    top: -1,
    right: -1,
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#FF3B30',
  },
});
