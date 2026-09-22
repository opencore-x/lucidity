import * as React from 'react';
import { Image as RNImage, View } from 'react-native';
import {
  Button as ComposeButton,
  Checkbox,
  Column,
  DatePickerDialog,
  DropdownMenu,
  DropdownMenuItem,
  LazyColumn,
  OutlinedTextField,
  RNHostView,
  Row,
  Slider,
  Switch,
  Text,
  TextButton as ComposeTextButton,
  TimePickerDialog,
  useMaterialColors as useNativeMaterialColors,
  useNativeState,
} from '@expo/ui/jetpack-compose';
import {
  background,
  clip,
  fillMaxSize,
  fillMaxWidth,
  onSizeChanged,
  padding,
  paddingAll,
  Shapes,
  testID,
  weight,
} from '@expo/ui/jetpack-compose/modifiers';
import {
  TASK_STATUS_VALUES,
  taskIdentifier,
  type Comment,
  type Milestone,
  type Project,
  type Task,
  type UpdateTask,
} from '@lucidity/shared';
import { useColorScheme } from '@/hooks/useColorScheme';
import { SURFACES } from '@/lib/androidTheme';
import type { Assignee } from '@/hooks/useAssignees';
import { MarkdownView } from '@/components/native/MarkdownView.android';
import {
  dateForPicker,
  localDateFromPicker,
  taskParentCandidates,
  taskProjectMove,
} from '@/lib/taskSheet';
import { formatRelativeTime, getSubtaskProgress } from '@/utils/helpers';

// Keep Compose controls consistent with the app's neutral Android palette.
function useMaterialColors() {
  const native = useNativeMaterialColors();
  const { colorScheme } = useColorScheme();
  const surface = SURFACES[colorScheme];
  return {
    ...native,
    primary: surface.accent,
    onPrimary: colorScheme === 'dark' ? '#000000' : '#FFFFFF',
    onSurface: surface.foreground,
    onSurfaceVariant: surface.muted,
    surfaceContainerHigh: surface.card,
  };
}
function TextButton(props: React.ComponentProps<typeof ComposeTextButton>) {
  const colors = useMaterialColors();
  return (
    <ComposeTextButton
      {...props}
      colors={{
        contentColor: colors.primary,
        disabledContentColor: colors.onSurfaceVariant,
        ...props.colors,
      }}
    />
  );
}
function Button(props: React.ComponentProps<typeof ComposeButton>) {
  const colors = useMaterialColors();
  return (
    <ComposeButton
      {...props}
      colors={{ containerColor: colors.primary, contentColor: colors.onPrimary, ...props.colors }}
    />
  );
}

type EditorMode = 'title' | 'description' | 'subtask' | 'comment';
type Choice = { value: string; label: string };
const NONE = '';
const STATUS_LABELS: Record<Task['status'], string> = {
  pending: 'Pending',
  in_progress: 'In progress',
  completed: 'Completed',
  blocked: 'Blocked',
  deferred: 'Deferred',
};
const REPEAT_OPTIONS = [
  { value: NONE, label: 'Never' },
  { value: 'daily', label: 'Daily' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'monthly', label: 'Monthly' },
  { value: 'yearly', label: 'Yearly' },
];

export type TaskSheetContentProps = {
  task: Task;
  allTasks: Task[];
  projects: Project[];
  assignees: Assignee[];
  milestones: Milestone[];
  comments: Comment[];
  currentUserId?: string;
  dark: boolean;
  canEdit: boolean;
  checkingAccess: boolean;
  loading: boolean;
  commentsLoading: boolean;
  assigneesLoading: boolean;
  milestonesLoading: boolean;
  busy: boolean;
  refreshing: boolean;
  error: string | null;
  hasParent: boolean;
  undoMessage: string | null;
  onUpdate: (data: UpdateTask) => Promise<boolean>;
  onCreate: (mode: 'subtask' | 'comment', text: string) => Promise<boolean>;
  onToggleSubtask: (id: string) => void;
  onMoveSubtask: (id: string, direction: -1 | 1) => void;
  onDeleteSubtask: (id: string) => void;
  onDeleteComment: (id: string) => void;
  onOpenSubtask: (task: Task) => void;
  onOpenAuthor: (handle: string) => void;
  onDelete: () => void;
  onRefresh: () => void;
  onBack: () => void;
  onClose: () => void;
  onUndo: () => void;
  onEditingChange: (editing: boolean) => void;
};

