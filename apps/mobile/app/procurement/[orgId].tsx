import * as React from 'react';
import { View, ActivityIndicator } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import {
  Host,
  List,
  Section,
  HStack,
  VStack,
  Spacer,
  Button,
  Image,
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
  padding,
  pickerStyle,
  tag,
} from '@/lib/ui/modifiers';
import { Picker } from '@expo/ui/swift-ui';
import { useCollapsingTitle } from '@/lib/collapsingTitle';
import { useColorScheme } from '@/hooks/useColorScheme';
import { COLORS } from '@/lib/theme';
import { layout } from '@/lib/layout';
import { HeaderGlassButton } from '@/components/native/HeaderGlassButton';
import { UserMenu } from '@/components/user-menu';
import { ListBottomInset } from '@/components/native/ListBottomInset';
import { LoadFailed } from '@/components/native/LoadFailed';
import { Monogram } from '@/components/native/Monogram';
import { useRequests } from '@/hooks/useRequests';
import { useRequestSheetStore } from '@/stores/requestSheetStore';
import { REQUEST_STATUS_LABELS } from '@lucidity/shared';
import type { RequestWithTask } from '@lucidity/shared';

const MUTED = '#8E8E93';
const OVERDUE_RED = '#EF4444';

/**
 * Colour per state, so a queue reads at a glance rather than by reading.
 * Deliberately not the task palette: Stuck is the one that matters here and it has
 * to be louder than "overdue" ever is on Today.
 */
const STATUS_COLOR: Record<string, string> = {
  pending: '#F59E0B',
  in_progress: '#0A84FF',
  blocked: OVERDUE_RED,
  completed: '#22C55E',
  deferred: MUTED,
};

type Scope = 'open' | 'mine' | 'unassigned' | 'done';

function statusLabel(status: string | null | undefined): string {
  return (
    REQUEST_STATUS_LABELS[(status ?? 'pending') as keyof typeof REQUEST_STATUS_LABELS] ?? 'Raised'
  );
}

/**
 * One request. Same data as a task row, dressed as a ticket: the identifier leads
 * rather than sitting in the meta line, and the state wears procurement's words
 * (Raised / Ordered / Stuck / Received) over the shared status enum.
 */
function RequestRow({ request, onPress }: { request: RequestWithTask; onPress: () => void }) {
  const status = request.task.status ?? 'pending';
  const color = STATUS_COLOR[status] ?? MUTED;
  const assignee = request.task.assignee;

  return (
    <Button onPress={onPress} modifiers={[buttonStyle('plain')]}>
      <HStack spacing={12} modifiers={[contentShape(shapes.rectangle())]}>
        <VStack alignment="leading" spacing={3}>
          <HStack spacing={8}>
            {/* The identifier leads. It is the thing people say out loud and write
                on a whiteboard, so it is not buried in a meta line here. */}
            <UIText modifiers={[font({ size: 13, weight: 'semibold' }), foregroundStyle(color)]}>
              {request.identifier ?? '—'}
            </UIText>
            <UIText modifiers={[font({ size: 13 }), foregroundStyle(color)]}>
              {statusLabel(status)}
            </UIText>
            {request.isPrivate ? <Image systemName="lock.fill" size={11} color={MUTED} /> : null}
          </HStack>
          <UIText>{request.task.title}</UIText>
          <HStack spacing={8}>
            {request.quantity != null ? (
              <UIText modifiers={[font({ size: 13 }), foregroundStyle(MUTED)]}>
                {`×${request.quantity}`}
              </UIText>
            ) : null}
            {request.forProjectName ? (
              <UIText modifiers={[font({ size: 13 }), foregroundStyle(MUTED)]}>
                {request.forProjectName}
              </UIText>
            ) : null}
            {request.task.dueDate ? (
              <UIText modifiers={[font({ size: 13 }), foregroundStyle(MUTED)]}>
                {`by ${new Date(request.task.dueDate).toLocaleDateString('en-US', {
                  month: 'short',
                  day: 'numeric',
                })}`}
              </UIText>
            ) : null}
          </HStack>
        </VStack>
        <Spacer />
        {assignee ? (
          <Monogram
            name={assignee.name}
            handle={assignee.handle}
            avatarUrl={assignee.avatarUrl}
            size={26}
          />
        ) : (
          // Unassigned is the state that needs someone to act, so it says so rather
          // than showing an empty space that reads as "handled".
          <UIText modifiers={[font({ size: 13 }), foregroundStyle(OVERDUE_RED)]}>Unassigned</UIText>
        )}
      </HStack>
    </Button>
  );
}

