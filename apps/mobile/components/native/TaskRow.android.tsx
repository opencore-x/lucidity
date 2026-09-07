import * as React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { MenuView, type MenuAction, type MenuComponentRef } from '@expo/ui/community/menu';
import { Monogram } from '@/components/native/Monogram';
import { useMyUserId } from '@/hooks/useMe';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useOrganizations } from '@/hooks/useOrganizations';
import { useProjects } from '@/hooks/useProjects';
import { SfIcon } from '@/lib/icons/sfToLucide';
import { ANDROID_ACCENT } from '@/lib/androidTheme';
import { COLORS } from '@/lib/theme';
import { formatRelativeTime } from '@/utils/helpers';
import { taskIdentifier } from '@lucidity/shared';
import type { Task } from '@lucidity/shared';

// Second-line metadata is deliberately small + quiet.
const META_ICON = 11;
const META_FONT = 12;

// Every chip is the same height whatever it holds, so the metadata line's height is a
// constant and a row never resizes as chips come and go. See the note on the meta row.
const CHIP_HEIGHT = 22;

/**
 * Color-coded status, copied from the iOS file rather than shared.
 *
 * Deliberate duplication with a rule attached: these are the same three colors the task
 * sheet's StatusPill uses, and if they change they change in both files. `pending` (the
 * default) and `completed` (the done time) are conveyed elsewhere, so they're omitted.
 */
const STATUS_META: Record<string, { label: string; color: string }> = {
  in_progress: { label: 'In Progress', color: '#3B82F6' },
  blocked: { label: 'Blocked', color: '#EF4444' },
  deferred: { label: 'Deferred', color: '#F59E0B' },
};

type DueInfo = { label: string; color: string } | null;

// Mirrors TaskItem's due-date buckets, minus the fade animation (static here). Copied from
// the iOS TaskRow: same buckets, same colors, and they have to stay in step.
function getDueInfo(dueDate: string | Date | null | undefined): DueInfo {
  if (!dueDate) return null;
  const due = new Date(dueDate);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const dueDay = new Date(due.getFullYear(), due.getMonth(), due.getDate());
  const diffDays = Math.round((dueDay.getTime() - today.getTime()) / 86400000);
  if (diffDays < 0) return { label: 'Overdue', color: '#EF4444' };
  if (diffDays === 0) return { label: 'Today', color: '#F59E0B' };
  if (diffDays === 1) return { label: 'Tomorrow', color: '#F97316' };
  if (diffDays <= 6)
    return { label: due.toLocaleDateString('en-US', { weekday: 'short' }), color: '#6B7280' };
  return {
    label: due.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
    color: '#6B7280',
  };
}

function getReminderColor(reminderAt: string | Date | null | undefined): string | null {
  if (!reminderAt) return null;
  const diffMs = new Date(reminderAt).getTime() - Date.now();
  if (diffMs < 0) return '#EF4444'; // passed
  if (diffMs < 3600000) return '#F59E0B'; // within the hour
  return '#6B7280';
}

/**
 * A metadata chip: the Material answer to the iOS glass capsule.
 *
 * There is no glass on Android and no way to fake it, so a chip is an opaque tonal surface one
 * step up from what it sits on. These rows sit on the tonal card a grouped `Section` draws, so
 * the step has to be off THAT rather than off the page: Material's `surfaceContainerHigh`
 * (dark) and `surfaceContainerHighest` (light) for a neutral seed, the same ladder
 * `shims/swift-ui/tokens.ts` paints the card itself from.
 */
const CHIP_SURFACE = { dark: '#2B2930', light: '#E6E0E9' } as const;

function Chip({ background, children }: { background: string; children: React.ReactNode }) {
  return <View style={[styles.chip, { backgroundColor: background }]}>{children}</View>;
}

