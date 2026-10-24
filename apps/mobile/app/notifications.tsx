import * as React from 'react';
import { View, ActivityIndicator } from 'react-native';
import { Stack, useRouter } from 'expo-router';
import {
  Host,
  List,
  Section,
  HStack,
  VStack,
  Spacer,
  Button,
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
  shapes,
} from '@/lib/ui/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';
import { COLORS } from '@/lib/theme';
import { layout } from '@/lib/layout';
import { ListBottomInset } from '@/components/native/ListBottomInset';
import { LoadFailed } from '@/components/native/LoadFailed';
import { Monogram } from '@/components/native/Monogram';
import { useNotifications, useMarkRead } from '@/hooks/useNotifications';
import { useSheetStore } from '@/stores/sheetStore';
import { tasksApi } from '@/api/tasks';
import type { Notification, NotificationKind } from '@lucidity/shared';

const MUTED = '#8E8E93';
const UNREAD_BLUE = '#0A84FF';

const KIND_ICON = {
  assigned: 'person.crop.circle.badge.checkmark',
  commented: 'bubble.left',
  stale: 'clock.badge.exclamationmark',
  digest: 'sparkles',
  mentioned: 'at',
} as const satisfies Record<NotificationKind, string>;

function ago(date: Date): string {
  const mins = Math.round((Date.now() - date.getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.round(hours / 24)}d`;
}

function NotificationRow({
  item,
  onPress,
}: {
  item: Notification;
  onPress: () => void;
}) {
  const unread = !item.readAt;
  return (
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
  );
}

/**
 * Everything that happened to you, in one list.
 *
 * One feed rather than one per feature, because four places to check is four
 * places to stop checking. A row is written by whatever caused it, so it still
 * reads correctly after the thing it describes has moved on.
 *
 * Reading is a side effect of arriving: opening the screen marks everything read.
 * A separate "mark all read" button would be a second thing to do after the thing
 * you came here to do.
 */
export default function NotificationsScreen() {
  const router = useRouter();
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';

  const { data: items = [], isLoading, isError, error, refetch } = useNotifications();
  const markRead = useMarkRead();
  const openTask = useSheetStore((s) => s.openSheet);

  // Mark read once, on arrival. `mutate` is stable and the guard keeps a refetch
  // from firing it again.
  const marked = React.useRef(false);
  React.useEffect(() => {
    if (marked.current || isLoading || items.every((i) => i.readAt)) return;
    marked.current = true;
    markRead.mutate(undefined);
  }, [isLoading, items, markRead]);

  const handleOpen = React.useCallback(
    async (item: Notification) => {
      if (item.targetType === 'task') {
        // Fetched on tap rather than looked up in a list. This screen wants one task by
        // id, and holding the whole table to answer that was the single most expensive
        // thing it did.
        try {
          openTask(await tasksApi.get(item.targetId));
        } catch {
          // The target can be gone: a notification outlives what it describes on
          // purpose, so a dead one opens nothing rather than an empty sheet.
        }
        return;
      }
      if (item.targetType === 'organization') router.push(`/organizations/${item.targetId}`);
      if (item.targetType === 'proposal') router.push('/review');
    },
    [openTask, router],
  );

  if (isLoading) {
    return (
      <>
        <Stack.Screen options={{ title: 'Activity' }} />
        <View style={[layout.center, { backgroundColor: COLORS[scheme].background }]}>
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
  if (!isError && items.length === 0) {
    return (
      <>
        <Stack.Screen options={{ title: 'Activity' }} />
        <Host style={{ flex: 1 }} colorScheme={scheme}>
          <ContentUnavailableView
            title="Nothing yet"
            systemImage="bell"
            description="Anything assigned to you, or written on something you own, shows up here."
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
              await refetch();
            }),
          ]}>
          {/* Before the empty case: a dropped request rendering as "nothing has
              happened" is the app telling you you're up to date when it doesn't
              know. */}
          {isError ? (
            <Section>
              <LoadFailed what="your activity" error={error} />
            </Section>
          ) : (
            <Section>
              {items.map((item) => (
                <NotificationRow key={item.id} item={item} onPress={() => handleOpen(item)} />
              ))}
            </Section>
          )}
          <ListBottomInset />
        </List>
      </Host>
    </>
  );
}