function Section({ title, children }: { title?: string; children: React.ReactNode }) {
  const colors = useMaterialColors();
  return (
    <Column
      verticalArrangement={{ spacedBy: 8 }}
      modifiers={[
        fillMaxWidth(),
        clip(Shapes.RoundedCorner(16)),
        background(colors.surfaceContainerHigh),
        paddingAll(16),
      ]}
    >
      {title ? (
        <Text style={{ typography: 'titleSmall' }} color={colors.onSurfaceVariant}>
          {title}
        </Text>
      ) : null}
      {children}
    </Column>
  );
}

/** Yoga needs the actual Compose column width before it can measure wrapped Markdown. */
function MarkdownBlock({ content, dark }: { content: string; dark: boolean }) {
  const [width, setWidth] = React.useState(0);
  return (
    <Column modifiers={[fillMaxWidth(), onSizeChanged((size) => setWidth(size.width))]}>
      {width > 0 ? (
        <RNHostView matchContents style={{ position: 'absolute' }}>
          <View collapsable={false} style={{ width }}>
            <MarkdownView content={content} dark={dark} />
          </View>
        </RNHostView>
      ) : null}
    </Column>
  );
}

/** Material menus keep long values bounded and expose the same choices as iOS. */
function ChoiceRow({
  label,
  value,
  options,
  enabled,
  onSelect,
}: {
  label: string;
  value: string;
  options: Choice[];
  enabled: boolean;
  onSelect: (value: string) => void;
}) {
  const [expanded, setExpanded] = React.useState(false);
  const colors = useMaterialColors();
  const selected = options.find((option) => option.value === value)?.label ?? 'Unavailable';
  return (
    <Column modifiers={[fillMaxWidth()]}>
      <Text style={{ typography: 'labelMedium' }} color={colors.onSurfaceVariant}>
        {label}
      </Text>
      {!enabled ? (
        <Text modifiers={[padding(12, 12, 12, 12)]}>{selected}</Text>
      ) : (
        <DropdownMenu expanded={expanded} onDismissRequest={() => setExpanded(false)}>
          <DropdownMenu.Trigger>
            <TextButton
              onClick={() => setExpanded(true)}
              enabled={enabled}
              modifiers={[fillMaxWidth(), testID(`task-${label.toLowerCase()}`)]}
            >
              <Row verticalAlignment="center" modifiers={[fillMaxWidth()]}>
                <Text maxLines={2} overflow="ellipsis" modifiers={[weight(1)]}>
                  {selected}
                </Text>
                {enabled ? <Text>▾</Text> : null}
              </Row>
            </TextButton>
          </DropdownMenu.Trigger>
          <DropdownMenu.Items>
            {options.map((option) => (
              <DropdownMenuItem
                key={option.value}
                onClick={() => {
                  setExpanded(false);
                  if (option.value !== value) onSelect(option.value);
                }}
              >
                <DropdownMenuItem.Text>
                  <Text>{option.label}</Text>
                </DropdownMenuItem.Text>
                {option.value === value ? (
                  <DropdownMenuItem.TrailingIcon>
                    <Text>✓</Text>
                  </DropdownMenuItem.TrailingIcon>
                ) : null}
              </DropdownMenuItem>
            ))}
          </DropdownMenu.Items>
        </DropdownMenu>
      )}
    </Column>
  );
}