/**
 * Where a task lives, for the lists that mix projects together.
 *
 * Today, Week and Search are flat, and before this they showed a task's number,
 * status and due date but never which project it came from, so "Ship the landing
 * page" gave you no way to tell opensociety from Chores. On a project screen the
 * whole list is one project and this would just be noise, hence the opt-in.
 *
 * The organisation is a monogram rather than its name: on a phone the name would
 * eat the row, and the point is only to distinguish "this is work" from "this is
 * mine" at a glance. Nothing renders for a personal project, so anyone not in an
 * org sees exactly the chip they'd have seen anyway.
 */
function ProjectChip({
  task,
  background,
  muted,
}: {
  task: Task;
  background: string;
  muted: string;
}) {
  const { data: projects = [] } = useProjects();
  const { data: orgs = [] } = useOrganizations();

  const project = projects.find((p) => p.id === task.projectId);
  if (!project) return null;
  const org = project.organizationId
    ? orgs.find((o) => o.id === project.organizationId)
    : undefined;

  return (
    <Chip background={background}>
      {org ? (
        <Monogram name={org.name} handle={org.handle} avatarUrl={org.avatarUrl} size={12} />
      ) : null}
      {/* A plain filled View, not `circle.fill`. That symbol maps to lucide's `Circle`,
          which is an outline: at 7px it draws a ring with almost no ink in it, and the
          whole job of this dot is to be a solid blob of the project's color. */}
      <View style={[styles.projectDot, { backgroundColor: project.color ?? muted }]} />
      <Text numberOfLines={1} style={[styles.metaText, { color: muted }]}>
        {project.name}
      </Text>
    </Chip>
  );
}

/**
 * Android twin of `TaskRow`, and the highest-traffic twin in the app: this is every task on
 * every list (project / Inbox / Today / Search / milestone).
 *
 * Same shape as iOS. The title (full width, so it rarely truncates) sits above a quieter
 * second line of metadata: project, task number, status, assignee, recurring, subtask
 * progress, reminder, and the due-date pill (or, for completed tasks, the completed-at
 * time). There's no leading checkbox; a tap opens the task sheet and completion lives in
 * the long-press menu. Swipe actions are attached by `SwipeableTaskRow`.
 *
 * WHY THE MENU IS AN INVISIBLE 1x1 ANCHOR RATHER THAN A WRAPPER. `@expo/ui/community/menu`
 * is genuinely cross-platform (SwiftUI `Menu` on iOS, Compose `DropdownMenu` on Android),
 * but on Android it renders its trigger as `Host` → `DropdownMenu.Trigger` → `RNHostView`,
 * i.e. it re-hosts the trigger's React Native subtree inside Jetpack Compose. Putting the
 * row itself in there is the obvious reading of "wrap the trigger" and it is the wrong one
 * twice over:
 *
 *  - `RNHostView matchContents` sizes the Compose node from the RN content, so a row that
 *    fills its parent with `width: '100%'` is measuring against a width that is itself
 *    being measured from the row. A collapsed or invisible row on every list screen is a
 *    far worse failure than a missing menu.
 *  - `SwipeableTaskRow` translates this row horizontally. A transformed host breaks the
 *    `measure()`-based hit-testing the RN content inside it depends on (see `RNHostView`'s
 *    own note on its `style` prop), so the row would slide and its touches would not.
 *
 * So the row stays plain React Native and the menu is anchored to a 1x1 view in the row's
 * bottom-left corner, opened imperatively from the row's own `onLongPress`. The popup is a
 * separate Compose window and positions itself from the anchor's bounds, which is all it
 * needs from us.
 *
 * That anchor is also mounted LAZILY, because a Compose `Host` per row is a real cost in a
 * list of a hundred tasks, and the overwhelming majority of rows are never long-pressed. The first
 * long press mounts it and an effect opens it as soon as it exists; every later long press
 * finds it already there and calls `show()` directly.
 *
 * No icon on the menu row. Compose's `Icon` renders null for a bare SF Symbol string (the
 * same trap that makes `lib/icons/sfToLucide.ts` necessary), so the title carries it.
 */
