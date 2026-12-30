import { CONVERSATION_OCCURRENCE_SEARCH } from '@lucidity/shared';
import { messageReplyNotice } from '../src/messageReplyAvailability';
import { ChatAttachments } from './ChatAttachments';
import './decisions.css';
import { DecisionDock } from './DecisionDock';
import { DecisionSummary } from './DecisionSummary';
import { useDecisions } from './useDecisions';
import { aboutDecision, DESKTOP_NAVIGATION_REPO_LIMIT } from '@lucidity/shared';
import './agentHandoff.css';
import { AgentMessageLabel, AgentReportLabel, agentMessageLabel } from './AgentMessageLabel';
import { RepositoryRequests } from './RepositoryRequests';
import { MemoryIndicator } from './MemoryIndicator';
import { AutomationsIndicator } from './AutomationsIndicator';
import type { RepositoryPendingCount } from '@lucidity/shared';
import { turnElapsedSeconds } from '@lucidity/shared';
import { useDesktopCommands } from './useDesktopCommands';
import { BrandMark } from './BrandMark';
import { flushPersonalDrafts } from './personalDrafts';
import { DeviceNotifications } from './DeviceNotifications';
import { ProviderErrorDetails } from './ProviderErrorDetails';
import { SettingsPage } from './SettingsPage';
import { MessageMarkdown } from './MessageMarkdown';
import { rendererCodeTrace, tracedReplyRequestId } from './codeTurnTrace';
import { PastedMessage } from './PastedMessage';
import { ExpandableMessage } from './ExpandableMessage';
import { useAccountProfile } from './AccountProfile';
import { GitHubContributions } from './GitHubContributions';
import { messageMentionPeople } from '../src/personMentions';
import { INLINE_TEXT_LIMIT, LONG_MESSAGE, pastedTextFile, isPastedTextName } from './pastedText';
import { AnnouncementDialog } from './AnnouncementDialog';
import { InlineNotice } from './InlineNotice';
import { useSoftwareUpdates } from './SoftwareUpdates';
import { GitStatusFooter } from './GitStatusFooter';
import { useChatScroll } from './useChatScroll';
import { useStableHandlers } from './useStableHandlers';
import { MessageReference, type MessageTag } from './MessageTag';
import { MessageImages } from './MessageImages';
import { ImagePreview, isImage } from './ImagePreview';
import { clearFileResources, imageKey, imagePreviews } from './fileResources';
import { activityOverviews } from './activityResources';
import { useWorkspaceFiles } from './useWorkspaceFiles';
import { ConversationActivity } from './ConversationActivity';
import { AccountPin, AccountRecovery } from './ExclusiveAccount';
import { MessageDelivery } from './MessageDelivery';
import { useWorkbenchError } from './useWorkbenchError';
import { MAX_COMPOSER_IMAGES, prepareComposerImage, type ComposerImage } from './composerImages';
import { isComposerImage, isComposerDocument, isUploadedDocument, isInlineDocument, pendingComposerFile, uploadComposerFile, type ComposerPendingFile, type ComposerAttachment } from './composerFiles';
import { ChatActivity } from './ChatActivity';
import { liveTranscriptActivity } from '../src/conversation';
import { ChatAurora } from './ChatAurora';
import { workspaceAurora, workspaceReviewReceipt } from './workspaceStatus';
import { toolLineLabel, formatElapsed } from '@lucidity/shared/chat-activity';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import {
  ArrowUp,
  Tag,
  Check,
  ChevronDown,
  ChevronRight,
  Columns2,
  CircleAlert,
  FileCode2,
  FilePlus2,
  Folder,
  FolderOpen,
  FolderPlus,
  GitBranch,
  GitCompareArrows,
  Map as MapIcon,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  Pencil,
  Trash2,
  ArrowDown,
  Search,
  ScanSearch,
  Settings2,
  Square,
  TerminalSquare,
  X,
} from 'lucide-react';
import { SettingsModal } from './SettingsModal';
import type { ConnectionView, FileDiff, Snapshot, Workspace } from '../src/protocol';
import { codeComposerNotice, computerIsAway, computerOwnsWorkspace, offlineCodeKey, readCodeSnapshot, savedCodeSnapshot } from '../src/offlineCode';
import { sameSnapshotContent } from './snapshotContent';
import { ResizeHandle } from './ResizeHandle';
import { ComposerEditor, type ComposerEditorHandle } from './ComposerEditor';
import { ChatColumnInput } from './ChatColumnInput';
import { chatColumnWidth } from '../src/chatColumn';
import { visibleQueue } from '../src/queueOrder';
import { ComposerFrame } from './ComposerFrame';
import { useChatColumn } from './useChatColumn';
import { ComposerFast, useComposerFast } from './ComposerFast';
import { ComposerModel } from './ComposerModel';
import { ComposerMcp } from './ComposerMcp';
import { ComposerOrchestration } from './ComposerOrchestration';
import { ComposerUsage } from './ComposerUsage';
import { Problems, useProblems } from './Problems';
import { IconButton, Modal } from './ui';
import { SearchPanel } from './SearchPanel';
import { FileActionModal, type FileAction } from './FileActionModal';
import { DeliveryModal } from './DeliveryModal';
import { api, errorText } from './api';
import {
  bufferKey,
  closeBuffer,
  dirty,
  flushBuffers,
  focusedBuffer,
  getBuffer,
  initializeBuffers,
  openBuffer,
  refreshBuffers,
  saveBuffer,
  useBuffers,
  useDisk,
} from './buffers';
import { CodeEditor, DiffEditor, findInCodeEditor, type SelectionContext } from './CodeEditor';
import { ConversationFind, useConversationFind } from './ConversationFind';
import { Terminal } from './Terminal';
import { languageFor } from './monaco';
import { ConnectionBar } from './ConnectionBar';
import { RepositorySidebar, RepositoryPicker, type NewRole, repositoryId, repositoryName, worktreeName } from './RepositorySidebar';
import { orderedIds } from './useSidebarReorder';
import { workspaceStatusLabel as statusLabel } from './workspaceStatus';
import { QueuedMessages } from './QueuedMessages';
import { requestBatchMode } from './batchMode';
import { BatchChip } from './BatchChip';
import { ShellCommandCard } from './ShellCommandCard';
import { ActivityPanel } from './ActivityPanel';
import { useExplorerView } from './useExplorerView';

interface UIState {
  tabs: Record<string, string[]>;
  selected: Record<string, string>;
  drafts: Record<string, string>;
  messageTags: Record<string, MessageTag | undefined>;
  terminal: boolean;
  left: boolean;
  right: boolean;
  content: Record<string, 'conversation' | 'editor'>;
  sidebarWidth: number;
  explorerWidth: number;
  terminalHeight: number;
  collapsedRepos: Record<string, boolean>;
  repositoryOrder: string[];
  worktreeOrder: Record<string, string[]>;
  reviewedWorktreeRuns: Record<string, string>;
  opened: string[];
  /** Main workspace IDs include the account and computer, unlike repository names. */
  closedRepositories: string[];
  activeWorkspace?: string;
}
const checkNotificationHealth = () => api.request('notificationHealth', undefined);

const defaultUI: UIState = {
  tabs: {},
  selected: {},
  drafts: {},
  messageTags: {},
  terminal: false,
  left: true,
  right: true,
  content: {},
  sidebarWidth: 250,
  explorerWidth: 280,
  terminalHeight: 210,
  collapsedRepos: {},
  repositoryOrder: [],
  worktreeOrder: {},
  reviewedWorktreeRuns: {},
  opened: [],
  closedRepositories: [],
};
function readUI(): UIState {
  try {
    return {
      ...defaultUI,
      ...JSON.parse(localStorage.getItem('workbench') || '{}'),
    };
  } catch {
    return defaultUI;
  }
}
interface Tree {
  name: string;
  path: string;
  children?: Tree[];
}
function treeFor(files: string[], directories: string[] = []): Tree[] {
  const root: Tree[] = [];
  const lookup = new Map<string, Tree>();
  const folders = new Set(directories);
  for (const file of [...directories, ...files]) {
    let list = root;
    const parts = file.split('/');
    for (let i = 0; i < parts.length; i++) {
      const full = parts.slice(0, i + 1).join('/');
      let item = lookup.get(full);
      if (!item) {
        item = {
          name: parts[i],
          path: full,
          ...(i < parts.length - 1 || folders.has(full) ? { children: [] } : {}),
        };
        list.push(item);
        lookup.set(full, item);
      }
      if (item.children) list = item.children;
    }
  }
  const sort = (nodes: Tree[]) => {
    nodes.sort(
      (a, b) =>
        Number(!!b.children) - Number(!!a.children) ||
        a.name.localeCompare(b.name),
    );
    nodes.forEach((n) => {
      if (n.children) sort(n.children);
    });
  };
  sort(root);
  return root;
}
function FileTree({
  nodes,
  selected,
  onOpen,
  changed,
  depth = 0,
}: {
  nodes: Tree[];
  selected?: string;
  onOpen: (file: string) => void;
  changed: Set<string>;
  depth?: number;
}) {
  const [expanded, setExpanded] = useState<Set<string>>(
    () =>
      new Set(
        depth === 0 ? ['src', 'app', 'renderer'] : [],
      ),
  );
  return (
    <>
      {nodes.map((node) =>
        node.children ? (
          <div key={node.path}>
            <button
              className="tree-row folder"
              style={{ paddingLeft: 12 + depth * 13 }}
              onClick={() =>
                setExpanded((previous) => {
                  const next = new Set(previous);
                  next.has(node.path)
                    ? next.delete(node.path)
                    : next.add(node.path);
                  return next;
                })
              }
              aria-expanded={expanded.has(node.path)}
            >
              {expanded.has(node.path) ? (
                <ChevronDown size={12} />
              ) : (
                <ChevronRight size={12} />
              )}
              <Folder size={13} />
              <span>{node.name}</span>
            </button>
            {expanded.has(node.path) && (
              <FileTree
                nodes={node.children}
                selected={selected}
                onOpen={onOpen}
                changed={changed}
                depth={depth + 1}
              />
            )}
          </div>
        ) : (
          <button
            key={node.path}
            title={node.path}
            className={`tree-row ${selected === node.path ? 'selected' : ''}`}
            style={{ paddingLeft: 28 + depth * 13 }}
            onClick={() => onOpen(node.path)}
          >
            <FileCode2 size={13} />
            <span>{node.name}</span>
            {changed.has(node.path) && <i className="modified-dot" />}
          </button>
        ),
      )}
    </>
  );
}