function ActionsMenu({
  label,
  actions,
}: {
  label: string;
  actions: { label: string; enabled?: boolean; run: () => void }[];
}) {
  const [expanded, setExpanded] = React.useState(false);
  return (
    <DropdownMenu expanded={expanded} onDismissRequest={() => setExpanded(false)}>
      <DropdownMenu.Trigger>
        <TextButton onClick={() => setExpanded(true)}>
          <Text>{label}</Text>
        </TextButton>
      </DropdownMenu.Trigger>
      <DropdownMenu.Items>
        {actions.map((action) => (
          <DropdownMenuItem
            key={action.label}
            enabled={action.enabled ?? true}
            onClick={() => {
              setExpanded(false);
              action.run();
            }}
          >
            <DropdownMenuItem.Text>
              <Text>{action.label}</Text>
            </DropdownMenuItem.Text>
          </DropdownMenuItem>
        ))}
      </DropdownMenu.Items>
    </DropdownMenu>
  );
}

function Priority({
  value,
  enabled,
  onCommit,
}: {
  value: number;
  enabled: boolean;
  onCommit: (value: number) => void;
}) {
  const colors = useMaterialColors();
  const [live, setLive] = React.useState<number | null>(null);
  const latest = React.useRef<number | null>(null);
  return (
    <Column>
      <Text>{`Priority · ${live ?? value}`}</Text>
      <Slider
        value={live ?? value}
        min={100}
        max={1000}
        steps={8}
        colors={{
          thumbColor: colors.primary,
          activeTrackColor: colors.primary,
          inactiveTrackColor: colors.onSurfaceVariant,
        }}
        enabled={enabled}
        modifiers={[fillMaxWidth(), testID('task-priority')]}
        onValueChange={(next) => {
          latest.current = Math.round(next / 100) * 100;
          setLive(latest.current);
        }}
        onValueChangeFinished={() => {
          const next = latest.current;
          latest.current = null;
          setLive(null);
          if (next !== null && next !== value) onCommit(next);
        }}
      />
    </Column>
  );
}

function TextEditor({
  mode,
  initial,
  busy,
  onSave,
  onCancel,
}: {
  mode: EditorMode;
  initial: string;
  busy: boolean;
  onSave: (text: string) => Promise<boolean>;
  onCancel: () => void;
}) {
  const colors = useMaterialColors();
  const text = useNativeState(initial);
  const [draft, setDraft] = React.useState(initial);
  const field = React.useRef<React.ComponentRef<typeof OutlinedTextField>>(null);
  const labels = {
    title: 'Edit title',
    description: 'Edit description',
    subtask: 'Add subtask',
    comment: 'Add comment',
  };
  const save = async () => {
    if (await onSave(text.value)) {
      await field.current?.blur();
      onCancel();
    }
  };
  return (
    <LazyColumn
      verticalArrangement={{ spacedBy: 16 }}
      contentPadding={{ start: 20, end: 20, top: 20, bottom: 20 }}
      modifiers={[fillMaxWidth(), weight(1)]}
    >
      <Text style={{ typography: 'titleLarge' }}>{labels[mode]}</Text>
      <OutlinedTextField
        ref={field}
        value={text}
        onValueChange={setDraft}
        autoFocus
        enabled={!busy}
        colors={{
          focusedIndicatorColor: colors.primary,
          focusedLabelColor: colors.primary,
          cursorColor: colors.primary,
        }}
        minLines={mode === 'title' || mode === 'subtask' ? 2 : 4}
        maxLines={8}
        maxLength={mode === 'title' || mode === 'subtask' ? 500 : undefined}
        keyboardOptions={{ capitalization: 'sentences', imeAction: 'default' }}
        textStyle={mode === 'description' ? { fontFamily: 'monospace' } : undefined}
        modifiers={[fillMaxWidth(), testID('task-text-editor')]}
      >
        <OutlinedTextField.Label>
          <Text>
            {mode === 'subtask'
              ? 'Title'
              : mode === 'comment'
                ? 'Comment'
                : mode === 'description'
                  ? 'Description'
                  : 'Title'}
          </Text>
        </OutlinedTextField.Label>
      </OutlinedTextField>
      <Row horizontalArrangement="end" modifiers={[fillMaxWidth()]}>
        <TextButton enabled={!busy} onClick={onCancel}>
          <Text>Cancel</Text>
        </TextButton>
        <Button
          enabled={!busy && (mode === 'description' || !!draft.trim())}
          onClick={() => void save()}
        >
          <Text>
            {busy
              ? 'Saving…'
              : mode === 'comment'
                ? 'Post comment'
                : mode === 'subtask'
                  ? 'Add subtask'
                  : 'Save'}
          </Text>
        </Button>
      </Row>
    </LazyColumn>
  );
}