export function TaskRow({
  task,
  progress,
  onToggle,
  onOpen,
  showProject = false,
}: {
  task: Task;
  progress: { completed: number; total: number } | null;
  // Omitted in read-only (view-access) lists: no long-press "done" action.
  onToggle?: () => void;
  onOpen: () => void;
  /** Show which project (and org) this came from. For flat, mixed lists only. */
  showProject?: boolean;
}) {
  const completed = task.status === 'completed';
  const myUserId = useMyUserId();
  const { colorScheme } = useColorScheme();
  const { data: rowProjects = [] } = useProjects();
  const rowProject = task.projectId ? rowProjects.find((p) => p.id === task.projectId) : undefined;
  const due = completed ? null : getDueInfo(task.dueDate);
  const reminderColor = completed ? null : getReminderColor(task.reminderAt);

  const theme = COLORS[colorScheme];
  const muted = theme.mutedForeground;
  const chipBg = CHIP_SURFACE[colorScheme];

  const menuRef = React.useRef<MenuComponentRef>(null);
  const [menuMounted, setMenuMounted] = React.useState(false);

  const handleLongPress = React.useCallback(() => {
    if (menuMounted) menuRef.current?.show();
    else setMenuMounted(true);
  }, [menuMounted]);

  // Opens the menu on the render that first mounts it, and never again: the dep only ever
  // goes false -> true. A later long press takes the `show()` branch above instead.
  React.useEffect(() => {
    if (menuMounted) menuRef.current?.show();
  }, [menuMounted]);

  const actions = React.useMemo<MenuAction[]>(
    () => [{ id: 'toggle', title: completed ? 'Mark as not done' : 'Mark as done' }],
    [completed]
  );

  const handleAction = React.useCallback(
    ({ nativeEvent }: { nativeEvent: { event: string } }) => {
      if (nativeEvent.event === 'toggle') onToggle?.();
    },
    [onToggle]
  );

  // Build the quiet second line of chips. Order: project, #number (always before status),
  // status, assignee, then recurring / progress / reminder / due for active tasks, or the
  // completed-at time for done ones. Same order as iOS.
  const meta: React.ReactNode[] = [];
  if (showProject && task.projectId) {
    meta.push(<ProjectChip key="project" task={task} background={chipBg} muted={muted} />);
  }
  if (task.taskNumber != null) {
    // PROC-142 when the project has a key, bare #142 when it doesn't. The
    // identifier is the thing people quote out loud and write on paper, so it
    // wants to be the same string everywhere it appears.
    const identifier = taskIdentifier(rowProject?.key, task.taskNumber) ?? `#${task.taskNumber}`;
    meta.push(
      <Chip key="num" background={chipBg}>
        <Text style={[styles.metaText, { color: muted }]}>{identifier}</Text>
      </Chip>
    );
  } else if (task.projectId != null) {
    // The server assigns the per-project #number on insert (and reassigns it on a
    // project move), so a project task with no number yet is mid-flight: the
    // optimistic row before the create/update refetch lands. Show a spinner in the
    // #number pill's place so the ~1s gap reads as "assigning a number" rather than a
    // pill popping in late. Inbox tasks (projectId null) never get a number, so they
    // correctly show nothing here.
    meta.push(
      <Chip key="num" background={chipBg}>
        <ActivityIndicator size="small" color={muted} style={styles.spinner} />
      </Chip>
    );
  }
  const statusMeta = completed ? undefined : STATUS_META[task.status];
  if (statusMeta) {
    meta.push(
      <Chip key="status" background={chipBg}>
        <View style={[styles.statusDot, { backgroundColor: statusMeta.color }]} />
        <Text style={[styles.metaText, { color: statusMeta.color }]}>{statusMeta.label}</Text>
      </Chip>
    );
  }

  // Who's doing it, but only when that's someone else. Your own tasks don't need
  // your own face on them, and this way a row looks exactly as it always has for
  // anyone not sharing anything, which is almost everyone.
  if (task.assignee && task.assignee.id !== myUserId) {
    meta.push(
      <Chip key="assignee" background={chipBg}>
        <Monogram
          name={task.assignee.name}
          handle={task.assignee.handle}
          avatarUrl={task.assignee.avatarUrl}
          size={14}
        />
        <Text style={[styles.metaText, { color: muted }]}>
          {task.assignee.name.split(' ')[0] ?? task.assignee.name}
        </Text>
      </Chip>
    );
  }
  if (completed) {
    if (task.completedAt) {
      meta.push(
        <Chip key="done" background={chipBg}>
          <Text style={[styles.metaText, { color: muted }]}>
            {formatRelativeTime(task.completedAt)}
          </Text>
        </Chip>
      );
    }
  } else {
    if (task.recurringFrequency) {
      meta.push(
        <Chip key="repeat" background={chipBg}>
          <SfIcon name="repeat" size={META_ICON} color={muted} />
        </Chip>
      );
    }
    if (progress) {
      meta.push(
        <Chip key="progress" background={chipBg}>
          <Text style={[styles.metaText, { color: muted }]}>
            {`${progress.completed}/${progress.total}`}
          </Text>
        </Chip>
      );
    }
    if (reminderColor) {
      meta.push(
        <Chip key="bell" background={chipBg}>
          <SfIcon name="bell.fill" size={META_ICON} color={reminderColor} />
        </Chip>
      );
    }
    if (due) {
      meta.push(
        <Chip key="due" background={chipBg}>
          <SfIcon name="calendar" size={META_ICON} color={due.color} />
          <Text style={[styles.metaText, { color: due.color }]}>{due.label}</Text>
        </Chip>
      );
    }
  }

  const trigger = (
    <Pressable
      onPress={onOpen}
      onLongPress={onToggle ? handleLongPress : undefined}
      accessibilityRole="button"
      accessibilityLabel={task.title}
      android_ripple={{ color: `${ANDROID_ACCENT[colorScheme]}1F`, foreground: true }}>
      <Text
        numberOfLines={2}
        style={[styles.title, { color: completed ? muted : theme.foreground }]}>
        {task.title}
      </Text>
      {/* The metadata line is ALWAYS laid out at chip height, even with nothing in it, so a
          row never changes height as chips come and go. Swiping a metadata-less task to
          "Today" adds the due pill without the 1-line to 2-line jump that made the swipe
          feel jerky. iOS does this with a transparent placeholder chip; a `minHeight` is
          the same idea with nothing to render.

          It does not wrap. Chips keep their intrinsic width (RN's `flexShrink` is 0 by
          default) and the line clips at the right edge, which is what the iOS HStack does
          and, more to the point, keeps the height constant. */}
      <View style={styles.meta}>{meta}</View>
    </Pressable>
  );

  // Read-only lists pass no onToggle, so no completion affordance and no menu to anchor.
  // The row still opens the sheet.
  if (!onToggle) return trigger;

  return (
    <View>
      {/* Before the trigger, so the row paints over it and the anchor never takes a touch. */}
      {menuMounted ? (
        <MenuView
          ref={menuRef}
          actions={actions}
          onPressAction={handleAction}
          style={styles.menuAnchor}>
          {/* A real 1x1 child: `RNHostView matchContents` measures the Compose trigger from
              its RN content, and an empty one would leave the popup anchored to nothing. */}
          <View style={styles.menuAnchorDot} />
        </MenuView>
      ) : null}
      {trigger}
    </View>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: 16, lineHeight: 21 },
  meta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: CHIP_HEIGHT,
    marginTop: 5,
    overflow: 'hidden',
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: CHIP_HEIGHT,
    paddingHorizontal: 8,
    borderRadius: CHIP_HEIGHT / 2,
  },
  metaText: { fontSize: META_FONT, lineHeight: 16 },
  projectDot: { width: 7, height: 7, borderRadius: 3.5 },
  statusDot: { width: 6, height: 6, borderRadius: 3 },
  // `ActivityIndicator size="small"` is 20pt of layout whatever it draws, so it is scaled
  // down to sit inside a 22pt chip without pushing the chip's height around.
  spinner: { transform: [{ scale: 0.6 }], width: 14, height: CHIP_HEIGHT },
  menuAnchor: { position: 'absolute', left: 0, bottom: 0, width: 1, height: 1 },
  menuAnchorDot: { width: 1, height: 1 },
});
