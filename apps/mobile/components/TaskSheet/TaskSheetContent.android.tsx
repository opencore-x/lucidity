import { openContentReport } from '@/lib/reportContent';
import { useMyUserId } from '@/hooks/useMe';
import { useSheetStore } from '@/stores/sheetStore';
import { TaskRecurrenceSection } from './TaskRecurrenceSection.android';
import { formatCapturedDueDate, displayTaskDueDate } from '@lucidity/shared';
import * as React from 'react';
import { useCommentMentionSuggestions, completeCommentMention } from '@/hooks/useCommentMentionSuggestions';
import { CommentMentionSuggestions } from './CommentMentionSuggestions.android';
import { FocusedCommentView } from './FocusedCommentView.android';
import { MentionCommentBody } from './MentionCommentBody.android';
import { LucidCommentStatus } from './LucidCommentStatus.android';
import { taskTimeline } from '@/lib/taskActivity';
import { TaskActivityRow } from './TaskActivityRow.android';
import {
  Image as RNImage,
  Pressable,
  useWindowDimensions,
  type ImageSourcePropType,
} from 'react-native';
import {
  Bell,
  Calendar,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Circle,
  CornerUpLeft,
  Ellipsis,
  Flag,
  Folder,
  MessageCircle,
  MilestoneIcon,
  Plus,
  Repeat2,
  Sparkles,
  Target,
  UserRound,
  X,
} from './taskSheetIcons.android';
import {
  Button as ComposeButton,
  Column,
  DatePickerDialog,
  DropdownMenu,
  DropdownMenuItem,
  HorizontalDivider,
  Icon,
  IconButton,
  LazyColumn,
  OutlinedTextField,
  RNHostView,
  Row,
  Slider,
  Surface,
  Text as ComposeText,
  TextButton as ComposeTextButton,
  TimePickerDialog,
  useMaterialColors as useNativeMaterialColors,
  useNativeState,
} from '@expo/ui/jetpack-compose';
import {
  background,
  clip,
  defaultMinSize,
  fillMaxSize,
  fillMaxWidth,
  onSizeChanged,
  padding,
  size,
  Shapes,
  testID,
  weight,
} from '@expo/ui/jetpack-compose/modifiers';
import {
  TASK_STATUS_VALUES,
  type Comment,
  type TaskEvent,
  type Milestone,
  type Project,
  type Task,
  type UpdateTask,
} from '@lucidity/shared';
import { useColorScheme } from '@/hooks/useColorScheme';
import { SURFACES } from '@/lib/androidTheme';
import { FONTS } from '@/lib/fonts';
import { useTaskGoals } from '@/hooks/useTaskGoals';
import { taskNumberLabel } from '@/lib/taskNumberLabel';
import { TASK_SHEET_COLORS } from './taskSheetTheme.android';
import { commentAgentAsset } from './commentAgentAssets';
import { commentAgent, commentAuthorLabel, commentLucidRequester } from '@/lib/commentAttribution';
import type { Assignee } from '@/hooks/useAssignees';
import { MarkdownView } from '@/components/native/MarkdownView.android';
import { SmartCaptureSection } from './SmartCaptureSection.android';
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
  const sheet = TASK_SHEET_COLORS[colorScheme];
  return {
    ...native,
    primary: surface.accent,
    onPrimary: colorScheme === 'dark' ? '#000000' : '#FFFFFF',
    onSurface: sheet.foreground,
    onSurfaceVariant: sheet.muted,
    surfaceContainerHigh: sheet.card,
    separator: sheet.separator,
    green: sheet.green,
  };
}

function Text({ style, ...props }: React.ComponentProps<typeof ComposeText>) {
  const colors = useMaterialColors();
  const family =
    style?.fontWeight === '600'
      ? FONTS.semibold
      : style?.fontWeight === '500'
        ? FONTS.medium
        : FONTS.regular;
  return (
    <ComposeText
      color={colors.onSurface}
      {...props}
      style={{
        fontSize: style?.typography ? undefined : 14,
        lineHeight: style?.typography ? undefined : 20,
        letterSpacing: 0,
        ...style,
        fontFamily: style?.fontFamily ?? family,
      }}
    />
  );
}

/** The approved Lucide geometry rendered by native Android Icon controls. */
function TaskIcon({
  icon,
  color,
  size: extent = 20,
  label,
}: {
  icon: ImageSourcePropType;
  color?: string;
  size?: number;
  label?: string;
}) {
  const colors = useMaterialColors();
  return (
    <Icon
      source={icon}
      size={extent}
      tint={color ?? colors.onSurfaceVariant}
      contentDescription={label}
    />
  );
}