function CommentBody({
  comment,
  dark,
  onOpenAuthor,
}: {
  comment: Comment;
  dark: boolean;
  onOpenAuthor: (handle: string) => void;
}) {
  const colors = useMaterialColors();
  const who = comment.authorHandle
    ? `@${comment.authorHandle}`
    : comment.authorName || 'Unknown author';
  return (
    <Column verticalArrangement={{ spacedBy: 6 }} modifiers={[fillMaxWidth()]}>
      <Row verticalAlignment="center" horizontalArrangement={{ spacedBy: 8 }}>
        {comment.authorAvatarUrl ? (
          <RNHostView matchContents style={{ position: 'absolute' }}>
            <RNImage
              accessibilityIgnoresInvertColors
              source={{ uri: comment.authorAvatarUrl }}
              style={{ width: 28, height: 28, borderRadius: 14 }}
            />
          </RNHostView>
        ) : null}
        <TextButton
          enabled={!!comment.authorHandle}
          onClick={() => comment.authorHandle && onOpenAuthor(comment.authorHandle)}
          modifiers={[weight(1)]}
        >
          <Text maxLines={2} overflow="ellipsis">
            {comment.authorKind === 'agent' ? `${who} · via Lucid` : who}
          </Text>
        </TextButton>
      </Row>
      <Text color={colors.onSurfaceVariant} style={{ typography: 'labelSmall' }}>
        {formatRelativeTime(comment.createdAt)}
      </Text>
      <MarkdownBlock content={comment.content} dark={dark} />
    </Column>
  );
}