export function App({ accountId, computerId, connection, active = true, modeSwitcher, personalContent, onActivateCode, onOpenTask }: { accountId: string; computerId?: string; connection?: ConnectionView; active?: boolean; modeSwitcher?: (openSettings: () => void) => ReactNode; personalContent?: ReactNode; onActivateCode?: () => void; onOpenTask?: (taskId: string) => void }) {
  const accountMe = useAccountProfile()?.me;
  useEffect(() => {
    let lastInput = -Infinity;
    const report = (state: 'input' | 'foreground' | 'background') => {
      if (state === 'input') {
        if (Date.now() - lastInput < 1000) return;
        lastInput = Date.now();
      }
      void api.request('deviceActivity', { state }).catch(() => {});
    };
    const focus = () => report('foreground');
    const blur = () => report('background');
    const input = (event: Event) => { if (event.isTrusted) report('input'); };
    window.addEventListener('focus', focus);
    window.addEventListener('blur', blur);
    document.addEventListener('beforeinput', input);
    document.addEventListener('paste', input);
    report(document.hasFocus() ? 'foreground' : 'background');
    return () => {
      window.removeEventListener('focus', focus); window.removeEventListener('blur', blur);
      document.removeEventListener('beforeinput', input); document.removeEventListener('paste', input);
    };
  }, []);
  const activateCode = useRef(onActivateCode); activateCode.current = onActivateCode;
  const cacheKey = computerId && offlineCodeKey(accountId, computerId);
  const [savedSnapshot] = useState(() => cacheKey ? readCodeSnapshot(cacheKey, localStorage) : undefined);
  const initialCacheKey = useRef(cacheKey);
  const [snapshot, commitSnapshot] = useState<Snapshot>();
  const loadedLiveWorkspaces = useRef(false);
  const cached = cacheKey === initialCacheKey.current && !loadedLiveWorkspaces.current && !!savedSnapshot?.workspaces.length && (!snapshot || !snapshot.workspaces.length);
  const away = !!connection && computerIsAway(connection);
  const [reconnecting, setReconnecting] = useState(false);
  useEffect(() => {
    if (!away) { setReconnecting(false); return; }
    const timer = setTimeout(() => setReconnecting(true), 1000);
    return () => clearTimeout(timer);
  }, [away]);
  useEffect(() => {
    if (!cacheKey || !snapshot || away || connection?.presence?.computer?.id !== computerId) return;
    if (snapshot.workspaces.some(item => item.historyLoading || !computerOwnsWorkspace(item.id, accountId, computerId)) || (!snapshot.workspaces.length && !snapshot.desktopNavigation)) return;
    const timer = setTimeout(() => {
      const serialized = savedCodeSnapshot(snapshot);
      if (!serialized) return;
      try { localStorage.setItem(cacheKey, serialized); } catch { /* keep the usable copy, if any */ }
    }, 350);
    return () => clearTimeout(timer);
  }, [accountId, away, cacheKey, computerId, connection?.presence?.computer?.id, snapshot]);
  const [requestRepository, setRequestRepository] = useState<string>();
  const [requestCounts, setRequestCounts] = useState<RepositoryPendingCount>();
  // An unchanged snapshot keeps the older object on screen, so order by the newest revision seen.
  const newestSnapshot = useRef(0);
  const setSnapshot = (next: Snapshot) => {
    if ((next.revision || 0) < newestSnapshot.current) return;
    newestSnapshot.current = next.revision || 0;
    if (next.workspaces.length || next.workReady && !next.restoringWorkspaces) loadedLiveWorkspaces.current = true;
    commitSnapshot(current => current && sameSnapshotContent(current, next) ? current : next);
  };
  const [ready, setReady] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [ui, setUI] = useState<UIState>(readUI);
  const [chatColumn, setChatColumn] = useChatColumn();
  const [errors, setError, updateErrorConnection, updateErrorSnapshot, dismissError, notices] = useWorkbenchError(checkNotificationHealth);
  const [notificationTarget, setNotificationTarget] = useState<HTMLElement | null>(null);
  const setUpdateTarget = useSoftwareUpdates()?.setWorkbenchTarget;
  useLayoutEffect(() => {
    if (!notificationTarget) return;
    setUpdateTarget?.(notificationTarget);
    const host = notificationTarget.parentElement;
    const measure = () => host?.style.setProperty('--notification-height', `${notificationTarget.getBoundingClientRect().height + 24}px`);
    const observer = new ResizeObserver(measure);
    observer.observe(notificationTarget);
    measure();
    return () => { setUpdateTarget?.(null); observer.disconnect(); host?.style.removeProperty('--notification-height'); };
  }, [notificationTarget, setUpdateTarget]);
  useEffect(() => { if (snapshot) updateErrorSnapshot(snapshot); }, [snapshot, updateErrorSnapshot]);
  const [openError, setOpenError] = useState<{ key: string; message: string }>();
  const [editorView, setEditorView] = useState<'files' | 'changes'>('files');
  const [diff, setDiff] = useState<FileDiff>();
  const [compare, setCompare] = useState(false);
  const [filter, setFilter] = useState('');
  const [searchFocus, setSearchFocus] = useState(0);
  const closedTabs = useRef<Record<string, string[]>>({});
  const [quick, setQuick] = useState(false);
  const [quickQuery, setQuickQuery] = useState('');
  const quickInput = useRef<HTMLInputElement>(null);
  const [modal, setModal] = useState<
    { workspaceId: string; refresh: boolean } | 'appearance' | 'devices' | 'accounts' | 'repositories' | null
  >(null);
  const [busy, setBusy] = useState(false);
  const [changingOrchestration, setChangingOrchestration] = useState<string>();
  const [creatingRepository, setCreatingRepository] = useState<string>();
  const [creatingWorkerFor, setCreatingWorkerFor] = useState<string>();
  const creatingWorktree = useRef(false);
  const archivingWorktrees = useRef(new Set<string>());
  const [archiving, setArchiving] = useState<ReadonlySet<string>>(new Set());
  const [fileAction, setFileAction] = useState<FileAction>();
  const [delivery, setDelivery] = useState(false);
  const [announcing, setAnnouncing] = useState(false);
  const [recovery, setRecovery] = useState<{
    workspaceId: string;
    recoveryId: string;
    path: string;
  }>();
  const [location, setLocation] = useState<{
    path: string;
    line: number;
    column: number;
    key: number;
  }>();
  const [position, setPosition] = useState('Ln 1, Col 1');
  const [problemsVisible, setProblemsVisible] = useState(false);
  const [split, setSplit] = useState(false);
  const [splitPath, setSplitPath] = useState<string>();
  const [terminalKind, setTerminalKind] = useState<'shell' | 'run'>('shell');
  const [attachments, setAttachments] = useState<
    Record<string, SelectionContext | undefined>
  >({});
  const [images, setImages] = useState<Record<string, ComposerAttachment[]>>({});
  const [preparingImages, setPreparingImages] = useState<Record<string, boolean>>({});
  const preparing = useRef(new Set<string>());
  const sending = useRef(false);
  const seenMessages = useRef<{ workspaceId?: string; ids: Set<string> }>({ ids: new Set() });
  const [enteringMessages, setEnteringMessages] = useState<Set<string>>(new Set());
  const editingQueue = useRef<string | undefined>(undefined);
  const [editingQueueWorkspace, setEditingQueueWorkspace] = useState<string>();
  const [dropTarget, setDropTarget] = useState<string>();
  useEffect(() => {
    // A missed drop must not navigate Electron away from the workbench.
    const preventFileNavigation = (event: DragEvent) => {
      if (event.dataTransfer?.types.includes('Files')) event.preventDefault();
    };
    window.addEventListener('dragover', preventFileNavigation);
    window.addEventListener('drop', preventFileNavigation);
    return () => {
      window.removeEventListener('dragover', preventFileNavigation);
      window.removeEventListener('drop', preventFileNavigation);
    };
  }, []);
  const buffers = useBuffers();
  const latestUI = useRef(ui);
  const navigationRestored = useRef(false);
  latestUI.current = ui;
  const textarea = useRef<ComposerEditorHandle>(null);
  const chatDock = useRef<HTMLDivElement>(null);
  const [chatDockHeight, setChatDockHeight] = useState(0);
  const followChat = useRef(true);
  const activeWorkspace = useRef<string | undefined>(undefined);
  const diffRequest = useRef(0);
  const sidebarWorkspaces = useMemo(() => {
    const workspaces = ((cached ? savedSnapshot : snapshot)?.workspaces ?? []).filter(item => !computerId || computerOwnsWorkspace(item.id, accountId, computerId));
    const closed = new Set(workspaces.filter(item => ui.closedRepositories.includes(item.id)).map(repositoryId));
    return workspaces.filter(item => !closed.has(repositoryId(item)))
      .map(item => ui.opened.includes(item.id) ? { ...item, opened: true } : item);
  }, [accountId, cached, computerId, savedSnapshot, snapshot, ui.closedRepositories, ui.opened]);
  // A saved view names workspaces the computer has not listed yet. Nothing may ask about them until it has.
  // The first list arrives with the computer's own selection. Hold the saved one until restore has applied it.
  const [selectionRestored, setSelectionRestored] = useState(false);
  const restoringSelection = !selectionRestored && sidebarWorkspaces.some(item => item.id === ui.activeWorkspace);
  const selectedWorkspace = cached || restoringSelection ? ui.activeWorkspace ?? savedSnapshot?.activeId : snapshot?.activeId;
  const ws = sidebarWorkspaces.find(w => w.id === selectedWorkspace) || sidebarWorkspaces.find(w => w.opened !== false);
  const wsId = ws?.id;
  const fast = useComposerFast(active && !cached ? ws : undefined, sidebarWorkspaces);
  const accountBlocked = !!ws?.exclusiveAccount && ws.exclusiveAccount.state !== 'ready';
  const canCompose = !accountBlocked && ((!away && !!ws?.canSend) || (!cached && !!ws?.canQueue));
  const desktopNavigation = ready && snapshot?.desktopNavigation?.accountId === accountId
    ? JSON.stringify({ ...snapshot.desktopNavigation, openRepos: orderedIds([...new Set(sidebarWorkspaces
      .filter(item => item.repoId && (item.opened !== false || item.id === wsId))
      .map(item => item.repoId!))], ui.repositoryOrder).slice(0, DESKTOP_NAVIGATION_REPO_LIMIT) })
    : undefined;
  useEffect(() => {
    if (desktopNavigation) void api.request('publishDesktopNavigation', JSON.parse(desktopNavigation)).catch(() => {});
  }, [desktopNavigation]);
  const settingsTarget = modal && typeof modal === 'object' ? modal : undefined;
  const settingsWorkspace = sidebarWorkspaces.find(item => item.id === settingsTarget?.workspaceId);
  const decisions = useDecisions(accountId, wsId, ws?.messages, wsId ? ui.drafts[wsId] || '' : '');
  const activityKey = `${wsId ?? ''}:${ws?.conversationRevision ?? '0'}`;
  const { view, setView, activityReady, watchActivity, automaticActivity } = useExplorerView(activityKey, ui.right && active);
  const shellDraft = !!wsId && (ui.drafts[wsId] || '').trimStart().startsWith('!');
  const worktreeActivity = ws && (archiving.has(ws.id) ? 'Archiving worktree…' : ws.lifecycle?.state === 'running' ? ws.lifecycle.message : ws.preparing ? 'Preparing worktree…' : undefined);
  const unlisted = 'Waiting for your computer to list this workspace.';
  const unavailableTools = away ? (reconnecting ? 'Connect to your computer to use files, Git and terminals.' : '')
    : cached ? unlisted
    : ws?.preparing ? 'Files will be available when worktree setup finishes.'
    : 'Update Lucidity on your paired computer to use files, Git and terminals.';
  const { files, directories, addFolder, setFiles, truncated, changes, fileStatus, fileError, gitStatus, gitError, refreshing, refresh } = useWorkspaceFiles(wsId, !!ws?.toolsAvailable, ui.right || quick);
  activeWorkspace.current = wsId;
  const problems = useProblems(wsId);
  const selected = wsId ? ui.selected[wsId] : undefined;
  const content = wsId && (selected || diff) ? ui.content[wsId] || 'conversation' : 'conversation';
  const reviewReceipt = workspaceReviewReceipt(ws);
  useEffect(() => {
    if (!wsId || !reviewReceipt || !active || content !== 'conversation' || modal || quick) return;
    const acknowledge = () => {
      if (document.hidden || !document.hasFocus()) return;
      setUI(current => current.reviewedWorktreeRuns[wsId] === reviewReceipt ? current : {
        ...current, reviewedWorktreeRuns: { ...current.reviewedWorktreeRuns, [wsId]: reviewReceipt },
      });
    };
    acknowledge();
    window.addEventListener('focus', acknowledge);
    document.addEventListener('visibilitychange', acknowledge);
    return () => {
      window.removeEventListener('focus', acknowledge);
      document.removeEventListener('visibilitychange', acknowledge);
    };
  }, [wsId, reviewReceipt, active, content, modal, quick]);
  const liveActivity = ws && content === 'conversation' ? liveTranscriptActivity(ws.messages) : undefined;
  const inlineLiveActivity = liveActivity?.inline && !worktreeActivity && !ws?.preparationError;
  const liveStatus = liveActivity && <ChatActivity key={`${wsId}:${liveActivity.message.id}`}
    startedAt={liveActivity.message.startedAt} compacting={liveActivity.message.compacting}
    retrying={liveActivity.message.retrying} tools={liveActivity.message.tools || []} waitingOnJob={liveActivity.message.waitingOnJob}
    hasText={!!liveActivity.message.text} paused={ws?.status === 'needs-approval'} />;
  const olderRequest = useRef<{ scope: string } | undefined>(undefined);
  const loadEarlier = (): boolean => {
    if (!ws?.nextBefore || ws.olderHistoryStatus === 'loading' || !active || content !== 'conversation' || away) return false;
    const scope = JSON.stringify([ws.id, ws.conversationRevision]);
    if (olderRequest.current?.scope === scope) return false;
    const request = { scope };
    olderRequest.current = request;
    chatScroll.holdEarlierPosition();
    void act(async () => {
      try { setSnapshot(await api.request('olderHistory', { workspaceId: ws.id })); }
      finally { if (olderRequest.current === request) olderRequest.current = undefined; }
    });
    return true;
  };
  const autoEarlier = () => !ws?.historyGapBefore && ws?.olderHistoryStatus === 'ready' && loadEarlier();
  const chatScroll = useChatScroll(wsId, active && content === 'conversation', followChat, chatDock, cacheKey,
    { request: autoEarlier, pending: () => !!olderRequest.current, revision: ws?.conversationRevision });
  const findScope = active && ws && content === 'conversation' ? JSON.stringify([accountId, computerId, activityKey]) : undefined;
  const find = useConversationFind(findScope);
  const olderLoading = ws?.olderHistoryStatus === 'loading';
  const olderFailed = ws?.olderHistoryStatus === 'error';
  const olderControl = (gap: boolean) => <div key="history-page-control" className="history-page-control">
    {olderLoading ? <span role="status">Loading {gap ? 'missing' : 'earlier'} messages…</span> :
      <button type="button" className="text-button" disabled={away} onClick={loadEarlier}>
        {away ? 'Connect to load' : olderFailed ? 'Retry' : 'Load'} {gap ? 'missing' : 'earlier'} messages
      </button>}
  </div>;
  const buffer =
    wsId && selected ? getBuffer(bufferKey(wsId, selected)) : undefined;
  const tabs = wsId ? ui.tabs[wsId] || [] : [];
  const splitBuffer =
    wsId && splitPath ? getBuffer(bufferKey(wsId, splitPath)) : buffer;
  const attachment = wsId ? attachments[wsId] : undefined;
  const working = ws?.status === 'running' || ws?.status === 'needs-approval';
  const needsAttention = ws?.status === 'needs-approval' || ws?.status === 'failed';
  const changeGroups = useMemo(() => [
    { label: 'Uncommitted', committed: false, files: changes?.files ?? [] },
    { label: 'Committed', committed: true, files: changes?.committed?.files ?? [] },
  ].filter(group => group.files.length), [changes]);
  const changed = useMemo(
    () => new Set(changeGroups.flatMap(group => group.files.map(file => file.path))),
    [changeGroups],
  );
  const filtered = useMemo(
    () => files.filter((f) => f.toLowerCase().includes(filter.toLowerCase())),
    [files, filter],
  );
  const tree = useMemo(() => treeFor(filtered, directories.filter(path => path.toLowerCase().includes(filter.toLowerCase()))), [filtered, directories, filter]);
  const updateUI = (patch: Partial<UIState>) =>
    setUI((current) => ({ ...current, ...patch }));
  function showConversation() {
    if (wsId)
      setUI((current) => ({
        ...current,
        content: { ...current.content, [wsId]: 'conversation' },
      }));
  }
  async function act<T>(action: () => Promise<T>): Promise<T | undefined> {
    try {
      return await action();
    } catch (cause) {
      setError(errorText(cause));
    }
  }

  useEffect(() => {
    if (!api) {
      setError(
        'Open Lucidity Build through the desktop app to access your paired computer.',
      );
      return;
    }
    let windowStateChanged = false;
    let connectionChanged = false;
    let active = true;
    const unsubscribe = api.subscribe((event) => {
      if (event.type === 'windowState') { windowStateChanged = true; setFullscreen(event.fullscreen); }
      if (event.type === 'connection') {
        connectionChanged = true;
        updateErrorConnection(event.connection);
        if (event.connection.auth !== 'signed-in') { clearFileResources(); activityOverviews.clear(); }
      }
      if (event.type === 'snapshot') setSnapshot(event.snapshot);
      if (event.type === 'hostError') setError(event.message, event.workspaceId, { background: true, code: event.code, settled: event.settled });
      if (event.type === 'prepareClose')
        void (async () => {
          try {
            localStorage.setItem('workbench', JSON.stringify(latestUI.current));
            flushPersonalDrafts();
            await flushBuffers();
            await api.request('confirmClose', { saved: true });
          } catch {
            setError(
              'Could not preserve drafts. Save your files or free disk space before closing.',
            );
            await api.request('confirmClose', { saved: false });
          }
        })();
    });
    void api.request('connection', undefined).then(connection => {
      if (active && !connectionChanged) updateErrorConnection(connection);
    }).catch(() => {});
    void api.request('windowState', undefined).then(state => {
      if (!windowStateChanged) setFullscreen(state.fullscreen);
    }).catch(() => {});
    void act(async () => {
      await initializeBuffers(setError);
      const state = await api.request('snapshot', undefined);
      setSnapshot(state);
      setReady(true);
    });
    return () => { active = false; windowStateChanged = true; unsubscribe(); };
  }, []);
  useEffect(() => {
    if (!ready || !snapshot?.workspaces.length) return;
    // The computer selects before it reads history, so stop holding as soon as it agrees.
    if (snapshot.activeId === latestUI.current.activeWorkspace) setSelectionRestored(true);
    if (navigationRestored.current) return;
    navigationRestored.current = true;
    const previous = snapshot.workspaces.find(item => item.id === latestUI.current.activeWorkspace);
    if (previous && previous.id !== snapshot.activeId) void activateWorkspace(previous).finally(() => setSelectionRestored(true));
    else setSelectionRestored(true);
  }, [ready, snapshot]);
  useEffect(() => {
    try {
      localStorage.setItem('workbench', JSON.stringify(ui));
    } catch {
      setError(
        'Could not preserve the chat draft. Save or copy it before closing the app.',
      );
    }
  }, [ui]);
  useEffect(() => {
    setFileAction(undefined);
    setSplitPath(undefined);
    setDelivery(false);
    setModal((current) => current && typeof current === 'object' && !current.refresh ? null : current);
    setDiff(undefined);
    setEditorView('files');
    setFilter('');
    setCompare(false);
  }, [wsId, ws?.toolsAvailable]);
  useEffect(() => {
    if (!wsId || !ws?.toolsAvailable || content !== 'editor') return;
    const paths = new Set([selected, split ? splitPath : undefined].filter((path): path is string => !!path));
    const refresh = () => { if (!document.hidden) void refreshBuffers(wsId, paths); };
    refresh();
    const timer = setInterval(refresh, 10_000);
    document.addEventListener('visibilitychange', refresh);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
  }, [wsId, ws?.toolsAvailable, content, selected, split, splitPath]);
  useEffect(() => {
    if (!wsId || !selected || !ready || !ws?.toolsAvailable || isImage(selected)) return;
    let stale = false;
    setOpenError(undefined);
    void openBuffer(wsId, selected).catch(cause => {
      if (!stale) setOpenError({ key: bufferKey(wsId, selected), message: errorText(cause) });
    });
    return () => { stale = true; };
  }, [wsId, selected, ready, ws?.toolsAvailable]);
  useLayoutEffect(() => {
    const dock = chatDock.current;
    if (!dock) return;
    const measure = () => {
      if (dock.offsetHeight) setChatDockHeight(dock.offsetHeight);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(dock);
    return () => observer.disconnect();
  }, [wsId]);
  useLayoutEffect(() => {
    const previous = seenMessages.current;
    const visible = active && content === 'conversation' && !ws?.historyLoading;
    const messages = ws?.messages ?? [];
    seenMessages.current = { workspaceId: visible ? wsId : undefined, ids: new Set(messages.map(message => message.id)) };
    if (!visible || previous.workspaceId !== wsId) {
      setEnteringMessages(current => current.size ? new Set() : current);
      return;
    }
    // Older pages and reopened history must not play an entrance animation.
    const added = messages.filter(message => message.role === 'user' && !previous.ids.has(message.id)
      && message.at !== undefined && Math.abs(Date.now() - message.at) < 10_000);
    if (added.length) setEnteringMessages(current => new Set([...current, ...added.map(message => message.id)]));
  }, [wsId, ws?.messages, ws?.historyLoading, content, active]);
  useEffect(() => {
    if (!enteringMessages.size) return;
    // Reduced Motion disables animationend too; always clear the transient class.
    const timer = setTimeout(() => setEnteringMessages(new Set()), 400);
    return () => clearTimeout(timer);
  }, [enteringMessages]);
  useDesktopCommands(command => {
    if (command === 'settings') { setModal('appearance'); return true; }
    if (command === 'openRepository') { activateCode.current?.(); void openRepo(); return true; }
    if (!active) return false;
    switch (command) {
      case 'quickOpen':
        setQuick(true); setQuickQuery(''); quickInput.current?.focus(); break;
      case 'find':
        if (document.activeElement?.closest('.xterm')) break;
        if (content === 'editor') findInCodeEditor();
        else if (ws) find.show();
        break;
      case 'search':
        setView('search'); setUI(current => ({ ...current, right: true }));
        setSearchFocus(value => value + 1); break;
      case 'save':
        if (content === 'editor' && editorView === 'files' && buffer && ws?.writable && ws.toolsAvailable)
          void act(() => saveBuffer((focusedBuffer() || buffer).key));
        break;
      case 'closeTab':
        if (content !== 'editor') break; // The conversation is the workspace's pinned home.
        if (editorView === 'changes') {
          closeChanges();
        } else if (selected) closeTab(selected);
        break;
      case 'reopenTab': {
        const file = wsId && closedTabs.current[wsId]?.pop();
        if (file) openFile(file);
        break;
      }
      case 'nextTab': case 'previousTab': {
        const fileOffset = diff ? 2 : 1;
        const count = fileOffset + tabs.length;
        const index = content === 'conversation' ? 0 : editorView === 'changes' ? 1 : fileOffset + tabs.indexOf(selected || '');
        const next = (index + (command === 'nextTab' ? 1 : count - 1)) % count;
        if (next === 0) showConversation();
        else if (diff && next === 1) {
          setEditorView('changes');
          if (wsId) setUI(current => ({ ...current, content: { ...current.content, [wsId]: 'editor' } }));
        } else openFile(tabs[next - fileOffset]);
        break;
      }
      case 'toggleTerminal': setUI(current => ({ ...current, terminal: !current.terminal })); break;
      case 'toggleSidebar': setUI(current => ({ ...current, left: !current.left })); break;
      case 'toggleInspector': setUI(current => ({ ...current, right: !current.right })); break;
      default: return false;
    }
    return true;
  });
  useEffect(() => {
    if (!wsId || editorView !== 'changes' || !diff) return;
    let stale = false;
    const timer = setInterval(() => {
      if (document.hidden) return;
      void api
        .request('diff', { workspaceId: wsId, path: diff.path, committed: diff.committed })
        .then((next) => {
          if (!stale)
            setDiff((current) =>
              current?.before === next.before && current.after === next.after
                ? current
                : next,
            );
        })
        .catch(() => {});
    }, 10_000);
    return () => {
      stale = true;
      clearInterval(timer);
    };
  }, [wsId, editorView, diff?.path, diff?.committed]);
  const openFile = useCallback((file: string) => {
    if (!wsId) return;
    closedTabs.current[wsId] = (closedTabs.current[wsId] || []).filter(path => path !== file);
    setUI((current) => ({
      ...current,
      tabs: {
        ...current.tabs,
        [wsId]: [...new Set([...(current.tabs[wsId] || []), file])],
      },
      selected: { ...current.selected, [wsId]: file },
      content: { ...current.content, [wsId]: 'editor' },
    }));
    setEditorView('files');
    setCompare(false);
    setQuick(false);
  }, [wsId]);
  const openMessageFile = useCallback((path: string, line?: number, column?: number) => {
    openFile(path);
    setLocation(line ? { path, line, column: column ?? 1, key: Date.now() } : undefined);
  }, [openFile]);
  // A task identifier resolves through the signed-in API. Only the latest click may navigate, and
  // switching account, computer, conversation or mode drops a slow answer instead of following it.
  const taskReferenceRequest = useRef(0);
  useLayoutEffect(() => () => { taskReferenceRequest.current++; }, [accountId, computerId, wsId, active]);
  // The shell passes a new onOpenTask on every render. A stable handler keeps transcripts memoized.
  const openTaskRef = useRef(onOpenTask);
  useLayoutEffect(() => { openTaskRef.current = onOpenTask; }, [onOpenTask]);
  const openTaskReference = useCallback((identifier: string) => {
    const request = ++taskReferenceRequest.current;
    api.request('taskResolve', { identifier }).then(task => {
      if (request === taskReferenceRequest.current) openTaskRef.current?.(task.id);
    }, cause => {
      if (request === taskReferenceRequest.current) setError(errorText(cause));
    });
  }, [setError]);
  function closeChanges() {
    setDiff(undefined);
    if (editorView === 'changes') {
      setEditorView('files');
      if (!selected) showConversation();
    }
  }
  function closeTab(file: string) {
    if (!wsId || !tabs.includes(file)) return;
    closedTabs.current[wsId] = [...(closedTabs.current[wsId] || []).filter(path => path !== file), file].slice(-20);
    closeBuffer(bufferKey(wsId, file));
    setUI((current) => {
      const remaining = (current.tabs[wsId] || []).filter((f) => f !== file);
      return {
        ...current,
        tabs: { ...current.tabs, [wsId]: remaining },
        content: {
          ...current.content,
          [wsId]:
            !remaining.length && editorView !== 'changes'
              ? 'conversation'
              : current.content[wsId],
        },
        selected: {
          ...current.selected,
          [wsId]:
            current.selected[wsId] === file
              ? remaining.at(-1) || ''
              : current.selected[wsId],
        },
      };
    });
  }
  async function openRepo() {
    if (away) return;
    setModal('repositories');
    const state = await act(() => api.request('chooseRepository', undefined));
    if (state) setSnapshot(state);
  }
  async function activateWorkspace(item: Workspace) {
    if (cached) { setUI(current => ({ ...current, activeWorkspace: item.id })); return true; }
    const state = await act(() => api.request('activate', { workspaceId: item.id }));
    if (!state) return false;
    setSnapshot(state);
    setUI(current => ({ ...current, activeWorkspace: item.id,
      closedRepositories: current.closedRepositories.filter(id => !snapshot?.workspaces.some(workspace => workspace.id === id && repositoryId(workspace) === repositoryId(item))),
      opened: [...new Set([...current.opened, item.id])],
      collapsedRepos: { ...current.collapsedRepos, [repositoryId(item)]: false } }));
    return true;
  }
  async function openAgentWorkspace(item: Workspace) {
    if (!await activateWorkspace(item)) return;
    setUI(current => ({ ...current, content: { ...current.content, [item.id]: 'conversation' } }));
    onActivateCode?.();
  }
  async function closeRepository(item: Workspace) {
    await act(async () => {
      await flushBuffers();
      const repo = repositoryId(item);
      const next = sidebarWorkspaces.find(workspace => repositoryId(workspace) !== repo && workspace.opened !== false);
      setUI(current => ({ ...current,
        closedRepositories: [...new Set([...current.closedRepositories, item.id])],
        ...(ws && repositoryId(ws) === repo ? { activeWorkspace: next?.id } : {}),
      }));
      if (ws && repositoryId(ws) === repo && next) await activateWorkspace(next);
    });
  }
  async function archiveWorkspace(item: Workspace) {
    if (archivingWorktrees.current.has(item.id)) return;
    if (buffers.some(buffer => buffer.workspaceId === item.id && dirty(buffer))) {
      setError('Save or discard this worktree’s file edits before archiving.');
      return;
    }
    archivingWorktrees.current.add(item.id);
    setArchiving(new Set(archivingWorktrees.current));
    try {
      await act(async () => {
        await flushBuffers();
        const state = await api.request('archiveWorkspace', { workspaceId: item.id });
        setSnapshot(state);
        if (!state.workspaces.some(workspace => workspace.id === item.id)) {
          setUI(current => ({ ...current, opened: current.opened.filter(id => id !== item.id),
            ...(current.activeWorkspace === item.id ? { activeWorkspace: state.activeId } : {}),
          }));
        }
      });
    } finally {
      archivingWorktrees.current.delete(item.id);
      setArchiving(new Set(archivingWorktrees.current));
    }
  }
  async function createWorktree(item: Workspace, asOrchestrator = false, role?: NewRole) {
    if (away) return;
    if (creatingWorktree.current) return;
    creatingWorktree.current = true;
    setCreatingRepository(repositoryId(item));
    if (role === 'worker') setCreatingWorkerFor(item.id);
    try {
      await act(async () => {
        const state = await api.request('newTask', { workspaceId: item.id, ...(asOrchestrator && { asOrchestrator }), ...(role && { role }) });
        setSnapshot(state);
        setUI(current => ({ ...current, activeWorkspace: state.activeId,
          collapsedRepos: { ...current.collapsedRepos, [repositoryId(item)]: false } }));
        requestAnimationFrame(() => {
          if (activeWorkspace.current === state.activeId) textarea.current?.focus();
        });
      });
    } finally {
      creatingWorktree.current = false;
      setCreatingRepository(undefined);
      setCreatingWorkerFor(undefined);
    }
  }
  async function selectDiff(file: string, committed: boolean) {
    if (!wsId) return;
    const id = wsId;
    const request = ++diffRequest.current;
    const result = await act(() =>
      api.request('diff', { workspaceId: id, path: file, committed }),
    );
    if (
      result &&
      request === diffRequest.current &&
      id === activeWorkspace.current
    ) {
      setDiff(result);
      setEditorView('changes');
      setUI((current) => ({
        ...current,
        content: { ...current.content, [id]: 'editor' },
      }));
    }
  }
  async function finishComposerFile(workspaceId: string, item: ComposerPendingFile) {
    const document = await uploadComposerFile(item.file, command => api.request('stageDocument', { workspaceId, command }), item.staged);
    return { ...document, id: item.id, kind: item.kind, offset: item.offset };
  }
  async function attachFiles(files: File[]) {
    if (!wsId || !files.length) return;
    const id = wsId;
    if (sending.current || editingQueue.current === id || preparing.current.has(id)) {
      setError('Wait for the current attachment or message to finish, then attach your files again.');
      return;
    }
    if ((images[id]?.length ?? 0) + files.length > MAX_COMPOSER_IMAGES) {
      setError(`Attach up to ${MAX_COMPOSER_IMAGES} files and images per message.`);
      return;
    }
    preparing.current.add(id);
    const listed = !cached;
    setPreparingImages(current => ({ ...current, [id]: true }));
    const prepared: ComposerAttachment[] = [];
    try {
      // Decode sequentially to avoid holding several full-resolution screenshots at once.
      for (const file of files) {
        if (isComposerImage(file)) prepared.push(await prepareComposerImage(file));
        else {
          const pending = pendingComposerFile(file);
          // Send uploads anything still pending.
          try { prepared.push(listed ? await finishComposerFile(id, pending) : pending); }
          catch (cause) {
            prepared.push(pending);
            setError(errorText(cause), id);
          }
        }
      }
      const photos = prepared.filter((item): item is ComposerImage => !isComposerDocument(item));
      if (listed && photos.length) void api.request('prepareImages', { workspaceId: id, images: photos }).catch(() => {
        // Keep original bytes in the composer; Send can use the ordinary delivery path.
      });
    } catch (cause) { setError(errorText(cause), id); }
    finally {
      if (prepared.length)
        setImages(current => ({ ...current, [id]: [...(current[id] ?? []), ...prepared] }));
      preparing.current.delete(id);
      setPreparingImages(current => ({ ...current, [id]: false }));
    }
  }
  async function changeOrchestrationMode(mode: 'direct' | 'orchestrator') {
    if (!wsId || away || cached || busy || changingOrchestration || !ws.canChangeOrchestration) return;
    setChangingOrchestration(wsId);
    try {
      await act(async () => setSnapshot(await api.request('setOrchestrationMode', { workspaceId: wsId, mode })));
    } finally {
      setChangingOrchestration(undefined);
    }
  }
  async function send(steer = false) {
    const submittedAt = rendererCodeTrace.now();
    if (!wsId || busy || sending.current || changingOrchestration === wsId || editingQueue.current === wsId || preparing.current.has(wsId) || !canCompose) return;
    const id = wsId;
    const draft = ui.drafts[id] || '';
    const tag = ui.messageTags[id];
    const tagAvailability = ws.messageReplyAvailability ?? 'checking';
    if (tag && tagAvailability !== 'available') { setError(messageReplyNotice[tagAvailability]); return; }
    if (tag && !tag.source) { setError('Wait for the tagged message to load, or remove it.'); return; }
    if (tag && /^[!/]/.test(draft.trimStart())) {
      setError('Remove the tagged message before running a command.'); return;
    }
    const attached = attachments[id];
    let attachedItems = images[id] ?? [];
    const attachedImages = attachedItems.filter((item): item is ComposerImage => !isComposerDocument(item));
    const attachedFiles = attachedItems.filter(isComposerDocument);
    if (!draft.trim() && !attachedImages.length && !attachedFiles.length) return;
    const shellCommand = draft.trimStart().startsWith('!') ? draft.trimStart().slice(1).trim() : undefined;
    if (shellCommand !== undefined) {
      if (!ws.canSend) { setError('Commands need your computer. Your draft is kept.'); return; }
      if (!shellCommand) { setError('Type a shell command after !.'); return; }
      if (shellCommand.length > 10000) { setError('Shell commands must fit in 10,000 characters.'); return; }
      if (attached || attachedImages.length || attachedFiles.length) { setError('Remove attachments before running a shell command.'); return; }
      if (!ws.shellCommandsAvailable) { setError('Update Lucidity on your paired computer to run !commands.'); return; }
    }
    const text = attached
      ? `${draft}\n\nAttached selection from ${attached.path}:${attached.start}-${attached.end} (disk version ${attached.version}; selection may include unsaved edits):\n\n\`\`\`\n${attached.text}\n\`\`\``
      : draft;
    // A failed send restores `text`, so the card line is never added twice.
    const outgoing = decisions.asking && shellCommand === undefined ? aboutDecision(decisions.asking.item.title, text) : text;
    let sentText = outgoing;
    const sentFiles = [...attachedFiles];
    if (shellCommand === undefined && outgoing.length > INLINE_TEXT_LIMIT) {
      if (outgoing.trimStart().startsWith('/')) { setError('Slash commands must fit in 8,000 characters. Send long text as a normal message.'); return; }
      if (sentFiles.length + attachedImages.length >= MAX_COMPOSER_IMAGES) {
        setError('Long text needs an attachment slot. Remove one attachment and send again.'); return;
      }
      try { sentFiles.push(pastedTextFile(outgoing)); }
      catch (cause) { setError(errorText(cause)); return; }
      sentText = LONG_MESSAGE;
    }
    sending.current = true;
    setBusy(true);
    const restoreCard = decisions.tuck();
    // The workbench publishes the pending turn before the computer acknowledges it.
    // Move this draft out of the editor now; keep the captured payload for rollback.
    setUI(current => ({ ...current, drafts: { ...current.drafts, [id]: '' },
      messageTags: { ...current.messageTags, [id]: undefined } }));
    setAttachments(current => ({ ...current, [id]: undefined }));
    setImages(current => ({ ...current, [id]: [] }));
    const state = await act(async () => {
      if (shellCommand !== undefined) return api.request('shellStart', { workspaceId: id, command: shellCommand });
      const uploadedFiles: import('./composerFiles').ComposerUploadedFile[] = [];
      for (const file of sentFiles) {
        if ('file' in file) {
          const ready = await finishComposerFile(id, file);
          uploadedFiles.push(ready);
          attachedItems = attachedItems.map(item => item.id === ready.id ? ready : item);
        } else if (isUploadedDocument(file)) uploadedFiles.push(file);
      }
      const input = { workspaceId: id, text: sentText, replyTo: tag?.source, ...fast.input,
        files: sentFiles.filter(isInlineDocument).map(({ name, mediaType, dataBase64 }) => ({ name, mediaType, dataBase64 })),
        uploadedFiles,
        images: attachedImages.map(({ name, mediaType, dataBase64 }) => ({ name, mediaType, dataBase64 })) };
      // A computer that is away has no turn to steer.
      if (steer && !tag && ws.canSend) return api.request('steer', { ...input, queueIfUnavailable: !ws.exclusiveAccount });
      const result = await api.request('send', input);
      if (submittedAt !== undefined && result.tracedRequestId)
        rendererCodeTrace.first(result.tracedRequestId, 'submit', submittedAt);
      return result;
    });
    if (state) {
      setSnapshot(state);
    } else {
      restoreCard();
      setUI(current => {
        const newerDraft = current.drafts[id] || '';
        return { ...current, messageTags: { ...current.messageTags, [id]: tag ?? current.messageTags[id] }, drafts: { ...current.drafts,
          [id]: text + (text && newerDraft ? '\n\n' : '') + newerDraft } };
      });
      // Restore selection context as text so a newly attached selection is not lost.
      setImages(current => ({ ...current, [id]: [
        ...attachedItems,
        ...(current[id] ?? []).filter(image => !attachedItems.some(sent => sent.id === image.id))
          .map(image => ({ ...image, offset: (text ? text.length + 2 : 0) + (image.offset ?? 0) })),
      ] }));
    }
    sending.current = false;
    setBusy(false);
  }
  /** The card's Send: a normal message that leaves the draft and its attachments alone. */
  async function deliverDecisions(workspaceId: string, report: string) {
    if (sending.current) throw new Error('Another message is still being sent.');
    const file = report.length > INLINE_TEXT_LIMIT ? pastedTextFile(report) : undefined;
    sending.current = true;
    setBusy(true);
    try {
      setSnapshot(await api.request('send', { workspaceId, text: file ? LONG_MESSAGE : report,
        files: file ? [{ name: file.name, mediaType: file.mediaType, dataBase64: file.dataBase64 }] : [] }));
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }
  async function sendDecisions() {
    const set = decisions.set, id = wsId;
    if (!set || !id || !canCompose) return;
    if (!await decisions.store.send(set, report => deliverDecisions(id, report))) return;
    decisions.sent(id, set.id);
    // The pressed button leaves with the card.
    if (activeWorkspace.current === id && document.activeElement === document.body) textarea.current?.focus();
  }
  const approval = snapshot?.approvals.find((a) => a.workspaceId === wsId);
  const recovered = buffers.filter(
    (b) => b.workspaceId === wsId && dirty(b) && !tabs.includes(b.path),
  );
  const compareDiff: FileDiff | undefined =
    compare && buffer?.conflict
      ? {
          path: buffer.path,
          before: buffer.conflict.text,
          after: buffer.text,
          base: 'Current disk',
        }
      : undefined;

  const sidebar = useStableHandlers({
    onReorder: (repo: string | undefined, ids: string[]) => setUI(current => repo === undefined
      ? { ...current, repositoryOrder: [...ids, ...current.repositoryOrder.filter(id => !ids.includes(id))] }
      : { ...current, worktreeOrder: { ...current.worktreeOrder, [repo]: [...ids, ...(current.worktreeOrder[repo] || []).filter(id => !ids.includes(id))] } }),
    onToggle: (repo: string) => setUI(current => ({ ...current, collapsedRepos: { ...current.collapsedRepos, [repo]: !current.collapsedRepos[repo] } })),
    onSelect: (item: Workspace) => void activateWorkspace(item),
    onClose: (item: Workspace) => void closeRepository(item),
    onArchive: (item: Workspace) => void archiveWorkspace(item),
    onSettings: (item: Workspace) => setModal({ workspaceId: item.id, refresh: item.id !== wsId }),
    onNew: (item: Workspace, role: NewRole) => void createWorktree(item, false, role),
    onBrowse: () => void openRepo(),
    onAnnounce: () => setAnnouncing(true),
  });
  const sidebarControls = <>
    <IconButton label="Toggle worktrees · ⌘B" onClick={() => updateUI({ left: !ui.left })}>
      {ui.left ? <PanelLeftClose size={17} /> : <PanelLeftOpen size={17} />}
    </IconButton>
    <IconButton label="Toggle files · ⌘⌥B" onClick={() => updateUI({ right: !ui.right })}>
      {ui.right ? <PanelRightClose size={17} /> : <PanelRightOpen size={17} />}
    </IconButton>
  </>;

  return (
    <div
      style={
        {
          '--sidebar-width': `${ui.sidebarWidth}px`,
          '--explorer-width': `${ui.explorerWidth}px`,
          '--terminal-height': `${ui.terminalHeight}px`,
        } as React.CSSProperties
      }
      className={`workbench ${api?.platform === 'darwin' ? 'mac' : api?.platform === 'win32' ? 'windows' : ''} ${fullscreen ? 'fullscreen' : ''} ${ui.left ? '' : 'sidebar-collapsed'}`}
    >
      <header className="titlebar">
        <div className="titlebar-sidebar">
          {modeSwitcher?.(() => setModal('appearance')) ?? <div className="brand" role="img" aria-label="Lucidity Build" title="Lucidity Build"><BrandMark size={14} /></div>}
        </div>
        <div className="window-actions">
          {active && ws && needsAttention && <span className={`status-label ${ws.status}`} title={statusLabel[ws.status]}><span className={`workspace-dot ${ws.status}`} /><span>{statusLabel[ws.status]}</span></span>}
          <MemoryIndicator />
          <AutomationsIndicator />
          <RepositoryRequests workspaces={snapshot?.workspaces ?? []} repository={requestRepository} clearRepository={() => setRequestRepository(undefined)} onPendingChange={setRequestCounts} />
          <DeviceNotifications key={accountId} accountId={accountId} onReview={() => setModal('devices')} />
          <GitHubContributions key={accountId} accountId={accountId} />
          <ConnectionBar key={JSON.stringify([accountId, computerId])} compact reconnecting={away && reconnecting}
            codeContext={active ? { accountId, computerId, workspace: cached ? undefined : ws, reconnecting } : undefined}
            onSettings={() => setModal('devices')} />
          {!active && <IconButton label="Appearance settings" onClick={() => setModal('appearance')}><Settings2 size={16} /></IconButton>}
        </div>
      </header>
      {personalContent}
      <div className="workspace-layout" style={active ? undefined : { display: 'none' }} inert={!active}>
        {ui.left && (
          <aside className="sidebar">
            <RepositorySidebar
              workspaces={sidebarWorkspaces}
              offline={away}
              unlisted={cached}
              restoring={snapshot?.restoringWorkspaces}
              localAccessRefused={snapshot?.localAccessRefused}
              selected={wsId} collapsed={ui.collapsedRepos}
              reviewedWorktreeRuns={ui.reviewedWorktreeRuns}
              repositoryOrder={ui.repositoryOrder} worktreeOrder={ui.worktreeOrder}
              onReorder={sidebar.onReorder}
              onToggle={sidebar.onToggle}
              onSelect={sidebar.onSelect}
              creatingRepository={creatingRepository}
              creatingWorkerFor={creatingWorkerFor}
              archiving={archiving}
              onClose={sidebar.onClose}
              onArchive={sidebar.onArchive}
              onSettings={sidebar.onSettings}
              onNew={sidebar.onNew}
              onBrowse={sidebar.onBrowse}
              onAnnounce={sidebar.onAnnounce}
              onRequests={setRequestRepository}
              requestCounts={requestCounts}
            />
            <footer className="sidebar-footer">
              <ConnectionBar profile onSettings={() => setModal('appearance')} />
            </footer>
          </aside>
        )}
        {ui.left && (
          <ResizeHandle
            direction="horizontal"
            label="Resize sidebar"
            value={ui.sidebarWidth}
            min={180}
            max={330}
            onChange={(sidebarWidth) => updateUI({ sidebarWidth })}
          />
        )}
        <main className="main-area">

          {!ws ? (
            <>
              <div className="editor-toolbar">
                <div className="spacer" />
                <div className="editor-toolbar-actions">{sidebarControls}</div>
              </div>
              <div className="welcome">
                <div className="welcome-mark"><BrandMark size={56} /></div>
                <h2>Pick up where you left off.</h2>
                <p>
                  Open a repository on your paired computer,
                  <br />
                  with the same files and conversation as your phone.
                </p>
                <button
                  className="primary-button"
                  onClick={() => void openRepo()}
                  disabled={!ready}
                >
                  <FolderOpen size={16} />
                  Open repository
                </button>
                <div className="welcome-footnote">
                  Files and commands stay on your paired computer.
                </div>
              </div>
            </>
          ) : (
            <div className="work-area">
              <div className="editor-toolbar">
                <div className="editor-tabs">
                  <button
                    className={`file-tab conversation-tab ${content === 'conversation' ? 'active' : ''}`}
                    aria-pressed={content === 'conversation'}
                    title={`${repositoryName(ws)} / ${worktreeName(ws)} · ${changes?.branch || ws.branch}`}
                    onClick={showConversation}
                  >
                    <span className="conversation-tab-label">
                      <span>{repositoryName(ws)}</span>
                      <span className="conversation-tab-context">
                        <span>{ws.isolated ? ws.shortName || 'Worktree' : 'Main'}</span>
                        {!ws.isolated && (changes?.branch || ws.branch) && <><span aria-hidden="true">·</span><span>{changes?.branch || ws.branch}</span></>}
                      </span>
                    </span>
                    {needsAttention && content !== 'conversation' && <span className={`workspace-dot ${ws.status}`} role="img" aria-label={statusLabel[ws.status]} />}
                  </button>
                  {diff && (
                    <div
                      className={`file-tab ${content === 'editor' && editorView === 'changes' ? 'active' : ''}`}
                    >
                      <button
                        className="tab-select"
                        aria-pressed={
                          content === 'editor' && editorView === 'changes'
                        }
                        onClick={() => {
                          setEditorView('changes');
                          setUI((current) => ({
                            ...current,
                            content: { ...current.content, [ws.id]: 'editor' },
                          }));
                        }}
                      >
                        <GitCompareArrows size={13} /> Working changes
                      </button>
                      <button
                        className="tab-close"
                        aria-label="Close working changes"
                        title="Close tab"
                        onClick={closeChanges}
                      >
                        <X size={12} />
                      </button>
                    </div>
                  )}
                  {tabs.map((file) => {
                    const b = getBuffer(bufferKey(ws.id, file));
                    return (
                      <div
                        className={`file-tab ${content === 'editor' && editorView === 'files' && selected === file ? 'active' : ''}`}
                        title={file}
                        key={file}
                      >
                        <button
                          className="tab-select"
                          onClick={() => openFile(file)}
                        >
                          <span className="file-type">
                            {file.split('.').pop()?.slice(0, 3).toUpperCase()}
                          </span>
                          {file.split('/').pop()}
                          {b && dirty(b) && <i className="modified-dot" />}
                        </button>
                        <button
                          className="tab-close"
                          aria-label={`Close ${file}`}
                          title={
                            b && dirty(b)
                              ? 'Close tab · draft retained'
                              : 'Close tab'
                          }
                          onClick={() => closeTab(file)}
                        >
                          <X size={12} />
                        </button>
                      </div>
                    );
                  })}
                </div>
                <div className="editor-toolbar-actions">
                  <IconButton
                    label="Quick Open · ⌘P"
                    onClick={() => {
                      setQuick(true);
                      setQuickQuery('');
                    }}
                  >
                    <ScanSearch size={17} />
                  </IconButton>
                  {sidebarControls}
                </div>
              </div>
              <div className="editor-column" hidden={content !== 'editor'}>
                <div className="breadcrumbs">
                  <span>{worktreeName(ws)}</span>
                  <ChevronRight size={11} />
                  <span>
                    {editorView === 'changes'
                      ? diff?.path || 'Changes'
                      : selected || 'Files'}
                  </span>
                  <div className="spacer" />
                  {buffer && editorView !== 'changes' && (
                    <>
                      <IconButton
                        label="Split editor"
                        onClick={() => {
                          setSplit(!split);
                          setSplitPath(selected);
                        }}
                        active={split}
                      >
                        <Columns2 size={13} />
                      </IconButton>
                      <IconButton
                        label="Rename file"
                        onClick={() => {
                          if (dirty(buffer))
                            setError('Save this file before renaming it.');
                          else
                            setFileAction({
                              kind: 'rename',
                              path: buffer.path,
                            });
                        }}
                      >
                        <Pencil size={12} />
                      </IconButton>
                      <IconButton
                        label="Delete file"
                        onClick={() => {
                          if (dirty(buffer))
                            setError(
                              'Save or resolve this draft before deleting the file.',
                            );
                          else
                            setFileAction({
                              kind: 'delete',
                              path: buffer.path,
                              version: buffer.version,
                            });
                        }}
                      >
                        <Trash2 size={12} />
                      </IconButton>
                      <button
                        className="text-button"
                        onClick={() => void act(() => saveBuffer(buffer.key))}
                        disabled={!dirty(buffer) || buffer.saving || !ws.toolsAvailable || !ws.writable}
                      >
                        {buffer.saving ? (
                          'Saving…'
                        ) : dirty(buffer) ? (
                          'Save ⌘S'
                        ) : (
                          <>
                            <Check size={12} /> Saved
                          </>
                        )}
                      </button>
                    </>
                  )}
                </div>
                {buffer?.conflict !== undefined && editorView !== 'changes' && (
                  <div className="conflict-banner">
                    <div>
                      <strong>This file changed on disk.</strong>
                      <span>
                        Your draft is preserved
                        {buffer.conflict
                          ? '. Compare before saving.'
                          : '; the file was removed.'}
                      </span>
                    </div>
                    {buffer.conflict && (
                      <button onClick={() => setCompare(!compare)}>
                        {compare ? 'Back to editor' : 'Compare'}
                      </button>
                    )}
                    {compare && buffer.conflict && (
                      <>
                        <button
                          onClick={() => {
                            useDisk(buffer.key);
                            setCompare(false);
                          }}
                        >
                          Use disk
                        </button>
                        <button
                          onClick={() =>
                            void act(async () => {
                              await saveBuffer(buffer.key, true);
                              setCompare(false);
                            })
                          }
                        >
                          Save my version
                        </button>
                      </>
                    )}
                  </div>
                )}
                <div
                  className={`editor-surface ${split && editorView !== 'changes' && !compare && !isImage(selected || '') ? 'split' : ''}`}
                >
                  {editorView === 'changes' ? (
                    diff ? (
                      <DiffEditor diff={diff} />
                    ) : (
                      <div className="editor-empty">
                        <GitCompareArrows size={28} />
                        <h2>
                          {ws.preparing ? 'Preparing worktree…' : !ws.toolsAvailable ? 'File tools need an update.' : !changes ? 'Git status unavailable.' : changed.size
                            ? 'See what changed.'
                            : 'A clean working tree.'}
                        </h2>
                        <p>
                          {!ws.toolsAvailable ? unavailableTools : !changes ? 'Waiting for your paired computer to report changes.' : changed.size
                            ? 'Choose a file in Changes to review its diff.'
                            : 'Your edits and the agent’s changes will appear here.'}
                        </p>
                      </div>
                    )
                  ) : selected && isImage(selected) ? (
                    <ImagePreview key={bufferKey(ws.id, selected)} workspaceId={ws.id} path={selected} available={!!ws.imagePreviewsAvailable} />
                  ) : !buffer && openError?.key === bufferKey(ws.id, selected || '') ? (
                    <div className="editor-empty" role="status"><h2>Cannot open this file.</h2><p>{openError.message}</p></div>
                  ) : compareDiff ? (
                    <DiffEditor diff={compareDiff} />
                  ) : buffer ? (
                    <div className="editor-pane">
                      <CodeEditor
                        buffer={buffer}
                        active={active && content === 'editor' && !quick && !modal}
                        location={
                          location?.path === buffer.path ? location : undefined
                        }
                        onPosition={setPosition}
                        onSelection={(context) => {
                          setAttachments((current) => ({
                            ...current,
                            [ws.id]: context,
                          }));
                          showConversation();
                          setTimeout(() => textarea.current?.focus(), 0);
                        }}
                      />
                    </div>
                  ) : (
                    <div className="editor-empty">
                      <BrandMark size={48} />
                      <h2>{selected ? 'Loading file…' : 'Start with the code.'}</h2>
                      <p>
                        Choose a file, or find one with <kbd>⌘P</kbd>.
                      </p>
                      <button
                        className="quiet-button"
                        onClick={() => {
                          setQuick(true);
                          setQuickQuery('');
                        }}
                      >
                        <Search size={14} />
                        Find a file
                      </button>
                    </div>
                  )}
                  {split && editorView !== 'changes' && !compare && buffer && !isImage(selected || '') && (
                    <div className="editor-pane split-pane">
                      <div className="split-file-heading">
                        <select
                          aria-label="File in second editor"
                          value={splitPath || selected}
                          onChange={(event) => {
                            const file = event.target.value;
                            void act(async () => {
                              await openBuffer(ws.id, file);
                              setSplitPath(file);
                            });
                          }}
                        >
                          {tabs.filter(file => !isImage(file)).map((file) => (
                            <option key={file} value={file}>
                              {file}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="split-code">
                        <CodeEditor
                          buffer={splitBuffer || buffer}
                          active={active && content === 'editor' && !quick && !modal}
                          onPosition={setPosition}
                          onSelection={(context) => {
                            setAttachments((current) => ({
                              ...current,
                              [ws.id]: context,
                            }));
                            showConversation();
                            setTimeout(() => textarea.current?.focus(), 0);
                          }}
                        />
                      </div>
                    </div>
                  )}
                </div>
                <div className="editor-status">
                  <button
                    className="problems-toggle"
                    title="Show Problems"
                    onClick={() => setProblemsVisible(!problemsVisible)}
                  >
                    <CircleAlert size={11} />
                    {problems.length}
                  </button>
                  <GitBranch size={11} />
                  <span>{changes?.branch || ws.branch}</span>
                  <div className="spacer" />
                  <span>
                    {editorView !== 'changes' && buffer
                      ? position
                      : changes?.head.slice(0, 8) || 'No commits'}
                  </span>
                  <span>
                    {buffer && editorView !== 'changes'
                      ? languageFor(buffer.path)
                      : editorView === 'changes' && diff?.committed ? 'Committed' : 'Working tree'}
                  </span>
                  <IconButton
                    label="Toggle terminal · ⌘`"
                    onClick={() => updateUI({ terminal: !ui.terminal })}
                    active={ui.terminal}
                  >
                    <TerminalSquare size={13} />
                  </IconButton>
                </div>
                {problemsVisible && (
                  <Problems
                    workspaceId={ws.id}
                    markers={problems}
                    onClose={() => setProblemsVisible(false)}
                    onOpen={(file, line, column) => {
                      openFile(file);
                      setLocation({
                        path: file,
                        line,
                        column,
                        key: Date.now(),
                      });
                    }}
                  />
                )}
              </div>
              <section
                className="chat-panel"
                aria-label="Conversation"
                hidden={content !== 'conversation'}
                style={chatColumn === undefined ? undefined : { '--chat-column': chatColumnWidth(chatColumn) } as CSSProperties}
              >
                <ChatAurora key={ws.id} variant={archiving.has(ws.id) ? 'archive' : workspaceAurora(ws)} active={active && ready && snapshot?.workReady !== false && content === 'conversation'} />
                <div
                  className={`messages ${!ws.messages.length ? 'is-empty' : ''}`}
                  ref={chatScroll.viewport}
                  tabIndex={0}
                  aria-label="Conversation messages"
                  style={{ overflowAnchor: chatScroll.readingHistory && !chatScroll.anchoring ? 'auto' : 'none' }}
                >
                  <div ref={chatScroll.body} className="messages-body" style={{ paddingBottom: chatDockHeight + 24 }}>
                    {ws.nextBefore && !ws.historyGapBefore && (chatScroll.shortHistory || olderLoading || olderFailed || away) && olderControl(false)}
                    {!ws.messages.length && (
                      <div className="chat-empty">
                        <BrandMark size={66} />
                        <p role="status">{worktreeActivity || ws.preparationError || (ws.historyLoading ? 'Loading your conversation…' : 'Ask a question or describe a change.')}</p>
                      </div>
                    )}
                    {ws.messages.flatMap((message) => {
                      const people = messageMentionPeople(message, accountMe);
                      const peopleJson = people.length ? JSON.stringify(people) : undefined;
                      return message.shell ? (
                      <ShellCommandCard key={`${ws.id}:${message.id}`} command={message.shell} writable={!!ws.canStopShell}
                        onStop={async () => { const state = await act(() => api.request('shellStop', { workspaceId: ws.id, id: message.shell!.id })); if (state) setSnapshot(state); }} />
                    ) : [
                      message.id === ws.historyGapBefore && olderControl(true),
                      <article
                        key={`${ws.id}:${message.id}`}
                        data-message-id={message.id}
                        className={`message ${message.role}${message.agentHandoff || message.agentReport ? ' agent-handoff' : ''}${message.live && message.role === 'assistant' ? ' message-streaming' : ''}${enteringMessages.has(message.id) ? ' message-entering' : ''}`}
                        aria-label={message.agentReport ? message.agentReport.label : message.agentHandoff ? agentMessageLabel(message.agentHandoff, message.steered) : message.role === 'user' ? 'Your prompt' : message.role === 'notice' ? 'Conversation notice' : `${message.provider === 'claude' ? 'Claude' : message.provider === 'codex' ? 'Codex' : 'Agent'} response`}
                      >
                        {message.replyTo && <MessageReference workspaceId={ws.id} source={message.replyTo} />}
                        {message.agentReport && <AgentReportLabel label={message.agentReport.label} at={message.at} />}
                        {message.agentHandoff && <AgentMessageLabel agentOnly at={message.at} handoff={message.agentHandoff} steered={message.steered} workspaces={snapshot?.workspaces}
                          onOpenWorkspace={item => void openAgentWorkspace(item)} />}
                        {!!message.attachments?.length && message.attachmentRequestId && <ChatAttachments
                          key={JSON.stringify([accountId, computerId, ws.id, message.attachmentRequestId])}
                          workspaceId={ws.id} requestId={message.attachmentRequestId} attachments={message.attachments}
                          active={active && content === 'conversation'} local={!!connection?.localComputerId && connection.localComputerId === connection.presence?.computer?.id} />}
                        {(!!message.images?.length || message.fileNames?.some(name => !isPastedTextName(name))) && <MessageImages key={ws.id} workspaceId={ws.id} active={active && content === 'conversation'} saveLabel={connection?.localComputerId && connection.localComputerId === connection.presence?.computer?.id ? 'Save As' : 'Download'} images={message.images ?? []} fileNames={message.fileNames?.filter(name => !isPastedTextName(name))} />}
                        {message.agentHandoff?.kind !== 'team-request' && message.fileNames?.map((name, index) => isPastedTextName(name) ? <PastedMessage
                          key={`${ws.id}:${message.id}:${index}`} workspaceId={ws.id} requestId={message.id.split(':')[0]}
                          index={index} name={name} /> : null)}
                        {message.fileNames?.some(isPastedTextName) && ['Please read the attached files.', LONG_MESSAGE].includes(message.text) ? null :
                        message.text || (message.live && message.role === 'assistant') ? (
                          message.role === 'user' || message.agentHandoff ? <ExpandableMessage text={message.text || ''}>
                            <MessageMarkdown text={message.text || ''} people={peopleJson} humanPrompt={message.role === 'user' && !message.agentHandoff && !message.agentReport}
                              workspacePath={ws.path} repoHtmlUrl={ws.repoHtmlUrl} onOpenFile={openMessageFile} onOpenTask={onOpenTask ? openTaskReference : undefined} onError={setError} />
                          </ExpandableMessage> : <MessageMarkdown text={message.agentReport?.body ?? message.text} people={peopleJson} live={message.live && message.role === 'assistant' && active && content === 'conversation'}
                            traceRequestId={message.role === 'assistant' && !message.agentReport && active && content === 'conversation'
                              ? tracedReplyRequestId(message.id) : undefined} workspacePath={ws.path} repoHtmlUrl={ws.repoHtmlUrl} onOpenFile={openMessageFile}
                              onOpenTask={onOpenTask ? openTaskReference : undefined} onError={setError} />
                        ) : !message.images?.length && !message.attachments?.length && !message.decisions?.length && !message.live && !message.tools?.length ? (
                          <span className="thinking">
                            {message.stopped ? 'Stopped.' : 'No response received.'}
                          </span>
                        ) : null}
                        {message.decisions?.map(set => <DecisionSummary key={set.id} set={set} store={decisions.store}
                          onOpen={() => decisions.open(set.id)} />)}
                        {message.failure && <ProviderErrorDetails failure={message.failure} provider={message.provider} />}
                        {message.canReply && !message.delivery && <div className="message-tag-action">
                          <button type="button" aria-label="Tag this message" disabled={busy || editingQueueWorkspace === ws.id} onClick={() => {
                            setUI(current => ({ ...current, messageTags: { ...current.messageTags, [ws.id]: {
                              id: crypto.randomUUID(), messageId: message.id,
                              label: message.role === 'user' ? 'Your message' : 'Agent message',
                              images: message.images?.map(({ dataUrl, ...image }) => image),
                            } } }));
                            requestAnimationFrame(() => { if (activeWorkspace.current === ws.id) textarea.current?.focus(); });
                          }}><Tag size={13} aria-hidden="true" />Tag</button>
                        </div>}
                        {inlineLiveActivity && liveActivity?.message === message && liveStatus}
                        {!message.live && !!message.tools?.length && <div className="tool-summary">{toolLineLabel(message.tools, false)}</div>}
                        {!message.live && message.startedAt !== undefined && message.finishedAt !== undefined && <div className="tool-summary">{formatElapsed(turnElapsedSeconds(message)!)}</div>}
                        {message.changes && <div className="message-change-stat" role="group" aria-label="Code changes">
                          <span className="message-lines-added" aria-label={`${message.changes.added} lines added`}>+{message.changes.added}</span>
                          <span className="message-lines-removed" aria-label={`${message.changes.removed} lines removed`}>−{message.changes.removed}</span>
                        </div>}
                      </article>,
                      message.delivery && <MessageDelivery key={`${ws.id}:${message.id}:delivery`} delivery={message.delivery} blocked={accountBlocked}
                        onRetry={() => void act(async () => {
                          setSnapshot(await api.request('retryDelivery', { workspaceId: ws.id, id: message.delivery!.id }));
                        })}
                        onRemove={() => void act(async () => {
                          setSnapshot(await api.request('discardDelivery', { workspaceId: ws.id, id: message.delivery!.id }));
                        })} />,
                    ]; })}
                    {!!ws.messages.length && worktreeActivity && <p className="activity" role="status">{worktreeActivity}</p>}
                    {!!ws.messages.length && ws.preparationError && <InlineNotice className="turn-error" text={ws.preparationError} />}
                    {!inlineLiveActivity && liveStatus}
                    {ws.activity && !liveActivity && content === 'conversation' && (
                      <ConversationActivity key={ws.id} text={ws.activity} />
                    )}
                    <div ref={chatScroll.end} className="messages-end" aria-hidden="true" />
                  </div>
                </div>
                {find.open && <ConversationFind key={findScope} input={find.input} viewport={chatScroll.viewport} content={chatScroll.body} dock={chatDock} dockHeight={chatDockHeight}
                  onClose={find.close} onFindMatch={chatScroll.holdFindMatch} earlier={!!ws.nextBefore} loading={!!(ws.historyLoading || olderLoading)} onLoad={loadEarlier}
                  saved={{ workspaceId: ws.id, revision: ws.conversationRevision ?? '0', connection: snapshot?.attachmentReconnect,
                    availability: away || cached ? 'offline' : ws.historyLoading || snapshot?.workReady === false ? 'loading'
                      : connection?.presence?.runtime?.features.includes(CONVERSATION_OCCURRENCE_SEARCH) ? 'ready' : 'unavailable' }} />}
                <div className="chat-dock" ref={chatDock}>
                  <div className="conversation-controls" hidden={!approval && !visibleQueue(ws).length}>
                    {approval && (
                      <div className="approval">
                        <strong>Permission needed · {approval.toolName}</strong>
                        <details>
                          <summary>Review request</summary>
                          <pre>{approval.input}</pre>
                        </details>
                        <div>
                          <button
                            className="quiet-button"
                            onClick={() =>
                              void act(async () =>
                                setSnapshot(
                                  await api.request('approve', {
                                    workspaceId: ws.id,
                                    approvalId: approval.id,
                                    allow: false,
                                  }),
                                ),
                              )
                            }
                          >
                            Deny
                          </button>
                          <button
                            className="primary-button"
                            onClick={() =>
                              void act(async () =>
                                setSnapshot(
                                  await api.request('approve', {
                                    workspaceId: ws.id,
                                    approvalId: approval.id,
                                    allow: true,
                                  }),
                                ),
                              )
                            }
                          >
                            Allow
                          </button>
                        </div>
                      </div>
                    )}
                    <QueuedMessages key={ws.id} workspace={ws}
                      workspaces={snapshot?.workspaces} onOpenWorkspace={item => void openAgentWorkspace(item)}
                      onReorder={async move => {
                        const state = await act(() => api.request('reorderQueued', { workspaceId: ws.id, ...move }));
                        if (state) setSnapshot(state);
                      }}
                      onQueuePaused={async paused => {
                        const state = await act(() => api.request('setQueuePaused', { workspaceId: ws.id, paused }));
                        if (state) setSnapshot(state);
                      }}
                      batchMode={!!ws.batch?.on}
                      onBatchMode={async enabled => {
                        const state = await act(() => requestBatchMode(ws, enabled ? 'on' : 'off',
                          mode => api.request('setBatchMode', { workspaceId: ws.id, mode })));
                        if (state) setSnapshot(state);
                      }}
                      editBlocked={busy || !!editingQueueWorkspace || !!ui.drafts[ws.id] || !!images[ws.id]?.length || !!attachments[ws.id] || !!ui.messageTags[ws.id] || preparingImages[ws.id]}
                      onAction={async (action, promptId) => {
                        if (action === 'editQueued') {
                          const id = ws.id;
                          if (editingQueue.current || sending.current || latestUI.current.drafts[id] || images[id]?.length || attachments[id] || latestUI.current.messageTags[id] || preparing.current.has(id)) return;
                          editingQueue.current = id;
                          setEditingQueueWorkspace(id);
                          try {
                            const result = await act(() => api.request('editQueued', { workspaceId: id, promptId }));
                            if (!result) return;
                            setSnapshot(result.snapshot);
                            setUI(current => ({ ...current, drafts: { ...current.drafts, [id]: result.text } }));
                            setImages(current => ({ ...current, [id]: [...(result.images ?? []).map((image, index) => ({
                              ...image, id: crypto.randomUUID(), name: image.name || `Image ${index + 1}`,
                            })), ...(result.files ?? []).map(file => ({ ...file, kind: 'file' as const, id: crypto.randomUUID() })),
                              ...(result.uploadedFiles ?? []).map(file => ({ ...file, kind: 'file' as const, id: crypto.randomUUID() }))] }));
                            requestAnimationFrame(() => { if (activeWorkspace.current === id) textarea.current?.focus(); });
                          } finally {
                            editingQueue.current = undefined;
                            setEditingQueueWorkspace(undefined);
                          }
                          return;
                        }
                        await act(async () => {
                          const state = action === 'retryDelivery' || action === 'discardDelivery'
                            ? await api.request(action, { workspaceId: ws.id, id: promptId })
                            : action === 'steerQueued'
                              ? await api.request(action, { workspaceId: ws.id, promptId, expectedActiveId: ws.activeTurnId })
                              : await api.request(action, { workspaceId: ws.id, promptId });
                          setSnapshot(state);
                        });
                      }} />
                  </div>
                  {decisions.set && decisions.deck && <DecisionDock key={`${ws.id}:${decisions.set.id}`} set={decisions.set} deck={decisions.deck}
                    store={decisions.store} active={active && content === 'conversation'} asking={decisions.asking}
                    blocked={!canCompose} onDeck={decisions.change} onClose={decisions.close}
                    onDismiss={() => { decisions.change(undefined); textarea.current?.focus(); }}
                    onSend={() => void sendDecisions()} onOpenTask={onOpenTask} />}
                  {chatScroll.showLatest && ws.messages.length > 0 && <div className="chat-jump-anchor">
                    <button className="chat-jump" type="button" aria-label="Jump to latest" title="Jump to latest" onClick={chatScroll.jumpToLatest}>
                      <ArrowDown size={14} aria-hidden="true" />
                    </button>
                  </div>}
                  {ws.exclusiveAccount && <AccountRecovery key={JSON.stringify([ws.id, ws.exclusiveAccount.id, ws.exclusiveAccount.state])}
                    account={ws.exclusiveAccount} creating={!!creatingRepository} onNew={() => void createWorktree(ws)}
                    computerId={computerId} offline={away || cached} onAccounts={() => setModal('accounts')} />}
                  <ComposerFrame className={dropTarget === ws.id ? 'composer-drop-target' : ''}
                    announceFootnote footnote={<><BatchChip workspace={ws} instructions={snapshot?.batchInstructions} />
                      <span>{preparingImages[ws.id] ? 'Preparing attachments…' : codeComposerNotice(ws.composerNotice, away, reconnecting, ws.canQueue)}</span></>}
                    onDragOver={event => {
                      if (!event.dataTransfer.types.includes('Files')) return;
                      event.preventDefault();
                      event.dataTransfer.dropEffect = 'copy';
                      setDropTarget(ws.id);
                    }}
                    onDragLeave={event => {
                      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropTarget(undefined);
                    }}
                    onDrop={event => {
                      if (!event.dataTransfer.types.includes('Files')) return;
                      event.preventDefault();
                      setDropTarget(undefined);
                      void attachFiles(Array.from(event.dataTransfer.files));
                    }}>
                      {shellDraft && <div className="composer-shell-hint"><TerminalSquare size={13} />Shell command · runs in {ws.isolated ? 'this worktree' : 'Main'}</div>}
                      {attachment && (
                        <div className="attachment">
                          <FileCode2 size={12} />
                          <span>
                            {attachment.path.split('/').pop()}:
                            {attachment.start}–{attachment.end}
                          </span>
                          <IconButton
                            label="Remove selection"
                            onClick={() =>
                              setAttachments((current) => ({
                                ...current,
                                [ws.id]: undefined,
                              }))
                            }
                          >
                            <X size={12} />
                          </IconButton>
                        </div>
                      )}
                      <ComposerEditor key={ws.id} ref={textarea}
                        workspaceId={ws.id} filesAvailable={ws.toolsAvailable}
                        tag={ui.messageTags[ws.id]} tagAvailability={ws.messageReplyAvailability}
                        value={ui.drafts[ws.id] || ''} images={images[ws.id] ?? []}
                        readOnly={editingQueueWorkspace === ws.id} busy={busy}
                        onPasteFiles={files => void attachFiles(files)}
                        placeholder={decisions.question ? 'Ask about this question' : working ? 'Add a follow-up…' : 'Ask, build, or explore…'}
                        onChange={(text, nextImages, tag) => {
                          for (const item of images[ws.id] ?? []) {
                            if ('staged' in item && item.staged.fileId && !nextImages.some(next => next.id === item.id))
                              void api.request('stageDocument', { workspaceId: ws.id, command: { action: 'cancel', fileId: item.staged.fileId } }).catch(() => {});
                          }
                          const added = nextImages.filter((item): item is ComposerImage => !isComposerDocument(item) &&
                            !(images[ws.id] ?? []).some(previous => previous.id === item.id));
                          if (!cached && added.length) void api.request('prepareImages', { workspaceId: ws.id, images: added }).catch(() => {});
                          setUI(current => ({ ...current, drafts: { ...current.drafts, [ws.id]: text },
                            messageTags: { ...current.messageTags, [ws.id]: tag },
                          }));
                          setImages(current => ({ ...current, [ws.id]: nextImages }));
                          if (text !== (ui.drafts[ws.id] || '')) decisions.typed(text);
                        }}
                        onSend={steer => void send(steer && !!ws.hasActiveTurn)} onError={setError}
                      />
                      <div className={`composer-actions${ws.orchestrationMode ? ' has-orchestration' : ''}`}>
                        {ws.exclusiveAccount && <AccountPin account={ws.exclusiveAccount} />}
                        <ComposerModel workspace={ws} disabled={cached} onClick={() => setModal({ workspaceId: ws.id, refresh: false })} />
                        {active && !cached && <ComposerMcp key={`${ws.id}:${ws.provider}`} workspaceId={ws.id} provider={ws.provider} scope={ws.mcpScope} inventory={ws.mcp} />}
                        {fast.option && <ComposerFast provider={fast.option.provider} enabled={!!fast.input.fastMode} toggle={fast.toggle} />}
                        {active && snapshot?.usage && <ComposerUsage key={`${ws.id}:${snapshot.usage.scope}`} usage={snapshot.usage} settings={() => setModal('accounts')} />}
                        <div className="spacer" />
                        <div className="composer-send-actions">
                          {ws.orchestrationMode && <ComposerOrchestration key={ws.id}
                            mode={ws.orchestrationMode} assigned={!!ws.assignedByWorkspaceId} canChange={ws.canChangeOrchestration}
                            disabled={away || cached || busy || !!changingOrchestration} saving={changingOrchestration === ws.id}
                            onSuccessor={ws.orchestrationMode === 'orchestrator' && !ws.orchestrationPending && !accountBlocked && !creatingRepository
                              ? () => void createWorktree(ws, true) : undefined}
                            onChange={mode => void changeOrchestrationMode(mode)} />}
                          {ws.hasActiveTurn && (
                            <IconButton
                              label={ws.stopping ? 'Stopping…' : 'Stop agent'}
                              disabled={!(ws.writable || ws.canStopHere) || ws.stopping}
                              onClick={() =>
                                void act(async () =>
                                  setSnapshot(
                                    await api.request('stop', {
                                      workspaceId: ws.id,
                                    }),
                                  ),
                                )
                              }
                            >
                              <Square size={14} />
                            </IconButton>
                          )}
                          <button
                            className="send-button"
                            title={ws.exclusiveAccount?.state === 'repository-unknown' ? 'Checking repository permissions'
                              : ws.exclusiveAccount?.state === 'unavailable' || ws.exclusiveAccount?.state === 'checking' ? 'Waiting for your computer'
                              : accountBlocked ? 'Verify the required account before sending' : shellDraft ? 'Run command · Enter' : working ? `Queue follow-up · Enter${ws.hasActiveTurn && !ui.messageTags[ws.id] ? ` · ${api.platform === 'darwin' ? '⌘' : 'Ctrl+'}Enter to steer` : ''}` : 'Send message · Enter'}
                            aria-label={
                              shellDraft ? 'Run command' : working ? 'Queue follow-up' : 'Send message'
                            }
                            disabled={busy || changingOrchestration === ws.id || editingQueueWorkspace === ws.id || preparingImages[ws.id] || !canCompose || (!!ui.messageTags[ws.id] && (!ui.messageTags[ws.id]?.source || ws.messageReplyAvailability !== 'available')) || (!(ui.drafts[ws.id] || '').trim() && !images[ws.id]?.length)}
                            onClick={() => void send()}
                          >
                            <ArrowUp size={17} />
                          </button>
                        </div>
                      </div>
                  </ComposerFrame>
                </div>
                <ChatColumnInput value={chatColumn} onChange={setChatColumn} />
              </section>
              {ui.terminal && (
                <ResizeHandle
                  direction="vertical"
                  label="Resize terminal"
                  value={ui.terminalHeight}
                  min={100}
                  max={450}
                  reverse
                  onChange={(terminalHeight) => updateUI({ terminalHeight })}
                />
              )}
              {ui.terminal && (cached ? (
                <section className="terminal-panel">
                  <div className="terminal-connection" role="status">The terminal opens when your computer lists this workspace.</div>
                </section>
              ) : (
                <Terminal
                  key={ws.id}
                  workspaceId={ws.id}
                  writable={!!ws.writable}
                  kind={terminalKind}
                  onKind={setTerminalKind}
                  onClose={() => updateUI({ terminal: false })}
                  onError={setError}
                />
              ))}
            </div>
          )}
        </main>
        {ui.right && ws && (
          <>
            <ResizeHandle
              direction="horizontal"
              label="Resize activity and files"
              value={ui.explorerWidth}
              min={230}
              max={440}
              reverse
              onChange={(explorerWidth) => updateUI({ explorerWidth })}
            />
            <aside className="explorer-sidebar" aria-label="Activity and file tools">
              <div className="explorer-heading">
                <button className={view === 'activity' ? 'active' : ''} onClick={() => setView('activity')}>
                  <MapIcon size={13} /> Activity
                </button>
                <button
                  className={view === 'files' ? 'active' : ''}
                  onClick={() => setView('files')}
                >
                  <Folder size={13} /> Files
                </button>
                <button
                  className={view === 'changes' ? 'active' : ''}
                  onClick={() => setView('changes')}
                >
                  <GitCompareArrows size={13} /> Changes{' '}
                  {changes && <span className="count">{changed.size}</span>}
                </button>
              </div>
              {view !== 'activity' && view !== 'search' && ws.toolsAvailable && (
                <div className="file-filter explorer-filter">
                  <IconButton label="Search file contents" onClick={() => setView('search')}><Search size={14} /></IconButton>
                  <input
                    aria-label="Find a file"
                    placeholder="Find a file…"
                    value={filter}
                    onChange={(event) => setFilter(event.target.value)}
                  />
                  {view === 'files' && <div className="explorer-create-actions">
                    <IconButton label="New file" disabled={!ws.writable} onClick={() => setFileAction({ kind: 'create', path: '' })}>
                      <FilePlus2 size={15} />
                    </IconButton>
                    <IconButton label="New folder" disabled={!ws.writable} onClick={() => setFileAction({ kind: 'createFolder', path: '' })}>
                      <FolderPlus size={15} />
                    </IconButton>
                  </div>}
                </div>
              )}
              <div className={`file-list${view === 'activity' ? ' activity-file-list' : ''}`}>
                {ws.toolsAvailable && view === 'files' && fileError && <p className="sidebar-empty" role="status">{fileError}{fileStatus === 'ready' ? ' Showing the last received files.' : ''} <button className="text-button" disabled={refreshing} onClick={refresh}>Retry</button></p>}
                {ws.toolsAvailable && view === 'changes' && changes?.committedError && (
                  <p className="sidebar-empty" role="status">{changes.committedError}</p>
                )}
                {ws.toolsAvailable && view === 'changes' && gitError && <p className="sidebar-empty" role="status">{gitError}{changes ? ' Showing the last received changes.' : ''} <button className="text-button" disabled={refreshing} onClick={refresh}>Retry</button></p>}
                <div hidden={view !== 'activity'} className={`activity-viewport${view === 'activity' && automaticActivity ? ' activity-reveal' : ''}`}>
                  {cached ? <p className="sidebar-empty" role="status">{unlisted}</p>
                    : <ActivityPanel key={activityKey} workspace={ws} enabled={active && watchActivity} onReady={activityReady} notices={notices} />}
                </div>
                {view === 'activity' ? null
                : !ws.toolsAvailable ? <p className="sidebar-empty" role="status">{unavailableTools}</p>
                : view === 'files' && fileStatus === 'loading' ? <p className="sidebar-empty" role="status">Loading files…</p>
                : view === 'changes' && gitStatus === 'loading' ? <p className="sidebar-empty" role="status">Loading changes…</p>
                : view === 'search' && wsId ? (
                  <SearchPanel
                    key={wsId}
                    workspaceId={wsId}
                    focusRequest={searchFocus}
                    onOpen={(file, line, column) => {
                      openFile(file);
                      setLocation({ path: file, line, column, key: Date.now() });
                    }}
                  />
                ) : view !== 'changes' ? (
                  <FileTree
                    key={wsId}
                    nodes={tree}
                    selected={selected}
                    onOpen={openFile}
                    changed={changed}
                  />
                ) : changeGroups.length ? (
                  changeGroups.map(group => (
                    <div key={group.label}>
                      {(group.committed || changeGroups.length > 1) && <div className="section-label">{group.label}</div>}
                      {group.files
                        .filter((f) =>
                          f.path.toLowerCase().includes(filter.toLowerCase()),
                        )
                        .map((file) => (
                          <button
                            className={`tree-row change-row ${diff?.path === file.path && !!diff.committed === group.committed ? 'selected' : ''}`}
                            key={file.path}
                            onClick={() => void selectDiff(file.path, group.committed)}
                            title={file.path}
                          >
                            <FileCode2 size={13} />
                            <span>
                              {file.path.split('/').pop()}
                              <small>
                                {file.path.includes('/')
                                  ? file.path.slice(0, file.path.lastIndexOf('/'))
                                  : ''}
                              </small>
                            </span>
                            <b>{file.status === '??' ? 'U' : file.status}</b>
                          </button>
                        ))}
                    </div>
                  ))
                ) : (
                  <p className="sidebar-empty">{changes ? 'Your working tree is clean.' : 'Git status unavailable.'}</p>
                )}
                {view === 'files' && truncated && (
                  <p className="sidebar-empty">Showing the first 15,000 files.</p>
                )}
              </div>
              {view === 'changes' && ws.toolsAvailable && (
                <div className="change-actions">
                  <button
                    className="quiet-button"
                    disabled={!ws.writable || gitStatus !== 'ready'}
                    onClick={() => setDelivery(true)}
                  >
                    Commit & delivery…
                  </button>
                </div>
              )}
              {recovered.length > 0 && (
                <div className="recovered">
                  <span className="section-label">Recovered drafts</span>
                  {recovered.map((b) => (
                    <button key={b.key} onClick={() => openFile(b.path)}>
                      <span className="modified-dot" />
                      {b.path.split('/').pop()}
                    </button>
                  ))}
                </div>
              )}
              {ws.toolsAvailable && <GitStatusFooter changes={changes} branch={ws.branch}
                error={gitError} />}
            </aside>
          </>
        )}
      </div>
      {active && <aside ref={setNotificationTarget} className={`notification-stack${ui.right && ws ? ' notification-stack-in-sidebar' : ''}`} aria-label="Notifications">
        {errors.filter(notice => (!notice.kind.startsWith('activity-') || (notice.workspaceId === wsId && ui.right && watchActivity)) &&
          !(notice.kind === 'activity-update' && errors.some(item => item.kind === 'activity-read' && item.workspaceId === notice.workspaceId)) &&
          !(notice.kind === 'activity-read' && errors.some(item => item.kind === 'computer-update' || item.kind === 'computer-offline')) &&
          !(notice.kind === 'computer-offline' && errors.some(item => item.kind === 'computer-update')) &&
          // The composer already says the computer is offline or reconnecting; only a rejected action needs a notice.
          !(notice.kind === 'computer-offline' && !notice.failedAction)).map(notice => <InlineNotice key={notice.id}
          className={notice.kind.startsWith('activity-') ? 'activity-notice' : 'error-toast'} text={notice.message}
          pending={notice.kind === 'computer-offline'} onDismiss={() => dismissError(notice.id)}
          dismissLabel={notice.kind.startsWith('activity-') ? 'Dismiss summary notice' : 'Dismiss message'}
          actions={notice.action && <button disabled={notice.action.disabled} onClick={notice.action.run}>{notice.action.label}</button>} />)}
        {recovery && <InlineNotice className="undo-toast" text={`Deleted ${recovery.path}`}
          onDismiss={() => setRecovery(undefined)} dismissLabel="Dismiss deletion notice"
          actions={<button onClick={() => void act(async () => {
            const restored = await api.request('restoreFile', { workspaceId: recovery.workspaceId, recoveryId: recovery.recoveryId });
            setRecovery(undefined);
            if (recovery.workspaceId === wsId) {
              setFiles(current => [...current, restored.path].sort());
              openFile(restored.path);
            }
          })}>Undo</button>} />}
      </aside>}
      <AnnouncementDialog open={announcing && active} workspaces={sidebarWorkspaces} onClose={() => setAnnouncing(false)} />
      {modal === 'repositories' && <RepositoryPicker workspaces={snapshot?.workspaces || []}
        onClose={() => setModal(null)} onSelect={item => void activateWorkspace(item).then(ok => { if (ok) setModal(null); })}
        onCloned={workspaceId => void act(async () => {
          const state = await api.request('snapshot', undefined);
          setSnapshot(state);
          const cloned = state.workspaces.find(workspace => workspace.id === workspaceId);
          if (!cloned || await activateWorkspace(cloned)) setModal(null);
        })} />}
      {fileAction && ws && (
        <FileActionModal
          workspaceId={ws.id}
          action={fileAction}
          onClose={() => setFileAction(undefined)}
          onDone={(result) => {
            const action = fileAction;
            setFileAction(undefined);
            if (action.kind === 'createFolder') { addFolder(result.path); return; }
            if (action.kind !== 'create') {
              imagePreviews.delete(imageKey(ws.id, action.path));
              closeTab(action.path);
              setFiles((current) =>
                current.filter((file) => file !== action.path),
              );
            }
            if (result.recoveryId)
              setRecovery({
                workspaceId: ws.id,
                path: result.path,
                recoveryId: result.recoveryId,
              });
            else {
              setFiles((current) =>
                [...new Set([...current, result.path])].sort(),
              );
              openFile(result.path);
            }
          }}
        />
      )}
      {delivery && ws && (
        <DeliveryModal
          workspace={ws}
          changes={changes}
          hasDrafts={buffers.some((b) => b.workspaceId === ws.id && dirty(b))}
          onClose={() => setDelivery(false)}
        />
      )}
      {quick && (
        <Modal
          title="Open a file"
          onClose={() => setQuick(false)}
          className="quick-open"
          initialFocus={quickInput}
        >
          <div className="quick-input">
            <Search size={16} />
            <input
              ref={quickInput}
              aria-label="Search files by name"
              placeholder="Search by name or path…"
              value={quickQuery}
              onChange={(event) => setQuickQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  const first = files.find((f) =>
                    f.toLowerCase().includes(quickQuery.toLowerCase()),
                  );
                  if (first) openFile(first);
                }
              }}
            />
          </div>
          <div className="quick-results">
            {files
              .filter((f) => f.toLowerCase().includes(quickQuery.toLowerCase()))
              .slice(0, 70)
              .map((file) => (
                <button key={file} onClick={() => openFile(file)}>
                  <FileCode2 size={14} />
                  <span>
                    {file.split('/').pop()}
                    <small>{file}</small>
                  </span>
                </button>
              ))}
          </div>
          <footer>Enter to open the first match · Escape to close</footer>
        </Modal>
      )}
      {(modal === 'appearance' || modal === 'devices' || modal === 'accounts') && <SettingsPage diagnostics={notices.diagnostics} initialPage={modal} onClose={() => setModal(null)} />}
      {active && settingsTarget && settingsWorkspace && (
        <SettingsModal
          key={settingsWorkspace.id}
          workspace={settingsWorkspace}
          refresh={settingsTarget.refresh}
          contextLabel={`${repositoryName(settingsWorkspace)} / ${worktreeName(settingsWorkspace)}`}
          onClose={() => setModal(null)}
          onSave={async (values) => {
            setSnapshot(
              await api.request('settings', { workspaceId: settingsWorkspace.id, ...values }),
            );
            setModal(current => current === settingsTarget ? null : current);
          }}
        />
      )}
    </div>
  );
}