/**
 * The org's procurement queue.
 *
 * Underneath, every row is a task in the org's Procurement project — same
 * identifier, same assignee, same comment thread, same search. On top it reads as
 * a ticketing system, because that is what someone filing a purchase request
 * expects to be looking at.
 */
export default function ProcurementScreen() {
  const { orgId } = useLocalSearchParams<{ orgId: string }>();
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const { scrollModifier, headerTitle } = useCollapsingTitle('Procurement');

  const {
    data: requests = [],
    isLoading,
    isError,
    error,
    refetch,
  } = useRequests(orgId);
  const openNew = useRequestSheetStore((s) => s.openNew);
  const openExisting = useRequestSheetStore((s) => s.openExisting);

  const [scope, setScope] = React.useState<Scope>('open');

  const { shown, unassignedCount } = React.useMemo(() => {
    const unassigned = requests.filter(
      (r) => !r.task.assigneeId && r.task.status !== 'completed',
    );
    const byScope = requests.filter((r) => {
      const done = r.task.status === 'completed';
      if (scope === 'done') return done;
      if (done) return false;
      if (scope === 'unassigned') return !r.task.assigneeId;
      if (scope === 'mine') return !!r.task.assigneeId;
      return true;
    });
    return { shown: byScope, unassignedCount: unassigned.length };
  }, [requests, scope]);

  const handleNew = React.useCallback(() => {
    if (orgId) openNew(orgId);
  }, [orgId, openNew]);

  const headerRight = React.useCallback(
    () => (
      <View style={layout.row}>
        <HeaderGlassButton systemImage="plus" onPress={handleNew} />
        <UserMenu />
      </View>
    ),
    [handleNew],
  );

  if (isLoading) {
    return (
      <>
        <Stack.Screen options={{ title: 'Procurement', headerRight }} />
        <View style={[layout.center, { backgroundColor: COLORS[scheme].background }]}>
          <ActivityIndicator size="large" />
        </View>
      </>
    );
  }

  return (
    <>
      <Stack.Screen options={{ title: 'Procurement', headerRight, headerTitle }} />
      <Host style={{ flex: 1 }} colorScheme={scheme}>
        <List
          modifiers={[
            ...(scrollModifier ? [scrollModifier] : []),
            listStyle('insetGrouped'),
            refreshable(async () => {
              await refetch();
            }),
          ]}>
          <Section modifiers={[padding({ top: 4, bottom: 4 })]}>
            <Picker
              selection={scope}
              onSelectionChange={(v) => setScope(v as Scope)}
              modifiers={[pickerStyle('segmented')]}>
              <UIText modifiers={[tag('open')]}>Open</UIText>
              <UIText modifiers={[tag('unassigned')]}>Unassigned</UIText>
              <UIText modifiers={[tag('done')]}>Received</UIText>
            </Picker>
          </Section>

          {/* Check the failure before the empty case, or a dropped request renders
              as "nothing has been asked for" — which is the exact wrong answer on a
              screen whose whole job is showing what was asked for. */}
          {isError ? (
            <Section>
              <LoadFailed what="the requests" error={error} />
            </Section>
          ) : null}

          {!isError && unassignedCount > 0 && scope !== 'unassigned' ? (
            <Section>
              <Button onPress={() => setScope('unassigned')} modifiers={[buttonStyle('plain')]}>
                <HStack spacing={12} modifiers={[contentShape(shapes.rectangle())]}>
                  <Image systemName="tray.full" size={15} color={OVERDUE_RED} />
                  <UIText>
                    {unassignedCount === 1
                      ? '1 request has nobody on it'
                      : `${unassignedCount} requests have nobody on them`}
                  </UIText>
                  <Spacer />
                  <Image systemName="chevron.right" size={13} color={MUTED} />
                </HStack>
              </Button>
            </Section>
          ) : null}

          {!isError ? (
            <Section>
              {shown.length === 0 ? (
                <UIText
                  modifiers={[
                    foregroundStyle(MUTED),
                    frame({ maxWidth: Infinity, alignment: 'center' }),
                    padding({ vertical: 40 }),
                  ]}>
                  {scope === 'done'
                    ? 'Nothing received yet.'
                    : requests.length === 0
                      ? 'Nothing has been asked for yet. Tap + to raise the first one.'
                      : 'Nothing here.'}
                </UIText>
              ) : (
                shown.map((r) => (
                  <RequestRow
                    key={r.id}
                    request={r}
                    onPress={() => orgId && openExisting(orgId, r)}
                  />
                ))
              )}
            </Section>
          ) : null}

          <ListBottomInset />
        </List>
      </Host>
    </>
  );
}