/** Native Android presentation; data, permissions and mutations come from the app's existing hooks. */
export function TaskSheetContent(props: TaskSheetContentProps) {
  const { task, allTasks, canEdit, busy, onUpdate, onEditingChange } = props;
  const colors = useMaterialColors();
  const [editor, setEditor] = React.useState<EditorMode | null>(null);
  const [commentsExpanded, setCommentsExpanded] = React.useState(true);
  const [picker, setPicker] = React.useState<'due' | 'reminder-date' | 'reminder-time' | null>(
    null
  );
  const editable = canEdit && !busy;
  const project = props.projects.find((row) => row.id === task.projectId);
  const subtasks = allTasks.filter((row) => row.parentTaskId === task.id);
  const parents = taskParentCandidates(allTasks, task);
  const identifier = taskIdentifier(project?.key, task.taskNumber);

  React.useEffect(() => {
    onEditingChange(!!editor);
    return () => onEditingChange(false);
  }, [editor, onEditingChange]);

  const saveText = (text: string) => {
    if (!canEdit) return Promise.resolve(false);
    if (editor === 'title') return onUpdate({ title: text.trim() });
    if (editor === 'description') return onUpdate({ description: text.trim() ? text : null });
    return props.onCreate(editor === 'comment' ? 'comment' : 'subtask', text.trim());
  };

  return (
    <Column modifiers={[fillMaxSize()]}>
      {editor ? null : (
        <Row verticalAlignment="center" modifiers={[fillMaxWidth(), padding(12, 0, 12, 0)]}>
          {props.hasParent ? (
            <TextButton onClick={props.onBack} enabled={!busy}>
              <Text>Back</Text>
            </TextButton>
          ) : null}
          <TextButton onClick={props.onRefresh} enabled={!busy && !props.refreshing}>
            <Text>{props.refreshing ? 'Refreshing…' : 'Refresh'}</Text>
          </TextButton>
          <Text modifiers={[weight(1)]} />
          <TextButton onClick={props.onClose} enabled={!busy}>
            <Text>Close</Text>
          </TextButton>
        </Row>
      )}
      {props.error ? (
        <Text color={colors.error} modifiers={[padding(20, 8, 20, 8)]}>
          {props.error}
        </Text>
      ) : null}
      {editor ? (
        <TextEditor
          key={editor}
          mode={editor}
          initial={
            editor === 'title'
              ? task.title
              : editor === 'description'
                ? (task.description ?? '')
                : ''
          }
          busy={busy}
          onSave={saveText}
          onCancel={() => setEditor(null)}
        />
      ) : (
        <LazyColumn
          contentPadding={{ start: 16, end: 16, top: 8, bottom: 24 }}
          verticalArrangement={{ spacedBy: 12 }}
          modifiers={[fillMaxWidth(), weight(1)]}
        >
          <Column verticalArrangement={{ spacedBy: 4 }} modifiers={[fillMaxWidth()]}>
            <TextButton
              enabled={editable}
              onClick={() => setEditor('title')}
              modifiers={[fillMaxWidth()]}
            >
              <Text
                color={colors.onSurface}
                style={{ typography: 'headlineSmall' }}
                modifiers={[fillMaxWidth()]}
              >
                {task.title}
              </Text>
            </TextButton>
            {identifier ? <Text color={colors.onSurfaceVariant}>{identifier}</Text> : null}
            {task.previousIdentifiers?.length ? (
              <Text
                color={colors.onSurfaceVariant}
                style={{ typography: 'bodySmall' }}
              >{`Was ${task.previousIdentifiers.join(', ')}`}</Text>
            ) : null}
            {!canEdit ? (
              <Text color={colors.onSurfaceVariant}>
                {props.checkingAccess ? 'Checking access…' : 'Read-only task'}
              </Text>
            ) : null}
          </Column>

          <Section>
            <ChoiceRow
              label="Status"
              value={task.status}
              options={TASK_STATUS_VALUES.map((value) => ({ value, label: STATUS_LABELS[value] }))}
              enabled={editable}
              onSelect={(status) => void onUpdate({ status: status as Task['status'] })}
            />
            {busy ? <Text color={colors.onSurfaceVariant}>Saving…</Text> : null}
          </Section>

          <Section title="Description">
            {task.description ? (
              <MarkdownBlock content={task.description} dark={props.dark} />
            ) : (
              <Text color={colors.onSurfaceVariant}>No description</Text>
            )}
            {canEdit ? (
              <TextButton enabled={!busy} onClick={() => setEditor('description')}>
                <Text>{task.description ? 'Edit description' : 'Add description'}</Text>
              </TextButton>
            ) : null}
          </Section>

          <Section>
            <TextButton
              onClick={() => setCommentsExpanded((value) => !value)}
              modifiers={[fillMaxWidth()]}
            >
              <Text>{`Comments (${props.comments.length}) ${commentsExpanded ? '▴' : '▾'}`}</Text>
            </TextButton>
            {commentsExpanded ? (
              <Column verticalArrangement={{ spacedBy: 16 }} modifiers={[fillMaxWidth()]}>
                {props.commentsLoading ? <Text>Loading comments…</Text> : null}
                {props.comments.map((comment) => (
                  <Column key={comment.id} modifiers={[fillMaxWidth()]}>
                    <CommentBody
                      comment={comment}
                      dark={props.dark}
                      onOpenAuthor={props.onOpenAuthor}
                    />
                    {canEdit && comment.userId === props.currentUserId ? (
                      <TextButton enabled={!busy} onClick={() => props.onDeleteComment(comment.id)}>
                        <Text>Delete comment</Text>
                      </TextButton>
                    ) : null}
                  </Column>
                ))}
                {canEdit ? (
                  <TextButton enabled={!busy} onClick={() => setEditor('comment')}>
                    <Text>Add comment</Text>
                  </TextButton>
                ) : null}
              </Column>
            ) : null}
          </Section>

          <Section
            title={`Subtasks · ${subtasks.filter((row) => row.status === 'completed').length}/${subtasks.length}`}
          >
            {props.loading ? <Text>Loading subtasks…</Text> : null}
            {subtasks.map((child, index) => {
              const progress = getSubtaskProgress(allTasks, child.id);
              return (
                <Column key={child.id} modifiers={[fillMaxWidth()]}>
                  <Row verticalAlignment="center" modifiers={[fillMaxWidth()]}>
                    <Checkbox
                      colors={{
                        checkedColor: colors.primary,
                        checkmarkColor: colors.onPrimary,
                        uncheckedColor: colors.onSurfaceVariant,
                      }}
                      value={child.status === 'completed'}
                      enabled={editable}
                      onCheckedChange={() => props.onToggleSubtask(child.id)}
                    />
                    <TextButton
                      onClick={() => props.onOpenSubtask(child)}
                      enabled={!busy}
                      modifiers={[weight(1)]}
                    >
                      <Text
                        modifiers={[fillMaxWidth()]}
                        style={{
                          textDecoration: child.status === 'completed' ? 'lineThrough' : 'none',
                        }}
                      >
                        {child.title}
                      </Text>
                    </TextButton>
                    {progress ? (
                      <Text
                        color={colors.onSurfaceVariant}
                      >{`${progress.completed}/${progress.total}`}</Text>
                    ) : null}
                  </Row>
                  {canEdit ? (
                    <ActionsMenu
                      label="Subtask actions"
                      actions={[
                        {
                          label: 'Move up',
                          enabled: !busy && index > 0,
                          run: () => props.onMoveSubtask(child.id, -1),
                        },
                        {
                          label: 'Move down',
                          enabled: !busy && index < subtasks.length - 1,
                          run: () => props.onMoveSubtask(child.id, 1),
                        },
                        {
                          label: 'Delete subtask',
                          enabled: !busy,
                          run: () => props.onDeleteSubtask(child.id),
                        },
                      ]}
                    />
                  ) : null}
                </Column>
              );
            })}
            {canEdit ? (
              <TextButton enabled={editable && !props.loading} onClick={() => setEditor('subtask')}>
                <Text>Add subtask</Text>
              </TextButton>
            ) : null}
          </Section>

          <Section title="Placement">
            <ChoiceRow
              label="Project"
              value={task.projectId ?? NONE}
              options={[
                { value: NONE, label: 'Inbox' },
                ...props.projects
                  .filter(
                    (row) =>
                      row.id === task.projectId ||
                      (!row.isArchived && (row.userAccess === 'owner' || row.userAccess === 'edit'))
                  )
                  .map((row) => ({ value: row.id, label: row.name })),
              ]}
              enabled={editable}
              onSelect={(value) => void onUpdate(taskProjectMove(value || null))}
            />
            {task.projectId ? (
              <ChoiceRow
                label="Assignee"
                value={task.assigneeId ?? NONE}
                options={[
                  { value: NONE, label: 'Anyone' },
                  ...props.assignees.map((row) => ({
                    value: row.id,
                    label: row.handle ? `${row.name} (@${row.handle})` : row.name,
                  })),
                ]}
                enabled={editable && !props.assigneesLoading}
                onSelect={(value) => void onUpdate({ assigneeId: value || null })}
              />
            ) : null}
            {task.projectId ? (
              <ChoiceRow
                label="Milestone"
                value={task.milestoneId ?? NONE}
                options={[
                  { value: NONE, label: 'None' },
                  ...props.milestones.map((row) => ({ value: row.id, label: row.name })),
                ]}
                enabled={editable && !props.milestonesLoading}
                onSelect={(value) => void onUpdate({ milestoneId: value || null })}
              />
            ) : null}
            <ChoiceRow
              label="Parent"
              value={task.parentTaskId ?? NONE}
              options={[
                { value: NONE, label: 'None' },
                ...parents.map((row) => ({ value: row.id, label: row.title })),
              ]}
              enabled={editable && !props.loading}
              onSelect={(value) => void onUpdate({ parentTaskId: value || null })}
            />
          </Section>

          <Section title="Schedule">
            <Text style={{ typography: 'labelMedium' }} color={colors.onSurfaceVariant}>
              Due date
            </Text>
            <Row verticalAlignment="center" modifiers={[fillMaxWidth()]}>
              <TextButton
                enabled={editable}
                onClick={() => setPicker('due')}
                modifiers={[weight(1)]}
              >
                <Text>
                  {task.dueDate ? new Date(task.dueDate).toLocaleDateString() : 'Add due date'}
                </Text>
              </TextButton>
              {task.dueDate && canEdit ? (
                <TextButton
                  enabled={!busy}
                  onClick={() => void onUpdate({ dueDate: null, recurringFrequency: null })}
                >
                  <Text>Clear</Text>
                </TextButton>
              ) : null}
            </Row>
            {task.dueDate ? (
              <ChoiceRow
                label="Repeat"
                value={task.recurringFrequency ?? NONE}
                options={REPEAT_OPTIONS}
                enabled={editable}
                onSelect={(value) =>
                  void onUpdate({
                    recurringFrequency: (value || null) as Task['recurringFrequency'],
                  })
                }
              />
            ) : null}
            <Priority
              value={task.priority}
              enabled={editable}
              onCommit={(priority) => void onUpdate({ priority })}
            />
            <Row verticalAlignment="center" modifiers={[fillMaxWidth()]}>
              <Text modifiers={[weight(1)]}>Reminder</Text>
              <Switch
                colors={{ checkedThumbColor: colors.onPrimary, checkedTrackColor: colors.primary }}
                value={!!task.reminderAt}
                enabled={editable}
                onCheckedChange={(on) =>
                  void onUpdate({ reminderAt: on ? new Date(Date.now() + 60 * 60 * 1000) : null })
                }
              />
            </Row>
            {task.reminderAt ? (
              <Column>
                <TextButton enabled={editable} onClick={() => setPicker('reminder-date')}>
                  <Text>{`Date · ${new Date(task.reminderAt).toLocaleDateString()}`}</Text>
                </TextButton>
                <TextButton enabled={editable} onClick={() => setPicker('reminder-time')}>
                  <Text>{`Time · ${new Date(task.reminderAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`}</Text>
                </TextButton>
              </Column>
            ) : null}
          </Section>

          {canEdit ? (
            <TextButton enabled={!busy} onClick={props.onDelete} modifiers={[fillMaxWidth()]}>
              <Text color={colors.error}>Delete task</Text>
            </TextButton>
          ) : null}
        </LazyColumn>
      )}
      {props.undoMessage ? (
        <Row
          verticalAlignment="center"
          modifiers={[fillMaxWidth(), background(colors.inverseSurface), padding(16, 4, 8, 4)]}
        >
          <Text color={colors.inverseOnSurface} modifiers={[weight(1)]}>
            {props.undoMessage}
          </Text>
          <TextButton onClick={props.onUndo}>
            <Text color={colors.inversePrimary}>Undo</Text>
          </TextButton>
        </Row>
      ) : null}

      {picker === 'due' || picker === 'reminder-date' ? (
        <DatePickerDialog
          color={colors.primary}
          initialDate={dateForPicker(
            (picker === 'due' ? task.dueDate : task.reminderAt) ?? new Date()
          )}
          onDismissRequest={() => setPicker(null)}
          onDateSelected={(picked) => {
            const field = picker === 'due' ? 'dueDate' : 'reminderAt';
            setPicker(null);
            void onUpdate({ [field]: localDateFromPicker(picked, task[field]) });
          }}
        />
      ) : null}
      {picker === 'reminder-time' && task.reminderAt ? (
        <TimePickerDialog
          color={colors.primary}
          initialDate={new Date(task.reminderAt).toISOString()}
          onDismissRequest={() => setPicker(null)}
          onDateSelected={(picked) => {
            const next = new Date(task.reminderAt!);
            next.setHours(picked.getHours(), picked.getMinutes(), 0, 0);
            setPicker(null);
            void onUpdate({ reminderAt: next });
          }}
        />
      ) : null}
    </Column>
  );
}
