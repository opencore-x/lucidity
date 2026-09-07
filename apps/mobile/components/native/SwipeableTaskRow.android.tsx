import * as React from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import ReanimatedSwipeable, {
  type SwipeableMethods,
} from 'react-native-gesture-handler/ReanimatedSwipeable';
import type { SharedValue } from 'react-native-reanimated';
import { TaskRow } from '@/components/native/TaskRow';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useToggleTask, useUpdateTask } from '@/hooks/useTasks';
import { useUndoableDeleteTask } from '@/hooks/useUndoableDeleteTask';
import type { SubtaskProgress } from '@/hooks/useSubtaskProgress';
import { SfIcon } from '@/lib/icons/sfToLucide';
import { useSheetStore } from '@/stores/sheetStore';
import type { Task } from '@lucidity/shared';

const TODAY_AMBER = '#F59E0B';
// Indigo "Remove from Today", matching the old Today-screen leading-action color.
const REMOVE_INDIGO = '#6366F1';
// iOS gets this one from `role="destructive"`, which is the system red. Named here so all
// three action colors come from the same place and the two platforms agree on what red,
// amber and indigo mean. Not a Material error color on purpose: `error` is a dark maroon in
// light mode and a pale pink in dark, and a swipe-to-delete panel wants one saturated red
// that reads the same either way.
const DELETE_RED = '#FF3B30';

const ACTION_WIDTH = 84;

/**
 * The tonal card a grouped `Section` paints (Material `surfaceContainer` for a neutral seed,
 * from the same ladder as `shims/swift-ui/tokens.ts`).
 *
 * The row has to be OPAQUE, which is the one thing a swipeable row cannot do without: the
 * actions are laid out underneath it and the row slides over them, so a transparent row shows
 * Delete and Today through the title at rest. Every call site renders inside a `Section`, so
 * this is the surface behind it. If a list is ever twinned into a hand-written Android screen,
 * this is the constant that has to follow it.
 */
const ROW_SURFACE = { dark: '#211F26', light: '#F7F2FA' } as const;

// Copied from the iOS file rather than shared, deliberate duplication with a rule attached:
// this is the same "is it due today" question the Today screen asks, and if it changes it
// changes in both.
function isDueToday(dueDate: Task['dueDate']): boolean {
  if (!dueDate) return false;
  const d = new Date(dueDate);
  const now = new Date();
  return (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  );
}

function SwipeAction({
  label,
  icon,
  color,
  onPress,
}: {
  label: string;
  icon: string;
  color: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      android_ripple={{ color: '#FFFFFF33' }}
      style={[styles.action, { backgroundColor: color }]}>
      <SfIcon name={icon} size={20} color="#FFFFFF" />
      <Text style={styles.actionLabel}>{label}</Text>
    </Pressable>
  );
}

/**
 * Android twin of `SwipeableTaskRow`, and the twin that restores a whole interaction rather
 * than a look: the fallback shim renders `SwipeActions` by dropping its actions on the floor
 * (see the note on `shims/swift-ui/index.tsx`), so until this file existed there was no way to
 * delete a task or push one to today on Android at all.
 *
 * Same actions as iOS, same edge. On iOS both live on the TRAILING edge, so both are revealed
 * by dragging the row LEFT. There is no leading-edge action and no swipe-right. RNGH's
 * `rightActions` container is `row-reverse`, which lays the first child out at the right edge
 * exactly the way SwiftUI stacks a trailing group inward, so the declaration order here is the
 * iOS file's order and lands the same way round: Delete outermost, Today inside it.
 *
 *  - Delete (destructive and undoable: it drives the same `useUndoableDeleteTask`, so the
 *    Material snackbar in `components/Toast.android.tsx` is the way back).
 *  - Today (toggle), active tasks only. Sets the due date to today, or, when the task is
 *    already due today, clears it ("Remove"). Completed rows show Delete alone.
 *
 * What does NOT survive the crossing is `allowsFullSwipe`: RNGH has no full-swipe commit, and
 * `overshootRight={false}` deliberately stops the drag dead at the actions' width instead. On
 * iOS full swipe was only ever enabled for completed rows (where Delete is the lone action),
 * so this costs a shortcut on the rarest kind of row and never costs an accidental delete.
 */
export function SwipeableTaskRow({
  task,
  progress = null,
  readOnly = false,
  showProject = false,
}: {
  task: Task;
  /** This task's direct-child progress, from useSubtaskProgressMap on the screen's list. */
  progress?: SubtaskProgress | null;
  readOnly?: boolean;
  /** Forwarded to TaskRow, see there for why it's opt-in. */
  showProject?: boolean;
}) {
  const toggleTask = useToggleTask();
  const updateTask = useUpdateTask();
  const { deleteTask } = useUndoableDeleteTask();
  const openSheet = useSheetStore((s) => s.openSheet);
  const { colorScheme } = useColorScheme();

  const completed = task.status === 'completed';
  const dueToday = isDueToday(task.dueDate);

  const handleToggleToday = React.useCallback(() => {
    let dueDate: Date | null = null;
    if (!dueToday) {
      dueDate = new Date();
      dueDate.setHours(0, 0, 0, 0);
    }
    updateTask.mutate({ id: task.id, data: { dueDate } });
  }, [dueToday, task.id, updateTask]);

  const renderRightActions = React.useCallback(
    (
      _progress: SharedValue<number>,
      _translation: SharedValue<number>,
      methods: SwipeableMethods
    ) => (
      <>
        <SwipeAction
          label="Delete"
          icon="trash"
          color={DELETE_RED}
          onPress={() => {
            // Close first: the delete is undoable, so the row is only tombstoned out of the
            // cache and an open swipe left behind would animate shut under the snackbar.
            methods.close();
            deleteTask(task.id);
          }}
        />
        {!completed ? (
          <SwipeAction
            label={dueToday ? 'Remove' : 'Today'}
            // `calendar.badge.minus` has no lucide pair, so both states share the plain
            // calendar and the label plus the color carry which way it goes.
            icon="calendar"
            color={dueToday ? REMOVE_INDIGO : TODAY_AMBER}
            onPress={() => {
              methods.close();
              handleToggleToday();
            }}
          />
        ) : null}
      </>
    ),
    [completed, dueToday, deleteTask, task.id, handleToggleToday]
  );

  const row = (
    <TaskRow
      task={task}
      progress={progress}
      showProject={showProject}
      onToggle={readOnly ? undefined : () => toggleTask.mutate(task.id)}
      onOpen={() => openSheet(task)}
    />
  );

  // Read-only (view access): no swipe actions and no toggle. The row still opens the
  // sheet (which is itself read-only) so a viewer can read the task and its subtasks.
  if (readOnly) return row;

  return (
    <ReanimatedSwipeable
      overshootRight={false}
      renderRightActions={renderRightActions}
      containerStyle={styles.container}
      childrenContainerStyle={[styles.children, { backgroundColor: ROW_SURFACE[colorScheme] }]}>
      {row}
    </ReanimatedSwipeable>
  );
}

const styles = StyleSheet.create({
  // Rounds the revealed panel's ends. Invisible when closed: the row is painted the same
  // color as the card it sits on, so the corners have nothing to cut into.
  container: { borderRadius: 10 },
  children: { justifyContent: 'center' },
  action: { width: ACTION_WIDTH, alignItems: 'center', justifyContent: 'center', gap: 4 },
  actionLabel: { color: '#FFFFFF', fontSize: 12, fontWeight: '600' },
});
