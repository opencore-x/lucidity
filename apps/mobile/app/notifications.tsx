import { openContentReport } from '@/lib/reportContent';
import * as React from 'react';
import { View, ActivityIndicator, Alert, Platform } from 'react-native';
import { Stack, useRouter } from 'expo-router';
import {
  Host,
  List,
  Section,
  HStack,
  VStack,
  Spacer,
  Button,
  Menu,
  Image,
  ContentUnavailableView,
  Text as UIText,
} from '@expo/ui/swift-ui';
import {
  listStyle,
  refreshable,
  frame,
  font,
  foregroundStyle,
  buttonStyle,
  contentShape,
  accessibilityLabel,
  shapes,
} from '@/lib/ui/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';
import { COLORS } from '@/lib/theme';
import { layout } from '@/lib/layout';
import { ListBottomInset } from '@/components/native/ListBottomInset';
import { LoadFailed } from '@/components/native/LoadFailed';
import { Monogram } from '@/components/native/Monogram';
import {
  useNotifications,
  useMarkRead,
  useMarkUnread,
} from '@/hooks/useNotifications';
import { useSheetStore } from '@/stores/sheetStore';
import { usePendingDeviceSignIns } from '@/hooks/useAccountDevices';
import { tasksApi } from '@/api/tasks';
import type { AccountDevice, Notification, NotificationKind } from '@lucidity/shared';

const MUTED = '#8E8E93';
const UNREAD_BLUE = '#0A84FF';

const KIND_ICON = {
  assigned: 'person.crop.circle.badge.checkmark',
  commented: 'bubble.left',
  stale: 'clock.badge.exclamationmark',
  digest: 'sparkles',
  mentioned: 'at',
  webhook: 'bell.badge',
} as const satisfies Record<NotificationKind, string>;