function IconAction({
  icon,
  label,
  onClick,
  enabled = true,
  iconSize = 20,
}: {
  icon: ImageSourcePropType;
  label: string;
  onClick: () => void;
  enabled?: boolean;
  iconSize?: number;
}) {
  const colors = useMaterialColors();
  return (
    <IconButton onClick={onClick} enabled={enabled} modifiers={[size(48, 48), testID(label)]}>
      <TaskIcon
        icon={icon}
        label={label}
        size={iconSize}
        color={enabled ? colors.onSurface : colors.onSurfaceVariant}
      />
    </IconButton>
  );
}
function TextButton(props: React.ComponentProps<typeof ComposeTextButton>) {
  const colors = useMaterialColors();
  return (
    <ComposeTextButton
      contentPadding={{ start: 0, end: 0, top: 8, bottom: 8 }}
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
      colors={{
        containerColor: colors.primary,
        contentColor: colors.onPrimary,
        ...props.colors,
      }}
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
  focusCommentId?: string;
  onCommentDetails?: () => void;
  task: Task;
  allTasks: Task[];
  projects: Project[];
  assignees: Assignee[];
  milestones: Milestone[];
  comments: Comment[];
  activity: {
    events: TaskEvent[];
    loading: boolean;
    offline: boolean;
    error: boolean;
    hasMore: boolean;
    loadingMore: boolean;
    onLoadMore: () => void;
    onRetry: () => void;
  };
  currentUserId?: string;
  dark: boolean;
  canEdit: boolean;
  checkingAccess: boolean;
  loading: boolean;
  commentsLoading: boolean;
  commentsError: boolean;
  assigneesLoading: boolean;
  milestonesLoading: boolean;
  busy: boolean;
  error: string | null;
  hasParent: boolean;
  undoMessage: string | null;
  onUpdate: (data: UpdateTask) => Promise<boolean>;
  onCreate: (mode: 'subtask' | 'comment', text: string, replyToId?: string) => Promise<boolean>;
  onToggleSubtask: (id: string) => void;
  onMoveSubtask: (id: string, direction: -1 | 1) => void;
  onDeleteSubtask: (id: string) => void;
  onDeleteComment: (id: string) => void;
  onOpenSubtask: (task: Task) => void;
  onOpenAuthor: (handle: string) => void;
  onDelete: () => void;
  onLucid: () => void;
  onBack: () => void;
  onClose: () => void;
  onUndo: () => void;
  onEditingChange: (editing: boolean) => void;
  onCaptureUpdated?: (task: Task) => void;
};

function Section({ title, children }: { title?: string; children: React.ReactNode }) {
  const colors = useMaterialColors();
  return (
    <Column verticalArrangement={{ spacedBy: 10 }} modifiers={[fillMaxWidth()]}>
      {title ? (
        <Text style={{ fontWeight: '600' }} color={colors.onSurface}>
          {title}
        </Text>
      ) : null}
      {children}
    </Column>
  );
}

function PropertyGroup({ children }: { children: React.ReactNode }) {
  const colors = useMaterialColors();
  return (
    <Column
      modifiers={[
        fillMaxWidth(),
        clip(Shapes.RoundedCorner(18)),
        background(colors.surfaceContainerHigh),
      ]}>
      {children}
    </Column>
  );
}

function Divider() {
  const colors = useMaterialColors();
  return (
    <HorizontalDivider
      color={colors.separator}
      thickness={0.5}
      modifiers={[padding(48, 0, 16, 0)]}
    />
  );
}

/** Surface + Row permits wrapping both columns without Material ListItem's fixed trailing slot. */
function PropertyRow({
  label,
  value,
  icon,
  onClick,
  enabled = true,
  chevron = ChevronRight,
}: {
  label: string;
  value: string;
  icon: ImageSourcePropType;
  onClick?: () => void;
  enabled?: boolean;
  chevron?: ImageSourcePropType;
}) {
  const colors = useMaterialColors();
  const { width, fontScale } = useWindowDimensions();
  const stacked = width < 360 || fontScale >= 1.3;
  return (
    <Surface
      color="transparent"
      onClick={onClick}
      enabled={enabled}
      modifiers={[fillMaxWidth(), testID(`task-${label.toLowerCase()}`)]}>
      <Row
        verticalAlignment="center"
        horizontalArrangement={{ spacedBy: 12 }}
        modifiers={[fillMaxWidth(), defaultMinSize({ minHeight: 50 }), padding(16, 10, 12, 10)]}>
        <TaskIcon icon={icon} />
        {stacked ? (
          <Column verticalArrangement={{ spacedBy: 2 }} modifiers={[weight(1)]}>
            <Text color={colors.onSurfaceVariant}>{label}</Text>
            <Text style={{ fontWeight: '500' }}>{value}</Text>
          </Column>
        ) : (
          <>
            <Text color={colors.onSurfaceVariant} modifiers={[weight(0.85)]}>
              {label}
            </Text>
            <Text style={{ fontWeight: '500', textAlign: 'end' }} modifiers={[weight(1.15)]}>
              {value}
            </Text>
          </>
        )}
        {onClick ? <TaskIcon icon={chevron} size={14} /> : null}
      </Row>
    </Surface>
  );
}

/** Yoga needs the actual Compose column width before it can measure wrapped Markdown. */
function MarkdownBlock({
  content,
  dark,
  muted = false,
  onEdit,
}: {
  content: string;
  dark: boolean;
  muted?: boolean;
  onEdit?: () => void;
}) {
  const [width, setWidth] = React.useState(0);
  const colors = useMaterialColors();
  return (
    <Column modifiers={[fillMaxWidth(), onSizeChanged((size) => setWidth(size.width))]}>
      {width > 0 ? (
        <RNHostView matchContents style={{ position: 'absolute' }}>
          <Pressable
            collapsable={false}
            style={{ width, minHeight: onEdit ? 48 : undefined }}
            onPress={onEdit}
            disabled={!onEdit}
            accessible={!!onEdit}
            accessibilityRole={onEdit ? 'button' : undefined}
            accessibilityHint={onEdit ? 'Edit description' : undefined}>
            <MarkdownView
              content={content}
              dark={dark}
              fontSize={14}
              fontFamily={FONTS.regular}
              color={muted ? colors.onSurfaceVariant : colors.onSurface}
            />
          </Pressable>
        </RNHostView>
      ) : null}
    </Column>
  );
}

/** Menus share a compact property row; the status uses the same choices in a capsule. */
function ChoiceRow({
  label,
  value,
  options,
  enabled,
  onSelect,
  icon = Circle,
  compact = false,
  displayValue,
  selections,
}: {
  label: string;
  value: string;
  options: Choice[];
  enabled: boolean;
  onSelect: (value: string) => void;
  icon?: ImageSourcePropType;
  compact?: boolean;
  displayValue?: string;
  selections?: readonly string[];
}) {
  const [expanded, setExpanded] = React.useState(false);
  const colors = useMaterialColors();
  const selected =
    displayValue ?? options.find((option) => option.value === value)?.label ?? 'Unavailable';
  const statusColor =
    value === 'in_progress' || value === 'completed' ? colors.green : colors.onSurface;
  const trigger = compact ? (
    <Surface
      color="transparent"
      enabled={enabled}
      onClick={enabled ? () => setExpanded(true) : undefined}
      modifiers={[defaultMinSize({ minHeight: 48 }), testID('task-status')]}>
      <Row verticalAlignment="center" modifiers={[padding(0, 8, 0, 8)]}>
        <Row
          verticalAlignment="center"
          horizontalArrangement={{ spacedBy: 8 }}
          modifiers={[
            clip(Shapes.RoundedCorner(999)),
            background(colors.surfaceContainerHigh),
            padding(10, 6, 10, 6),
          ]}>
          <TaskIcon icon={value === 'completed' ? Check : Circle} color={statusColor} size={14} />
          <Text color={statusColor} style={{ fontSize: 13, lineHeight: 20, fontWeight: '500' }}>
            {selected}
          </Text>
          {enabled ? <TaskIcon icon={ChevronDown} size={14} /> : null}
        </Row>
      </Row>
    </Surface>
  ) : (
    <PropertyRow
      label={label}
      value={selected}
      icon={icon}
      enabled={enabled}
      onClick={enabled ? () => setExpanded(true) : undefined}
    />
  );
  if (!enabled) return trigger;
  return (
    <DropdownMenu expanded={expanded} onDismissRequest={() => setExpanded(false)}>
      <DropdownMenu.Trigger>{trigger}</DropdownMenu.Trigger>
      <DropdownMenu.Items>
        {options.map((option) => (
          <DropdownMenuItem
            key={option.value}
            onClick={() => {
              setExpanded(false);
              if (selections || option.value !== value) onSelect(option.value);
            }}>
            <DropdownMenuItem.Text>
              <Text>{option.label}</Text>
            </DropdownMenuItem.Text>
            {(selections ? selections.includes(option.value) : option.value === value) ? (
              <DropdownMenuItem.TrailingIcon>
                <TaskIcon icon={Check} />
              </DropdownMenuItem.TrailingIcon>
            ) : null}
          </DropdownMenuItem>
        ))}
      </DropdownMenu.Items>
    </DropdownMenu>
  );
}

function ActionsMenu({
  label,
  actions,
  enabled = true,
}: {
  enabled?: boolean;
  label: string;
  actions: { label: string; enabled?: boolean; run: () => void }[];
}) {
  const [expanded, setExpanded] = React.useState(false);
  if (!actions.length) return null;
  return (
    <DropdownMenu expanded={expanded} onDismissRequest={() => setExpanded(false)}>
      <DropdownMenu.Trigger>
        <IconAction
          icon={Ellipsis}
          label={label}
          enabled={enabled}
          onClick={() => setExpanded(true)}
        />
      </DropdownMenu.Trigger>
      <DropdownMenu.Items>
        {actions.map((action) => (
          <DropdownMenuItem
            key={action.label}
            enabled={action.enabled ?? true}
            onClick={() => {
              setExpanded(false);
              action.run();
            }}>
            <DropdownMenuItem.Text>
              <Text>{action.label}</Text>
            </DropdownMenuItem.Text>
          </DropdownMenuItem>
        ))}
      </DropdownMenu.Items>
    </DropdownMenu>
  );
}

function DueDateRow({
  date,
  enabled,
  onPick,
  onClear,
}: {
  date: Task['dueDate'];
  enabled: boolean;
  onPick: () => void;
  onClear: () => void;
}) {
  const [expanded, setExpanded] = React.useState(false);
  const trigger = (
    <PropertyRow
      label="Due date"
      icon={Calendar}
      value={
        date
          ? new Date(date).toLocaleDateString([], {
              month: 'short',
              day: 'numeric',
              year: 'numeric',
            })
          : 'Set date'
      }
      enabled={enabled}
      onClick={enabled ? () => (date ? setExpanded(true) : onPick()) : undefined}
    />
  );
  if (!date || !enabled) return trigger;
  return (
    <DropdownMenu expanded={expanded} onDismissRequest={() => setExpanded(false)}>
      <DropdownMenu.Trigger>{trigger}</DropdownMenu.Trigger>
      <DropdownMenu.Items>
        <DropdownMenuItem
          onClick={() => {
            setExpanded(false);
            onPick();
          }}>
          <DropdownMenuItem.Text>
            <Text>Change date</Text>
          </DropdownMenuItem.Text>
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={() => {
            setExpanded(false);
            onClear();
          }}>
          <DropdownMenuItem.Text>
            <Text>Clear due date</Text>
          </DropdownMenuItem.Text>
        </DropdownMenuItem>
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
  const [expanded, setExpanded] = React.useState(false);
  return (
    <Column modifiers={[fillMaxWidth()]}>
      <PropertyRow
        label="Priority"
        value={String(live ?? value)}
        icon={Flag}
        enabled={enabled}
        onClick={enabled ? () => setExpanded((open) => !open) : undefined}
        chevron={expanded ? ChevronUp : ChevronRight}
      />
      {expanded ? (
        <Column modifiers={[padding(16, 0, 16, 8)]}>
          <Text color={colors.onSurfaceVariant} style={{ fontSize: 12 }}>
            Higher values are more urgent
          </Text>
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
      ) : null}
    </Column>
  );
}

function TextEditor({
  taskId,
  mode,
  initial,
  busy,
  onSave,
  onCancel,
}: {
  taskId: string;
  mode: EditorMode;
  initial: string;
  busy: boolean;
  onSave: (text: string) => Promise<boolean>;
  onCancel: () => void;
}) {
  const colors = useMaterialColors();
  const text = useNativeState(initial);
  const [draft, setDraft] = React.useState(initial);
  const mentions = useCommentMentionSuggestions(mode === 'comment' ? taskId : undefined, draft);
  const field = React.useRef<React.ComponentRef<typeof OutlinedTextField>>(null);
  const labels = {
    title: 'Edit title',
    description: 'Edit description',
    subtask: 'Add subtask',
    comment: 'Add comment',
  };
  const canSave = !busy && (mode === 'description' || !!draft.trim());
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
      modifiers={[fillMaxWidth(), weight(1)]}>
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
        maxLength={mode === 'title' ? 500 : undefined}
        keyboardOptions={{ capitalization: 'sentences', imeAction: 'default' }}
        textStyle={{ fontFamily: FONTS.regular, fontSize: 17, lineHeight: 25 }}
        modifiers={[fillMaxWidth(), testID('task-text-editor')]}>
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
      {mentions.visible ? <CommentMentionSuggestions {...mentions} onSelect={(handle) => {
        const next = completeCommentMention(text.value, handle);
        setDraft(next);
        // Native setText updates text and its selection together before focus returns.
        void field.current?.setText(next).then(() => field.current?.focus());
      }} /> : null}
      <Row horizontalArrangement="end" modifiers={[fillMaxWidth()]}>
        <TextButton
          enabled={!busy}
          onClick={onCancel}
          contentPadding={{ start: 12, end: 12, top: 8, bottom: 8 }}>
          <Text>Cancel</Text>
        </TextButton>
        <Button
          enabled={canSave}
          onClick={() => void save()}>
          <Text color={canSave ? colors.onPrimary : colors.onSurfaceVariant}>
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
  const agent = commentAgent(comment);
  const requester = commentLucidRequester(comment, useMyUserId());
  const agentAsset = requester ? dark ? require('@/assets/images/lucidity-mark-chalk.png') : require('@/assets/images/lucidity-mark-ink.png')
    : agent ? commentAgentAsset(agent.provider, dark) : null;
  return (
    <Column verticalArrangement={{ spacedBy: 6 }} modifiers={[fillMaxWidth()]}>
      <Row verticalAlignment="center" horizontalArrangement={{ spacedBy: 8 }}>
        {agent && agentAsset ? (
          <Icon
            source={agentAsset}
            size={requester ? 16 : 20}
            tint={null}
            contentDescription={`${agent.name} AI comment`}
          />
        ) : agent ? (
          <TaskIcon icon={Sparkles} size={20} label="AI comment" />
        ) : comment.authorAvatarUrl ? (
          <RNHostView matchContents style={{ position: 'absolute' }}>
            <RNImage
              accessibilityIgnoresInvertColors
              source={{ uri: comment.authorAvatarUrl }}
              style={{ width: 28, height: 28, borderRadius: 14 }}
            />
          </RNHostView>
        ) : null}
        {requester ? <Text modifiers={[weight(1)]}>Lucid</Text> : <TextButton
          enabled={!!comment.authorHandle}
          onClick={() => comment.authorHandle && onOpenAuthor(comment.authorHandle)}
          modifiers={[weight(1)]}>
          <Text maxLines={2} overflow="ellipsis" modifiers={[fillMaxWidth()]}>
            {commentAuthorLabel(comment, 'Unknown author')}
          </Text>
        </TextButton>}
      </Row>
      <Text color={colors.onSurfaceVariant} style={{ typography: 'labelSmall' }}>
        {requester ? `${requester} · ` : ''}{formatRelativeTime(comment.createdAt)}
      </Text>
      {comment.replyToId ? <TextButton onClick={() => useSheetStore.setState({ commentFocus: { taskId: comment.taskId, commentId: comment.replyToId! } })}><Text>View replied comment</Text></TextButton> : null}
      {comment.mentions?.length ? <MentionCommentBody comment={comment} dark={dark} /> : <MarkdownBlock content={comment.content} dark={dark} />}
      {comment.lucidInvocation ? <LucidCommentStatus comment={comment} /> : null}
    </Column>
  );
}

/** Native Android presentation; data, permissions and mutations come from the app's existing hooks. */
export function TaskSheetContent(props: TaskSheetContentProps) {
  const { task, allTasks, canEdit, busy, onUpdate, onEditingChange } = props;
  const colors = useMaterialColors();
  const [editor, setEditor] = React.useState<EditorMode | null>(null);
  const [commentsExpanded, setCommentsExpanded] = React.useState(false);
  const [detailsExpanded, setDetailsExpanded] = React.useState(false);
  const [reminderExpanded, setReminderExpanded] = React.useState(false);
  const [picker, setPicker] = React.useState<'due' | 'reminder-date' | 'reminder-time' | null>(
    null
  );
  const editable = canEdit && !busy;
  const goals = useTaskGoals(task.id, !editable);
  const project = props.projects.find((row) => row.id === task.projectId);
  const subtasks = allTasks.filter((row) => row.parentTaskId === task.id);
  const parents = taskParentCandidates(allTasks, task);
  const identifier = taskNumberLabel(task, project?.key);

  React.useEffect(() => {
    onEditingChange(!!editor);
    return () => onEditingChange(false);
  }, [editor, onEditingChange]);

  const saveText = async (text: string) => {
    if (!canEdit) return Promise.resolve(false);
    if (editor === 'title') return onUpdate({ title: text.trim() });
    if (editor === 'description') return onUpdate({ description: text.trim() ? text : null });
    const saved = await props.onCreate(editor === 'comment' ? 'comment' : 'subtask', text.trim(), editor === 'comment' ? props.focusCommentId : undefined);
    if (saved && editor === 'comment') setCommentsExpanded(true);
    return saved;
  };

  return (
    <Column modifiers={[fillMaxSize()]}>
      {editor ? null : (
        <Row
          verticalAlignment="center"
          modifiers={[fillMaxWidth(), padding(8, 0, 8, 0)]}>
          <IconAction
            icon={require('@/assets/images/lucidity-mark-chalk.png')}
            iconSize={24}
            label="Work on task with Lucid"
            onClick={props.onLucid}
            enabled={editable}
          />
          {props.hasParent ? (
            <IconAction
              icon={ChevronLeft}
              label="Back to parent task"
              onClick={props.onBack}
              enabled={!busy}
            />
          ) : null}
          <Text
            color={colors.onSurfaceVariant}
            style={{ fontSize: 12, fontWeight: '600' }}
            modifiers={[weight(1)]}>
            {identifier ?? 'Task'}
          </Text>
          <ActionsMenu
            label="Task actions"
            enabled={!busy}
            actions={[
              { label: 'Report task', enabled: !busy, run: () => openContentReport('task', task.id) },
              ...(canEdit
                ? [
                    {
                      label: 'Edit description',
                      enabled: !busy,
                      run: () => setEditor('description'),
                    },
                    {
                      label: 'Delete task',
                      enabled: !busy,
                      run: props.onDelete,
                    },
                  ]
                : []),
            ]}
          />
          <IconAction icon={X} label="Close task" onClick={props.onClose} enabled={!busy} />
        </Row>
      )}
      {props.error ? (
        <Text color={colors.error} modifiers={[padding(20, 8, 20, 8)]}>
          {props.error}
        </Text>
      ) : null}
      {editor ? (
        <TextEditor
          taskId={task.id}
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
      ) : props.focusCommentId ? (
        <FocusedCommentView key={props.focusCommentId} taskId={task.id} commentId={props.focusCommentId}
            scheme={props.dark ? 'dark' : 'light'} onDetails={() => props.onCommentDetails?.()}
            onReply={canEdit ? () => setEditor('comment') : undefined} />
      ) : (
        <LazyColumn
          contentPadding={{ start: 24, end: 24, top: 0, bottom: 24 }}
          verticalArrangement={{ spacedBy: 20 }}
          modifiers={[fillMaxWidth(), weight(1)]}>
          <Column verticalArrangement={{ spacedBy: 4 }} modifiers={[fillMaxWidth()]}>
            <Surface
              color="transparent"
              enabled={editable}
              onClick={canEdit ? () => setEditor('title') : undefined}
              modifiers={[fillMaxWidth(), testID('task-title')]}>
              <Text
                style={{ fontSize: 28, lineHeight: 34, fontWeight: '600' }}
                modifiers={[fillMaxWidth(), defaultMinSize({ minHeight: 48 })]}>
                {task.title}
              </Text>
            </Surface>
            <ChoiceRow
              compact
              label="Status"
              value={task.status}
              options={TASK_STATUS_VALUES.map((value) => ({
                value,
                label: STATUS_LABELS[value],
              }))}
              enabled={editable}
              onSelect={(status) => void onUpdate({ status: status as Task['status'] })}
            />
            {task.previousIdentifiers?.length ? (
              <Text
                color={colors.onSurfaceVariant}
                style={{ fontSize: 12 }}>{`Was ${task.previousIdentifiers.join(', ')}`}</Text>
            ) : null}
            {!canEdit ? (
              <Text color={colors.onSurfaceVariant} style={{ fontSize: 12 }}>
                {props.checkingAccess ? 'Checking access…' : 'Read-only task'}
              </Text>
            ) : null}
            {busy ? (
              <Text color={colors.onSurfaceVariant} style={{ fontSize: 12 }}>
                Saving…
              </Text>
            ) : null}
          </Column>

          {task.description ? (
            <MarkdownBlock
              content={task.description}
              dark={props.dark}
              muted
              onEdit={editable ? () => setEditor('description') : undefined}
            />
          ) : canEdit ? (
            <TextButton
              enabled={!busy}
              onClick={() => setEditor('description')}
              modifiers={[fillMaxWidth()]}>
              <Text color={colors.onSurfaceVariant} modifiers={[fillMaxWidth()]}>
                Add a description…
              </Text>
            </TextButton>
          ) : null}

          <Column modifiers={[fillMaxWidth()]}>
            <Row
              verticalAlignment="center"
              horizontalArrangement={{ spacedBy: 8 }}
              modifiers={[fillMaxWidth(), defaultMinSize({ minHeight: 48 })]}>
              <Text style={{ fontWeight: '600' }}>Subtasks</Text>
              <Text
                style={{ fontSize: 12 }}
                color={colors.onSurfaceVariant}
                modifiers={[weight(1)]}>
                {subtasks.length
                  ? `${subtasks.filter((row) => row.status === 'completed').length} / ${subtasks.length}`
                  : '0'}
              </Text>
              {canEdit && subtasks.length > 0 ? (
                <IconAction
                  icon={Plus}
                  label="Add subtask"
                  enabled={editable && !props.loading}
                  onClick={() => setEditor('subtask')}
                />
              ) : null}
            </Row>
            {props.loading ? <Text color={colors.onSurfaceVariant}>Loading subtasks…</Text> : null}
            {subtasks.map((child, index) => {
              const progress = getSubtaskProgress(allTasks, child.id);
              const completed = child.status === 'completed';
              return (
                <Row key={child.id} verticalAlignment="center" modifiers={[fillMaxWidth()]}>
                  <Surface
                    color="transparent"
                    checked={completed}
                    enabled={editable}
                    onCheckedChange={() => props.onToggleSubtask(child.id)}
                    modifiers={[size(48, 48), testID(`toggle-${child.id}`)]}>
                    <Row
                      horizontalArrangement="center"
                      verticalAlignment="center"
                      modifiers={[fillMaxSize()]}>
                      <TaskIcon
                        icon={completed ? Check : Circle}
                        color={completed ? colors.green : colors.onSurfaceVariant}
                        label={`${completed ? 'Mark incomplete' : 'Complete'}: ${child.title}`}
                      />
                    </Row>
                  </Surface>
                  <Surface
                    color="transparent"
                    enabled={!busy}
                    onClick={() => props.onOpenSubtask(child)}
                    modifiers={[weight(1)]}>
                    <Row
                      verticalAlignment="center"
                      horizontalArrangement={{ spacedBy: 8 }}
                      modifiers={[
                        fillMaxWidth(),
                        defaultMinSize({ minHeight: 48 }),
                        padding(0, 8, 0, 8),
                      ]}>
                      <Text
                        color={completed ? colors.onSurfaceVariant : colors.onSurface}
                        style={{
                          textDecoration: completed ? 'lineThrough' : 'none',
                        }}
                        modifiers={[weight(1)]}>
                        {child.title}
                      </Text>
                      {progress ? (
                        <Text
                          color={colors.onSurfaceVariant}
                          style={{
                            fontSize: 12,
                          }}>{`${progress.completed}/${progress.total}`}</Text>
                      ) : null}
                      <TaskIcon icon={ChevronRight} size={14} />
                    </Row>
                  </Surface>
                  {canEdit ? (
                    <ActionsMenu
                      label={`Actions for ${child.title}`}
                      enabled={!busy}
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
                </Row>
              );
            })}
            {canEdit && !subtasks.length ? (
              <TextButton
                enabled={editable && !props.loading}
                onClick={() => setEditor('subtask')}
                modifiers={[fillMaxWidth()]}>
                <Row
                  verticalAlignment="center"
                  horizontalArrangement={{ spacedBy: 12 }}
                  modifiers={[fillMaxWidth()]}>
                  <TaskIcon icon={Plus} />
                  <Text color={colors.onSurfaceVariant}>Add subtask</Text>
                </Row>
              </TextButton>
            ) : null}
          </Column>

          <Section title="Details">
            <PropertyGroup>
              <ChoiceRow
                label="Project"
                icon={Folder}
                value={task.projectId ?? NONE}
                options={[
                  { value: NONE, label: 'Inbox' },
                  ...props.projects
                    .filter(
                      (row) =>
                        row.id === task.projectId ||
                        (!row.isArchived &&
                          (row.userAccess === 'owner' || row.userAccess === 'edit'))
                    )
                    .map((row) => ({ value: row.id, label: row.name })),
                ]}
                enabled={editable}
                onSelect={(value) => void onUpdate(taskProjectMove(value || null))}
              />
              <Divider />
              <ChoiceRow
                label="Goal"
                icon={Target}
                value=""
                displayValue={goals.value}
                selections={goals.selection}
                options={goals.options}
                enabled={!goals.disabled}
                onSelect={goals.toggle}
              />
              <Divider />
              <ChoiceRow
                label="Assignee"
                icon={UserRound}
                value={task.assigneeId ?? NONE}
                displayValue={
                  !task.projectId
                    ? 'Choose a project'
                    : task.assignee?.name ?? (props.assigneesLoading
                      ? 'Loading…'
                      : task.assigneeId === props.currentUserId
                        ? 'You'
                        : undefined)
                }
                options={[
                  { value: NONE, label: 'Unassigned' },
                  ...props.assignees.map((row) => ({
                    value: row.id,
                    label: row.handle ? `${row.name} (@${row.handle})` : row.name,
                  })),
                ]}
                enabled={editable && !!task.projectId && !props.assigneesLoading}
                onSelect={(value) => void onUpdate({ assigneeId: value || null })}
              />
              <Divider />
              {formatCapturedDueDate(task) ? <Text>{formatCapturedDueDate(task)!.label}</Text> : null}
              <DueDateRow
                date={displayTaskDueDate(task)}
                enabled={editable}
                onPick={() => setPicker('due')}
                onClear={() => void onUpdate({ dueDate: null, recurringFrequency: null })}
              />
              <Divider />
              <Priority
                value={task.priority}
                enabled={editable}
                onCommit={(priority) => void onUpdate({ priority })}
              />
              {detailsExpanded ? (
                <>
                  <Divider />
                  <ChoiceRow
                    label="Milestone"
                    icon={MilestoneIcon}
                    value={task.milestoneId ?? NONE}
                    displayValue={
                      !task.projectId
                        ? 'Choose a project'
                        : props.milestonesLoading
                          ? 'Loading…'
                          : undefined
                    }
                    options={[
                      { value: NONE, label: 'None' },
                      ...props.milestones.map((row) => ({
                        value: row.id,
                        label: row.name,
                      })),
                    ]}
                    enabled={editable && !!task.projectId && !props.milestonesLoading}
                    onSelect={(value) => void onUpdate({ milestoneId: value || null })}
                  />
                  <Divider />
                  <ChoiceRow
                    label="Parent task"
                    icon={CornerUpLeft}
                    value={task.parentTaskId ?? NONE}
                    options={[
                      { value: NONE, label: 'None' },
                      ...parents.map((row) => ({
                        value: row.id,
                        label: row.title,
                      })),
                    ]}
                    enabled={editable && !props.loading}
                    onSelect={(value) => void onUpdate({ parentTaskId: value || null })}
                  />
                  <Divider />
                  <ChoiceRow
                    label="Repeat"
                    icon={Repeat2}
                    value={task.recurringFrequency ?? NONE}
                    displayValue={!task.dueDate ? 'Set a due date first' : undefined}
                    options={REPEAT_OPTIONS}
                    enabled={editable && !!task.dueDate}
                    onSelect={(value) =>
                      void onUpdate({
                        recurringFrequency: (value || null) as Task['recurringFrequency'],
                      })
                    }
                  />
                  <Divider />
                  <PropertyRow
                    label={task.recurringFrequency ? 'One-time reminder' : 'Reminder'}
                    icon={Bell}
                    value={
                      task.reminderAt
                        ? new Date(task.reminderAt).toLocaleString([], {
                            month: 'short',
                            day: 'numeric',
                            hour: 'numeric',
                            minute: '2-digit',
                          })
                        : 'Off'
                    }
                    enabled={editable}
                    onClick={editable ? () => setReminderExpanded((open) => !open) : undefined}
                    chevron={reminderExpanded ? ChevronUp : ChevronRight}
                  />
                  {reminderExpanded && canEdit ? (
                    <Column modifiers={[padding(16, 0, 16, 8)]}>
                      {task.reminderAt ? (
                        <>
                          <TextButton enabled={editable} onClick={() => setPicker('reminder-date')}>
                            <Text>{`Date · ${new Date(task.reminderAt).toLocaleDateString()}`}</Text>
                          </TextButton>
                          <TextButton enabled={editable} onClick={() => setPicker('reminder-time')}>
                            <Text>{`Time · ${new Date(task.reminderAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`}</Text>
                          </TextButton>
                          <TextButton
                            enabled={editable}
                            onClick={() => void onUpdate({ reminderAt: null })}>
                            <Text>Turn off reminder</Text>
                          </TextButton>
                        </>
                      ) : (
                        <TextButton
                          enabled={editable}
                          onClick={() =>
                            void onUpdate({
                              reminderAt: new Date(Date.now() + 60 * 60 * 1000),
                            })
                          }>
                          <Text>Add reminder</Text>
                        </TextButton>
                      )}
                    </Column>
                  ) : null}
                </>
              ) : null}
            </PropertyGroup>
            <Surface
              color="transparent"
              onClick={() => setDetailsExpanded((open) => !open)}
              modifiers={[fillMaxWidth(), testID('task-more-details')]}>
              <Row
                verticalAlignment="center"
                horizontalArrangement={{ spacedBy: 12 }}
                modifiers={[
                  fillMaxWidth(),
                  defaultMinSize({ minHeight: 48 }),
                  padding(0, 6, 0, 6),
                ]}>
                <Column modifiers={[weight(1)]}>
                  <Text color={colors.onSurfaceVariant} style={{ fontSize: 13, fontWeight: '500' }}>
                    {detailsExpanded ? 'Fewer details' : 'More details'}
                  </Text>
                  {!detailsExpanded ? (
                    <Text color={colors.onSurfaceVariant} style={{ fontSize: 11, lineHeight: 16 }}>
                      Milestone, parent, repeat, reminder
                    </Text>
                  ) : null}
                </Column>
                <TaskIcon icon={detailsExpanded ? ChevronUp : ChevronDown} size={16} />
              </Row>
            </Surface>
          </Section>

          {canEdit && props.onCaptureUpdated ? <SmartCaptureSection task={task} onUpdated={props.onCaptureUpdated} onOpen={props.onOpenSubtask} /> : null}
          <Column verticalArrangement={{ spacedBy: 12 }} modifiers={[fillMaxWidth()]}>
            {task.recurringFrequency || task.recurrenceVersion ? <TaskRecurrenceSection task={task} readOnly={!canEdit} onUpdate={onUpdate} /> : null}
            <Surface
              color="transparent"
              onClick={() => setCommentsExpanded((open) => !open)}
              enabled={!busy}
              modifiers={[fillMaxWidth(), testID('task-comments')]}>
              <Row
                verticalAlignment="center"
                horizontalArrangement={{ spacedBy: 10 }}
                modifiers={[
                  fillMaxWidth(),
                  defaultMinSize({ minHeight: 48 }),
                  padding(0, 8, 0, 8),
                ]}>
                <TaskIcon icon={MessageCircle} />
                <Text style={{ fontWeight: '500' }} modifiers={[weight(1)]}>
                  Activity
                </Text>
                <TaskIcon icon={commentsExpanded ? ChevronUp : ChevronRight} size={16} />
              </Row>
            </Surface>
            {commentsExpanded ? (
              <Column verticalArrangement={{ spacedBy: 16 }} modifiers={[fillMaxWidth()]}>
                {props.commentsLoading ? <Text>Loading comments…</Text> : null}
                {props.activity.loading ? <Text>{props.activity.offline ? 'Connect to load changes.' : 'Loading changes…'}</Text> : null}
                {props.activity.error ? (
                  <TextButton onClick={props.activity.onRetry}><Text>Couldn’t load changes. Retry</Text></TextButton>
                ) : null}
                {props.activity.hasMore ? (
                  <TextButton enabled={!props.activity.loadingMore} onClick={props.activity.onLoadMore}>
                    <Text>{props.activity.loadingMore ? 'Loading earlier changes…' : 'Load earlier changes'}</Text>
                  </TextButton>
                ) : null}
                {!props.commentsLoading && !props.commentsError && !props.activity.loading && !props.activity.error
                  && !props.comments.length && !props.activity.events.length ? <Text>No activity yet.</Text> : null}
                {taskTimeline(props.comments, props.activity.events).map((entry) => entry.kind === 'event' ? (
                  <TaskActivityRow key={entry.id} event={entry.event} />
                ) : (
                  <Column key={entry.id} modifiers={[fillMaxWidth()]}>
                    <CommentBody
                      comment={entry.comment}
                      dark={props.dark}
                      onOpenAuthor={props.onOpenAuthor}
                    />
                    <TextButton onClick={() => openContentReport('comment', entry.comment.id)}>
                      <Text>Report comment</Text>
                    </TextButton>
                    {canEdit && entry.comment.userId === props.currentUserId ? (
                      <TextButton enabled={!busy} onClick={() => props.onDeleteComment(entry.comment.id)}>
                        <Text>Delete comment</Text>
                      </TextButton>
                    ) : null}
                  </Column>
                ))}
              </Column>
            ) : null}
            {canEdit ? (
              <TextButton enabled={!busy} onClick={() => setEditor('comment')}>
                <Text>Add comment</Text>
              </TextButton>
            ) : null}
          </Column>
        </LazyColumn>
      )}
      {props.undoMessage ? (
        <Row
          verticalAlignment="center"
          modifiers={[fillMaxWidth(), background(colors.inverseSurface), padding(16, 4, 8, 4)]}>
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
            (picker === 'due' ? displayTaskDueDate(task) : task.reminderAt) ?? new Date()
          )}
          onDismissRequest={() => setPicker(null)}
          onDateSelected={(picked) => {
            const field = picker === 'due' ? 'dueDate' : 'reminderAt';
            setPicker(null);
            void onUpdate({
              [field]: localDateFromPicker(picked, task[field]),
            });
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