function ago(date: Date): string {
  const mins = Math.round((Date.now() - date.getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.round(hours / 24)}d`;
}

function DeviceSignInRow({ devices, onReview }: { devices: AccountDevice[]; onReview: () => void }) {
  const title = devices.length === 1 ? 'New device sign-in' : `${devices.length} new device sign-ins`;
  const names = devices.map(device => device.name).join(', ');
  return (
    <Button onPress={onReview} modifiers={[buttonStyle('plain'), accessibilityLabel(`${title}. ${names}. Review devices`)]}>
      <HStack spacing={12} modifiers={[frame({ minHeight: 44 }), contentShape(shapes.rectangle())]}>
        <Image systemName="person.crop.circle.badge.exclamationmark" size={22} color={MUTED} />
        <VStack alignment="leading" spacing={3}>
          <UIText>{title}</UIText>
          <UIText modifiers={[font({ size: 13 }), foregroundStyle('secondary')]}>{names}</UIText>
        </VStack>
        <Spacer />
        <Image systemName="chevron.right" size={13} color={MUTED} />
      </HStack>
    </Button>
  );
}

function NotificationRow({
  item,
  onPress,
  onToggleRead,
}: {
  item: Notification;
  onPress: () => void;
  onToggleRead: () => void;
}) {
  const unread = !item.readAt;
  return (
    <HStack>
      <Button onPress={onPress} modifiers={[buttonStyle('plain')]}>
        <HStack spacing={12} modifiers={[contentShape(shapes.rectangle())]}>
          {/* An unread dot rather than a bold row: the feed is mostly read, and
            bolding the few that aren't makes the rest look disabled. */}
          <Image
            systemName={unread ? 'circle.fill' : 'circle'}
            size={8}
            color={unread ? UNREAD_BLUE : 'transparent'}
          />
          {item.actor ? (
            <Monogram
              name={item.actor.name}
              handle={item.actor.handle}
              avatarUrl={item.actor.avatarUrl}
              size={28}
            />
          ) : (
            <Image
              systemName={KIND_ICON[item.kind]}
              size={17}
              color={MUTED}
              modifiers={[frame({ width: 28, alignment: 'center' })]}
            />
          )}
          <VStack alignment="leading" spacing={2}>
            <UIText>{item.summary}</UIText>
            <UIText modifiers={[font({ size: 13 }), foregroundStyle(MUTED)]}>
              {ago(new Date(item.createdAt))}
            </UIText>
          </VStack>
          <Spacer />
        </HStack>
      </Button>
      <Menu
        modifiers={[accessibilityLabel('Notification options')]}
        label={
          <Image
            systemName="ellipsis"
            size={18}
            color={MUTED}
            modifiers={[
              frame({ width: 44, height: 44 }),
              contentShape(shapes.rectangle()),
            ]}
          />
        }
      >
        <Button label="Report activity" onPress={() => openContentReport('notification', item.id)} />
        <Button
          label={unread ? 'Mark read' : 'Mark unread'}
          onPress={onToggleRead}
        />
      </Menu>
    </HStack>
  );
}

/**
 * Everything that happened to you, in one list.
 *
 * One feed rather than one per feature, because four places to check is four
 * places to stop checking. A row is written by whatever caused it, so it still
 * reads correctly after the thing it describes has moved on.
 *
 * Rows stay unread until their target is opened or explicitly marked read.
 */
export default function NotificationsScreen() {
  const router = useRouter();
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';

  const {
    data: items = [],
    isLoading,
    isError,
    error,
    refetch,
  } = useNotifications();
  const markRead = useMarkRead();
  const markUnread = useMarkUnread();
  const openTask = useSheetStore((s) => s.openSheet);
  const deviceSignIns = usePendingDeviceSignIns();
  const showDeviceSignIns = Platform.OS === 'ios';
  const pendingSignIns = deviceSignIns.data ?? [];
  const hasDeviceSection = showDeviceSignIns && (pendingSignIns.length > 0 || deviceSignIns.isError);

  const handleOpen = React.useCallback(
    async (item: Notification) => {
      if (item.targetType === 'task') {
        // Fetched on tap rather than looked up in a list. This screen wants one task by
        // id, and holding the whole table to answer that was the single most expensive
        // thing it did.
        try {
          openTask(
            await tasksApi.get(item.targetId),
            undefined,
            item.commentId ?? undefined,
          );
          if (!item.commentId) markRead.mutate([item.id]);
        } catch {
          Alert.alert(
            'Could not open task',
            'The task may be unavailable, or you may be offline. Please try again.',
          );
        }
        return;
      }
      if (item.targetType === 'organization') {
        router.push(`/organizations/${item.targetId}`);
        markRead.mutate([item.id]);
      }
      if (item.targetType === 'proposal') {
        router.push('/review');
        markRead.mutate([item.id]);
      }
      if (item.targetType === 'automation') {
        markRead.mutate([item.id]);
        router.push({ pathname: '/automation-webhook/[id]', params: { id: item.targetId } });
      }
    },
    [openTask, router, markRead],
  );

  if (isLoading && !hasDeviceSection) {
    return (
      <>
        <Stack.Screen options={{ title: 'Activity' }} />
        <View
          style={[
            layout.center,
            { backgroundColor: COLORS[scheme].background },
          ]}
        >
          <ActivityIndicator size="large" />
        </View>
      </>
    );
  }

  // Outside the List, not a row inside it. An insetGrouped Section draws a grey
  // card whatever you put in it, so a one-line "nothing here" ended up as a big
  // empty slab with grey text floating in it. ContentUnavailableView is what iOS
  // uses for this everywhere else — symbol, title, sentence, centred on the bare
  // background. The cost is no pull-to-refresh while empty; the feed refetches on
  // arrival, and this is the least useful refresh in the app.
  if (!isError && items.length === 0 && !hasDeviceSection) {
    return (
      <>
        <Stack.Screen options={{ title: 'Activity' }} />
        <Host style={{ flex: 1 }} colorScheme={scheme}>
          <ContentUnavailableView
            title="Nothing yet"
            systemImage="bell"
            description="Assignments, mentions, and comments on your tasks show up here."
          />
        </Host>
      </>
    );
  }

  return (
    <>
      <Stack.Screen options={{ title: 'Activity' }} />
      <Host style={{ flex: 1 }} colorScheme={scheme}>
        <List
          modifiers={[
            listStyle('insetGrouped'),
            refreshable(async () => {
              await Promise.all([
                refetch(),
                showDeviceSignIns ? deviceSignIns.refetch({ cancelRefetch: false }) : undefined,
              ]);
            }),
          ]}
        >
          {hasDeviceSection && (
            <Section>
              {pendingSignIns.length > 0 && (
                <DeviceSignInRow devices={pendingSignIns} onReview={() => router.push('/devices')} />
              )}
              {deviceSignIns.isError && (
                <LoadFailed what="device sign-ins" error={deviceSignIns.error} />
              )}
            </Section>
          )}
          {/* Before the empty case: a dropped request rendering as "nothing has
              happened" is the app telling you you're up to date when it doesn't
              know. */}
          {isLoading ? (
            <Section><UIText>Loading activity…</UIText></Section>
          ) : isError ? (
            <Section>
              <LoadFailed what="your activity" error={error} />
            </Section>
          ) : items.length > 0 ? (
            <Section>
              {items.map((item) => (
                <NotificationRow
                  key={item.id}
                  item={item}
                  onPress={() => handleOpen(item)}
                  onToggleRead={() =>
                    item.readAt
                      ? markUnread.mutate(item.id)
                      : markRead.mutate([item.id])
                  }
                />
              ))}
            </Section>
          ) : null}
          <ListBottomInset />
        </List>
      </Host>
    </>
  );
}
