import { useDesktopCommands } from './useDesktopCommands';
import { BrandMark } from './BrandMark';
import { flushPersonalDrafts } from './personalDrafts';
import { SettingsPage } from './SettingsPage';
import { MarkdownCodeBlock } from './CodeBlock';
import { ImagePreview, isImage } from './ImagePreview';
import { clearFileResources, imageKey, imagePreviews } from './fileResources';
import { useWorkspaceFiles } from './useWorkspaceFiles';
import { MAX_COMPOSER_IMAGES, prepareComposerImage, type ComposerImage } from './composerImages';
import { ChatActivity } from './ChatActivity';
import { ChatAurora } from './ChatAurora';
import { workspaceAurora } from './workspaceStatus';
import { toolLineLabel } from '@lucidity/shared/chat-activity';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  Columns2,
  CircleAlert,
  FileCode2,
  Folder,
  FolderOpen,
  FolderInput,
  GitBranch,
  GitCompareArrows,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Play,
  Plus,
  Pencil,
  Trash2,
  Search,
  Settings2,
  Square,
  TerminalSquare,
  X,
} from 'lucide-react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { EFFORT_LEVELS, type AgentModelOption } from '@lucidity/shared';
import type { FileDiff, Snapshot, Workspace } from '../src/protocol';
import { ResizeHandle } from './ResizeHandle';
import { Problems, useProblems } from './Problems';
import { IconButton, Modal } from './ui';
import { SearchPanel } from './SearchPanel';
import { FileActionModal, type FileAction } from './FileActionModal';
import { DeliveryModal } from './DeliveryModal';
import { api, errorText } from './api';
import {
  bufferKey,
  closeBuffer,
  copyWorkspaceDrafts,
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
import { CodeEditor, DiffEditor, type SelectionContext } from './CodeEditor';
import { Terminal } from './Terminal';
import { languageFor } from './monaco';
import { ConnectionBar } from './ConnectionBar';
import { RunReview } from './RunReview';
import { LegacyImport } from './LegacyImport';
import { RepositorySidebar, RepositoryPicker, repositoryId, repositoryName, worktreeName } from './RepositorySidebar';
import { workspaceStatusLabel as statusLabel } from './workspaceStatus';
import { QueuedMessages } from './QueuedMessages';

interface UIState {
  tabs: Record<string, string[]>;
  selected: Record<string, string>;
  drafts: Record<string, string>;
  terminal: boolean;
  left: boolean;
  right: boolean;
  content: Record<string, 'conversation' | 'editor'>;
  sidebarWidth: number;
  explorerWidth: number;
  terminalHeight: number;
  collapsedRepos: Record<string, boolean>;
  opened: string[];
  /** Main workspace IDs include the account and computer, unlike repository names. */
  closedRepositories: string[];
  activeWorkspace?: string;
}
const defaultUI: UIState = {
  tabs: {},
  selected: {},
  drafts: {},
  terminal: false,
  left: true,
  right: true,
  content: {},
  sidebarWidth: 250,
  explorerWidth: 280,
  terminalHeight: 210,
  collapsedRepos: {},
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
function treeFor(files: string[]): Tree[] {
  const root: Tree[] = [];
  const lookup = new Map<string, Tree>();
  for (const file of files) {
    let list = root;
    const parts = file.split('/');
    for (let i = 0; i < parts.length; i++) {
      const full = parts.slice(0, i + 1).join('/');
      let item = lookup.get(full);
      if (!item) {
        item = {
          name: parts[i],
          path: full,
          ...(i < parts.length - 1 ? { children: [] } : {}),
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

function MarkdownTable({ children }: { children?: ReactNode }) {
  return (
    <div className="markdown-table" role="region" aria-label="Table" tabIndex={0}>
      <table>{children}</table>
    </div>
  );
}

export function App({ active = true, modeSwitcher, personalContent, onActivateCode }: { active?: boolean; modeSwitcher?: (openSettings: () => void) => ReactNode; personalContent?: ReactNode; onActivateCode?: () => void } = {}) {
  const activateCode = useRef(onActivateCode); activateCode.current = onActivateCode;
  const [snapshot, commitSnapshot] = useState<Snapshot>();
  const setSnapshot = (next: Snapshot) =>
    commitSnapshot((current) =>
      !current || (next.revision || 0) >= (current.revision || 0)
        ? next
        : current,
    );
  const [ready, setReady] = useState(false);
  const [ui, setUI] = useState<UIState>(readUI);
  const [error, setError] = useState('');
  const [openError, setOpenError] = useState<{ key: string; message: string }>();
  const [view, setView] = useState<'files' | 'changes' | 'search'>('files');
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
    'settings' | 'appearance' | 'review' | 'import' | 'repositories' | null
  >(null);
  const [busy, setBusy] = useState(false);
  const [creatingRepository, setCreatingRepository] = useState<string>();
  const creatingWorktree = useRef(false);
  const archivingWorktrees = useRef(new Set<string>());
  const [archiving, setArchiving] = useState<ReadonlySet<string>>(new Set());
  const [fileAction, setFileAction] = useState<FileAction>();
  const [delivery, setDelivery] = useState(false);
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
  const [runVersion, setRunVersion] = useState(0);
  const [attachments, setAttachments] = useState<
    Record<string, SelectionContext | undefined>
  >({});
  const [images, setImages] = useState<Record<string, ComposerImage[]>>({});
  const [preparingImages, setPreparingImages] = useState<Record<string, boolean>>({});
  const preparing = useRef(new Set<string>());
  const sending = useRef(false);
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
  const textarea = useRef<HTMLTextAreaElement>(null);
  const messagesEnd = useRef<HTMLDivElement>(null);
  const chatDock = useRef<HTMLDivElement>(null);
  const [chatDockHeight, setChatDockHeight] = useState(0);
  const followChat = useRef(true);
  const activeWorkspace = useRef<string | undefined>(undefined);
  const diffRequest = useRef(0);
  const sidebarWorkspaces = useMemo(() => {
    const closed = new Set((snapshot?.workspaces || []).filter(item => ui.closedRepositories.includes(item.id)).map(repositoryId));
    return (snapshot?.workspaces || []).filter(item => !closed.has(repositoryId(item)))
      .map(item => ui.opened.includes(item.id) ? { ...item, opened: true } : item);
  }, [snapshot, ui.closedRepositories, ui.opened]);
  const ws = sidebarWorkspaces.find(w => w.id === snapshot?.activeId) || sidebarWorkspaces.find(w => w.opened !== false);
  const wsId = ws?.id;
  const worktreeActivity = ws && (archiving.has(ws.id) ? 'Archiving worktree…' : ws.lifecycle?.state === 'running' ? ws.lifecycle.message : ws.preparing ? 'Preparing worktree…' : undefined);
  const unavailableTools = ws?.preparing ? 'Files will be available when worktree setup finishes.' : 'Update Lucidity on your paired computer to use files, Git and terminals.';
  const { files, setFiles, truncated, changes, fileStatus, fileError, gitStatus, gitError } = useWorkspaceFiles(wsId, !!ws?.toolsAvailable, ui.right || quick);
  activeWorkspace.current = wsId;
  const problems = useProblems(wsId);
  const selected = wsId ? ui.selected[wsId] : undefined;
  const content = wsId && (selected || diff) ? ui.content[wsId] || 'conversation' : 'conversation';
  const buffer =
    wsId && selected ? getBuffer(bufferKey(wsId, selected)) : undefined;
  const tabs = wsId ? ui.tabs[wsId] || [] : [];
  const splitBuffer =
    wsId && splitPath ? getBuffer(bufferKey(wsId, splitPath)) : buffer;
  const attachment = wsId ? attachments[wsId] : undefined;
  const working = ws?.status === 'running' || ws?.status === 'needs-approval';
  const needsAttention = ws?.status === 'needs-approval' || ws?.status === 'failed';
  const changed = useMemo(
    () => new Set(changes?.files.map((f) => f.path)),
    [changes],
  );
  const filtered = useMemo(
    () => files.filter((f) => f.toLowerCase().includes(filter.toLowerCase())),
    [files, filter],
  );
  const tree = useMemo(() => treeFor(filtered), [filtered]);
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
        'Open Lucidity Code through the desktop app to access your paired computer.',
      );
      return;
    }
    const unsubscribe = api.subscribe((event) => {
      if (event.type === 'connection' && event.connection.auth !== 'signed-in') clearFileResources();
      if (event.type === 'snapshot') setSnapshot(event.snapshot);
      if (event.type === 'hostError') setError(event.message);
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
    void act(async () => {
      await initializeBuffers(setError);
      const state = await api.request('snapshot', undefined);
      setSnapshot(state);
      setReady(true);
    });
    return unsubscribe;
  }, []);
  useEffect(() => {
    if (!ready || !snapshot?.workspaces.length || navigationRestored.current) return;
    navigationRestored.current = true;
    const previous = snapshot.workspaces.find(item => item.id === latestUI.current.activeWorkspace);
    if (previous && previous.id !== snapshot.activeId) void activateWorkspace(previous);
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
    followChat.current = true;
    setFileAction(undefined);
    setSplitPath(undefined);
    setDelivery(false);
    setModal((current) => current === 'settings' || current === 'review' ? null : current);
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
    if (content === 'conversation' && followChat.current)
      messagesEnd.current?.scrollIntoView({ block: 'end' });
  }, [wsId, content, chatDockHeight, ws?.messages.length, ws?.messages.at(-1)?.text.length]);
  useDesktopCommands(command => {
    if (command === 'settings') { setModal('appearance'); return true; }
    if (command === 'openRepository') { activateCode.current?.(); void openRepo(); return true; }
    if (!active) return false;
    switch (command) {
      case 'quickOpen':
        setQuick(true); setQuickQuery(''); quickInput.current?.focus(); break;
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
          setDiff(undefined); setEditorView('files');
          if (!selected) showConversation();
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
        .request('diff', { workspaceId: wsId, path: diff.path })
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
  }, [wsId, editorView, diff?.path]);
  function openFile(file: string) {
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
    setModal('repositories');
    const state = await act(() => api.request('chooseRepository', undefined));
    if (state) setSnapshot(state);
  }
  async function activateWorkspace(item: Workspace) {
    const state = await act(() => api.request('activate', { workspaceId: item.id }));
    if (!state) return false;
    setSnapshot(state);
    setUI(current => ({ ...current, activeWorkspace: item.id,
      closedRepositories: current.closedRepositories.filter(id => !snapshot?.workspaces.some(workspace => workspace.id === id && repositoryId(workspace) === repositoryId(item))),
      opened: [...new Set([...current.opened, item.id])],
      collapsedRepos: { ...current.collapsedRepos, [repositoryId(item)]: false } }));
    return true;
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
        setUI(current => ({ ...current, opened: current.opened.filter(id => id !== item.id),
          ...(current.activeWorkspace === item.id ? { activeWorkspace: state.activeId } : {}),
        }));
      });
    } finally {
      archivingWorktrees.current.delete(item.id);
      setArchiving(new Set(archivingWorktrees.current));
    }
  }
  async function createWorktree(item: Workspace) {
    if (creatingWorktree.current) return;
    creatingWorktree.current = true;
    setCreatingRepository(repositoryId(item));
    setError('');
    try {
      await act(async () => {
        const state = await api.request('newTask', { workspaceId: item.id });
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
    }
  }
  async function selectDiff(file: string) {
    if (!wsId) return;
    const id = wsId;
    const request = ++diffRequest.current;
    const result = await act(() =>
      api.request('diff', { workspaceId: id, path: file }),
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
  async function attachImages(files: File[]) {
    if (!wsId || !files.length) return;
    const id = wsId;
    if (sending.current || editingQueue.current === id || preparing.current.has(id)) {
      setError('Wait for the current attachment or message to finish, then drop your images again.');
      return;
    }
    if ((images[id]?.length ?? 0) + files.length > MAX_COMPOSER_IMAGES) {
      setError(`Attach up to ${MAX_COMPOSER_IMAGES} images per message.`);
      return;
    }
    preparing.current.add(id);
    setPreparingImages(current => ({ ...current, [id]: true }));
    try {
      // Decode sequentially to avoid holding several full-resolution screenshots at once.
      const prepared: ComposerImage[] = [];
      for (const file of files) prepared.push(await prepareComposerImage(file));
      setImages(current => ({ ...current, [id]: [...(current[id] ?? []), ...prepared] }));
      setError('');
      if (activeWorkspace.current === id) textarea.current?.focus();
    } catch (cause) { setError(errorText(cause)); }
    finally {
      preparing.current.delete(id);
      setPreparingImages(current => ({ ...current, [id]: false }));
    }
  }
  async function send(steer = false) {
    if (!wsId || busy || sending.current || editingQueue.current === wsId || preparing.current.has(wsId) || !ws?.canSend) return;
    const id = wsId;
    const draft = ui.drafts[id] || '';
    const attached = attachments[id];
    const attachedImages = images[id] ?? [];
    if (steer && attachedImages.length) {
      setError('Images need a separate turn. Press Enter to queue this message with its images.');
      return;
    }
    if (!draft.trim() && !attachedImages.length) return;
    const text = attached
      ? `${draft}\n\nAttached selection from ${attached.path}:${attached.start}-${attached.end} (disk version ${attached.version}; selection may include unsaved edits):\n\n\`\`\`\n${attached.text}\n\`\`\``
      : draft;
    followChat.current = true;
    sending.current = true;
    setBusy(true);
    const state = await act(() =>
      steer ? api.request('steer', { workspaceId: id, text }) : api.request('send', { workspaceId: id, text,
        images: attachedImages.map(({ mediaType, dataBase64 }) => ({ mediaType, dataBase64 })) }),
    );
    if (state) {
      setSnapshot(state);
      setUI((current) => ({
        ...current,
        drafts: {
          ...current.drafts,
          [id]: current.drafts[id] === draft ? '' : current.drafts[id],
        },
      }));
      setAttachments((current) => ({ ...current, [id]: undefined }));
      setImages(current => ({ ...current, [id]: (current[id] ?? []).filter(image => !attachedImages.includes(image)) }));
    }
    sending.current = false;
    setBusy(false);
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
      className={`workbench ${api?.platform === 'darwin' ? 'mac' : ''} ${ui.left ? '' : 'sidebar-collapsed'}`}
    >
      <header className="titlebar">
        <div className="titlebar-sidebar">
          {modeSwitcher?.(() => setModal('appearance')) ?? <div className="brand" role="img" aria-label="Lucidity Code" title="Lucidity Code"><BrandMark size={14} /></div>}
        </div>
        <div className="window-actions">
          {active && ws && <>
            {needsAttention && <span className={`status-label ${ws.status}`} title={statusLabel[ws.status]}><span className={`workspace-dot ${ws.status}`} /><span>{statusLabel[ws.status]}</span></span>}
            <IconButton label="Run project" disabled={!ws.toolsAvailable} onClick={() => {
              if (!ws.runCommand) setModal('settings');
              else void act(async () => {
                await api.request('run', { workspaceId: ws.id });
                setTerminalKind('run'); setRunVersion(current => current + 1); updateUI({ terminal: true });
              });
            }}><Play size={15} /></IconButton>
            <IconButton label={ws.isolated ? 'Worktree settings' : 'Main settings'} onClick={() => setModal('settings')}><Settings2 size={16} /></IconButton>
          </>}
          <ConnectionBar compact />
          {!active && <IconButton label="Appearance settings" onClick={() => setModal('appearance')}><Settings2 size={16} /></IconButton>}
        </div>
      </header>
      {active && error && (
        <div className="error-toast" role="alert">
          <span>{error}</span>
          <IconButton label="Dismiss message" onClick={() => setError('')}>
            <X size={14} />
          </IconButton>
        </div>
      )}
      {personalContent}
      <div className="workspace-layout" style={active ? undefined : { display: 'none' }} inert={!active}>
        {ui.left && (
          <aside className="sidebar">
            <RepositorySidebar
              workspaces={sidebarWorkspaces}
              selected={wsId} collapsed={ui.collapsedRepos}
              onToggle={repo => setUI(current => ({ ...current, collapsedRepos: { ...current.collapsedRepos, [repo]: !current.collapsedRepos[repo] } }))}
              onSelect={item => void activateWorkspace(item)}
              creatingRepository={creatingRepository}
              archiving={archiving}
              onClose={item => void closeRepository(item)}
              onArchive={item => void archiveWorkspace(item)}
              onNew={item => void createWorktree(item)}
              onBrowse={() => void openRepo()}
            />
            <footer className="sidebar-footer">
              <button className="sidebar-import" title="Import desktop work" onClick={() => setModal('import')}><FolderInput size={15} /><span>Import desktop work</span></button>
              <IconButton label="Settings" onClick={() => setModal('appearance')}><Settings2 size={16} /></IconButton>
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
                    className={`file-tab ${content === 'conversation' ? 'active' : ''}`}
                    aria-pressed={content === 'conversation'}
                    title={`${repositoryName(ws)} / ${worktreeName(ws)} · ${changes?.branch || ws.branch}`}
                    onClick={showConversation}
                  >
                    <MessageSquare size={13} /><span>{ui.left ? 'Conversation' : worktreeName(ws)}</span>
                    {needsAttention && content !== 'conversation' && <span className={`workspace-dot ${ws.status}`} role="img" aria-label={statusLabel[ws.status]} />}
                  </button>
                  {diff && (
                    <button
                      className={`file-tab ${content === 'editor' && editorView === 'changes' ? 'active' : ''}`}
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
                    label="Toggle terminal · ⌘`"
                    onClick={() => updateUI({ terminal: !ui.terminal })}
                    active={ui.terminal}
                  >
                    <TerminalSquare size={14} />
                  </IconButton>
                  <IconButton
                    label="Quick Open · ⌘P"
                    onClick={() => {
                      setQuick(true);
                      setQuickQuery('');
                    }}
                  >
                    <Search size={14} />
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
                      ? diff?.path || 'Changes against HEAD'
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
                          {ws.preparing ? 'Preparing worktree…' : !ws.toolsAvailable ? 'File tools need an update.' : !changes ? 'Git status unavailable.' : changes.files.length
                            ? 'See what changed.'
                            : 'A clean working tree.'}
                        </h2>
                        <p>
                          {!ws.toolsAvailable ? unavailableTools : !changes ? 'Waiting for your paired computer to report changes.' : changes.files.length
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
                      : 'Working tree'}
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
              >
                <ChatAurora key={ws.id} variant={archiving.has(ws.id) ? 'archive' : workspaceAurora(ws)} active={active && ready && snapshot?.workReady !== false && content === 'conversation'} />
                <div
                  className={`messages ${!ws.messages.length ? 'is-empty' : ''}`}
                  style={{ paddingBottom: chatDockHeight + 24 }}
                  onScroll={(event) => {
                    const element = event.currentTarget;
                    followChat.current =
                      element.scrollHeight -
                        element.scrollTop -
                        element.clientHeight <
                      60;
                  }}
                >
                  {ws.nextBefore && <button className="text-button" disabled={ws.historyLoading} onClick={() => void act(async () => setSnapshot(await api.request('olderHistory', { workspaceId: ws.id })))}>{ws.historyLoading ? 'Loading…' : 'Load earlier messages'}</button>}
                  {!ws.messages.length && (
                    <div className="chat-empty">
                      <BrandMark size={66} />
                      <p role="status">{worktreeActivity || ws.preparationError || (ws.historyLoading ? 'Loading your conversation…' : 'Ask a question or describe a change.')}</p>
                    </div>
                  )}
                  {ws.messages.map((message) => (
                    <article
                      key={message.id}
                      className={`message ${message.role}`}
                      aria-label={message.role === 'user' ? 'Your prompt' : message.role === 'notice' ? 'Conversation notice' : `${message.provider === 'claude' ? 'Claude' : message.provider === 'codex' ? 'Codex' : 'Agent'} response`}
                      title={message.at !== undefined ? new Date(message.at).toLocaleString() : undefined}
                    >
                      {message.text ? (
                        <Markdown
                          remarkPlugins={[remarkGfm]}
                          components={{
                            pre: MarkdownCodeBlock,
                            table: MarkdownTable,
                            a: ({ href, children }) => (
                              <a
                                href={href}
                                onClick={(event) => {
                                  event.preventDefault();
                                  if (href)
                                    void act(() =>
                                      api.request('openExternal', {
                                        url: href,
                                      }),
                                    );
                                }}
                              >
                                {children}
                              </a>
                            ),
                            img: () => null,
                          }}
                        >
                          {message.text}
                        </Markdown>
                      ) : !message.live && !message.tools?.length ? (
                        <span className="thinking">
                          {message.stopped ? 'Stopped.' : 'No response received.'}
                        </span>
                      ) : null}
                      {message.live && content === 'conversation' && <ChatActivity tools={message.tools || []} hasText={!!message.text} paused={ws.status === 'needs-approval'} />}
                      {!message.live && !!message.tools?.length && <div className="tool-summary">{toolLineLabel(message.tools, false)}</div>}
                    </article>
                  ))}
                  {!!ws.messages.length && worktreeActivity && <p className="activity" role="status">{worktreeActivity}</p>}
                  {!!ws.messages.length && ws.preparationError && <p className="turn-error" role="status">{ws.preparationError}</p>}
                  {ws.activity && !ws.messages.some(message => message.live) && (
                    <div className="activity">
                      {ws.activity}
                    </div>
                  )}
                  {ws.error && (
                    <div className="turn-error" role="status">
                      {ws.error}
                    </div>
                  )}
                  <div ref={messagesEnd} style={{ scrollMarginBottom: chatDockHeight + 24 }} />
                </div>
                <div className="chat-dock" ref={chatDock}>
                  {(approval || ws.queue.length > 0 || ws.reviewRequestId) && <div className="conversation-controls">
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
                    {ws.queue.length > 0 && <QueuedMessages key={ws.id} workspace={ws}
                      editBlocked={busy || !!editingQueueWorkspace || !!ui.drafts[ws.id] || !!images[ws.id]?.length || !!attachments[ws.id] || preparingImages[ws.id]}
                      onAction={async (action, promptId) => {
                        if (action === 'editQueued') {
                          const id = ws.id;
                          if (editingQueue.current || sending.current || latestUI.current.drafts[id] || images[id]?.length || attachments[id] || preparing.current.has(id)) return;
                          editingQueue.current = id;
                          setEditingQueueWorkspace(id);
                          try {
                            const result = await act(() => api.request('editQueued', { workspaceId: id, promptId }));
                            if (!result) return;
                            setSnapshot(result.snapshot);
                            setUI(current => ({ ...current, drafts: { ...current.drafts, [id]: result.text } }));
                            setImages(current => ({ ...current, [id]: (result.images ?? []).map((image, index) => ({
                              ...image, id: crypto.randomUUID(), name: `Image ${index + 1}`,
                            })) }));
                            requestAnimationFrame(() => { if (activeWorkspace.current === id) textarea.current?.focus(); });
                          } finally {
                            editingQueue.current = undefined;
                            setEditingQueueWorkspace(undefined);
                          }
                          return;
                        }
                        await act(async () => setSnapshot(await api.request(action, { workspaceId: ws.id, promptId })));
                      }} />}
                    {ws.reviewRequestId && <div className="approval"><strong>This turn needs review before continuing.</strong><button className="quiet-button" disabled={!ws.writable} onClick={() => setModal('review')}>Review interrupted work</button></div>}
                  </div>}
                  <div className={`composer${dropTarget === ws.id ? ' composer-drop-target' : ''}`}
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
                      void attachImages(Array.from(event.dataTransfer.files));
                    }}>
                    <div className="composer-input">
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
                      <textarea
                        ref={textarea}
                        readOnly={editingQueueWorkspace === ws.id}
                        aria-label="Message the agent"
                        placeholder={
                          working
                            ? 'Add a follow-up…'
                            : 'Ask, build, or explore…'
                        }
                        value={ui.drafts[ws.id] || ''}
                        onChange={(event) =>
                          setUI((current) => ({
                            ...current,
                            drafts: {
                              ...current.drafts,
                              [ws.id]: event.target.value,
                            },
                          }))
                        }
                        onKeyDown={(event) => {
                          if (
                            event.key === 'Enter' &&
                            !event.shiftKey &&
                            !event.nativeEvent.isComposing
                          ) {
                            event.preventDefault();
                            void send((event.metaKey || event.ctrlKey) && !!ws.hasActiveTurn);
                          }
                        }}
                      />
                      <div className="composer-actions">
                        <button
                          className="mode-button"
                          title="Model and effort"
                          aria-label="Model and effort"
                          onClick={() => setModal('settings')}
                        >
                          <span>{ws.model || (ws.provider === 'codex' ? 'Codex' : 'Claude')}</span>
                          {ws.effort && <span className="model-effort">{ws.effort.replaceAll('_', ' ')}</span>}
                          <ChevronDown size={11} />
                        </button>
                        {!!images[ws.id]?.length ? <div className="composer-images" role="group" aria-label="Attached images">
                          {images[ws.id].map(image => <div className="composer-image" key={image.id} title={image.name}>
                            <img src={`data:${image.mediaType};base64,${image.dataBase64}`} alt={image.name} />
                            <span>{image.name}</span>
                            <IconButton label={`Remove ${image.name}`} disabled={busy} onClick={() => {
                              setImages(current => ({ ...current, [ws.id]: current[ws.id].filter(item => item.id !== image.id) }));
                              textarea.current?.focus();
                            }}>
                              <X size={12} />
                            </IconButton>
                          </div>)}
                        </div> : <div className="spacer" />}
                        {ws.hasActiveTurn && (
                          <IconButton
                            label="Stop agent"
                            disabled={!ws.writable}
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
                          title={working ? `Queue follow-up · Enter${ws.hasActiveTurn ? ` · ${api.platform === 'darwin' ? '⌘' : 'Ctrl+'}Enter to steer` : ''}` : 'Send message · Enter'}
                          aria-label={
                            working ? 'Queue follow-up' : 'Send message'
                          }
                          disabled={busy || editingQueueWorkspace === ws.id || preparingImages[ws.id] || !ws.canSend || (!(ui.drafts[ws.id] || '').trim() && !images[ws.id]?.length)}
                          onClick={() => void send()}
                        >
                          <ArrowUp size={17} />
                        </button>
                      </div>
                    </div>
                    <div className="composer-footnote" role="status">
                      <span>{preparingImages[ws.id] ? 'Preparing images…' : ws.composerNotice ?? (working ? 'Follow-ups wait for this turn to finish.' : '')}</span>
                    </div>
                  </div>
                </div>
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
              {ui.terminal && (
                <Terminal
                  key={ws.id}
                  workspaceId={ws.id}
                  writable={!!ws.writable}
                  kind={terminalKind}
                  runVersion={runVersion}
                  onKind={setTerminalKind}
                  onClose={() => updateUI({ terminal: false })}
                  onError={setError}
                />
              )}
            </div>
          )}
        </main>
        {ui.right && ws && (
          <>
            <ResizeHandle
              direction="horizontal"
              label="Resize files"
              value={ui.explorerWidth}
              min={230}
              max={440}
              reverse
              onChange={(explorerWidth) => updateUI({ explorerWidth })}
            />
            <aside className="explorer-sidebar" aria-label="File tools">
              <div className="explorer-heading">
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
                  {changes && <span className="count">{changes.files.length}</span>}
                </button>
                <div className="spacer" />
                <IconButton
                  label="Search in files · ⌘⇧F"
                  disabled={!ws.toolsAvailable}
                  onClick={() => setView('search')}
                  active={view === 'search'}
                >
                  <Search size={13} />
                </IconButton>
                <IconButton
                  label="New file"
                  disabled={!ws.toolsAvailable || !ws.writable}
                  onClick={() => setFileAction({ kind: 'create', path: '' })}
                >
                  <Plus size={13} />
                </IconButton>
              </div>
              {view !== 'search' && ws.toolsAvailable && (
                <div className="file-filter">
                  <Search size={13} />
                  <input
                    aria-label="Find a file"
                    placeholder="Find a file…"
                    value={filter}
                    onChange={(event) => setFilter(event.target.value)}
                  />
                  <kbd>⌘P</kbd>
                </div>
              )}
              <div className="file-list">
                {ws.toolsAvailable && view === 'files' && fileError && <p className="sidebar-empty" role="status">{fileError}{fileStatus === 'ready' ? ' Showing the last received files.' : ''}</p>}
                {ws.toolsAvailable && view === 'changes' && gitError && <p className="sidebar-empty" role="status">{gitError}{changes ? ' Showing the last received changes.' : ''}</p>}
                {!ws.toolsAvailable ? <p className="sidebar-empty" role="status">{unavailableTools}</p>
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
                ) : changes?.files.length ? (
                  changes.files
                    .filter((f) =>
                      f.path.toLowerCase().includes(filter.toLowerCase()),
                    )
                    .map((file) => (
                      <button
                        className={`tree-row change-row ${diff?.path === file.path ? 'selected' : ''}`}
                        key={file.path}
                        onClick={() => void selectDiff(file.path)}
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
                    ))
                ) : (
                  <p className="sidebar-empty">{changes ? 'Your working tree is clean.' : 'Git status unavailable.'}</p>
                )}
                {truncated && (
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
            </aside>
          </>
        )}
      </div>
      {recovery && (
        <div className="undo-toast">
          <span>Deleted {recovery.path}</span>
          <button
            onClick={() =>
              void act(async () => {
                const restored = await api.request('restoreFile', {
                  workspaceId: recovery.workspaceId,
                  recoveryId: recovery.recoveryId,
                });
                setRecovery(undefined);
                if (recovery.workspaceId === wsId) {
                  setFiles((current) => [...current, restored.path].sort());
                  openFile(restored.path);
                }
              })
            }
          >
            Undo
          </button>
          <IconButton
            label="Dismiss deletion notice"
            onClick={() => setRecovery(undefined)}
          >
            <X size={13} />
          </IconButton>
        </div>
      )}
      {modal === 'repositories' && <RepositoryPicker workspaces={snapshot?.workspaces || []}
        onClose={() => setModal(null)} onSelect={item => void activateWorkspace(item).then(ok => { if (ok) setModal(null); })} />}
      {fileAction && ws && (
        <FileActionModal
          workspaceId={ws.id}
          action={fileAction}
          onClose={() => setFileAction(undefined)}
          onDone={(result) => {
            const action = fileAction;
            setFileAction(undefined);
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
      {modal === 'appearance' && <SettingsPage onClose={() => setModal(null)} />}
      {modal === 'settings' && ws && (
        <SettingsModal
          workspace={ws}
          onClose={() => setModal(null)}
          onSave={async (values) => {
            setSnapshot(
              await api.request('settings', { workspaceId: ws.id, ...values }),
            );
            setModal(null);
          }}
        />
      )}
      {modal === 'review' && ws && <RunReview workspace={ws} onClose={() => setModal(null)} onContinue={(state) => { setSnapshot(state); setModal(null); }} />}
      {modal === 'import' && <LegacyImport onClose={() => setModal(null)} hasDrafts={(id) => buffers.some((buffer) => buffer.workspaceId === id && dirty(buffer)) || !!ui.drafts[id]} onImported={async (result, copyDrafts) => {
        let conflicts = 0;
        if (copyDrafts) {
          conflicts = (await copyWorkspaceDrafts(result.sourceId, result.workspaceId)).conflicts;
          setUI((current) => ({ ...current,
            drafts: { ...current.drafts, [result.workspaceId]: current.drafts[result.workspaceId] || current.drafts[result.sourceId] || '' },
            tabs: { ...current.tabs, [result.workspaceId]: [...new Set([...(current.tabs[result.workspaceId] ?? []), ...(current.tabs[result.sourceId] ?? [])])] },
          }));
        }
        setSnapshot(result.snapshot); updateUI({ activeWorkspace: result.workspaceId }); setModal(null);
        if (conflicts) setError(`${conflicts} existing file drafts were kept. Their original legacy drafts are also preserved.`);
      }} />}
    </div>
  );
}
function SettingsModal({
  workspace,
  onClose,
  onSave,
}: {
  workspace: Workspace;
  onClose: () => void;
  onSave: (
    values: Pick<
      Workspace,
      'provider' | 'permissionMode' | 'model' | 'runCommand' | 'effort'
    >,
  ) => Promise<void>;
}) {
  const [values, setValues] = useState({
    provider: workspace.provider,
    permissionMode: workspace.permissionMode,
    model: workspace.model,
    runCommand: workspace.runCommand,
    effort: workspace.effort ?? 'high',
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [models, setModels] = useState<AgentModelOption[]>([]);
  const [checking, setChecking] = useState(false);
  const [connection, setConnection] = useState('');
  const supportedEfforts = models.find((model) => model.id === values.model)?.efforts;
  const efforts = supportedEfforts?.length ? EFFORT_LEVELS.filter((effort) => effort === 'auto' || supportedEfforts.includes(effort)) : EFFORT_LEVELS;
  return (
    <Modal title={workspace.isolated ? "Worktree settings" : "Main settings"} onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          setBusy(true);
          void onSave(values).catch((cause) => {
            setError(errorText(cause));
            setBusy(false);
          });
        }}
      >
        <div className="form-row">
          <label>
            Agent
            <select
              value={values.provider}
              onChange={(event) =>
                setValues({
                  ...values,
                  provider: event.target.value as Workspace['provider'],
                  model: '',
                })
              }
            >
              <option value="codex">Codex</option>
              <option value="claude">Claude</option>
            </select>
          </label>
          <label>
            Effort
            <select value={values.effort} onChange={(event) => setValues({ ...values, effort: event.target.value })}>
              {efforts.map((effort) => <option key={effort} value={effort}>{effort}</option>)}
            </select>
          </label>
        </div>
        <p className="field-hint">
          Uses the provider login on your paired computer. Auto uses the
          provider’s automatic review; requests that still need you appear in
          chat.
        </p>
        <button
          type="button"
          className="quiet-button connection-check"
          disabled={checking}
          onClick={() => {
            setChecking(true);
            setError('');
            setConnection('');
            void api
              .request('providerModels', {
                workspaceId: workspace.id,
                provider: values.provider,
              })
              .then(
                (list) => {
                  setModels(list);
                  const defaultModel = list.find((model) => model.isDefault) ?? list[0];
                  if (defaultModel) setValues((current) => current.model ? current : { ...current, model: defaultModel.id, effort: defaultModel.defaultEffort ?? 'auto' });
                  setConnection(`Connected · ${list.length} models available`);
                },
                (cause) => setError(errorText(cause)),
              )
              .finally(() => setChecking(false));
          }}
        >
          {checking ? 'Checking connection…' : 'Check provider connection'}
        </button>
        {connection && <p className="connection-status">{connection}</p>}
        <label>
          Model
          <input
            list="provider-models"
            required
            placeholder="Provider default"
            value={values.model}
            maxLength={100}
            onChange={(event) =>
              setValues({ ...values, model: event.target.value })
            }
          />
          <datalist id="provider-models">
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </datalist>
        </label>
        <label>
          Run command
          <input
            placeholder="e.g. pnpm dev"
            disabled={!workspace.toolsAvailable}
            value={values.runCommand}
            maxLength={2000}
            onChange={(event) =>
              setValues({ ...values, runCommand: event.target.value })
            }
          />
        </label>
        <p className="field-hint">
          Runs in the working folder when you press Run. Nothing starts
          automatically.
        </p>
        <div className="settings-path">
          <span className="section-label">Working folder</span>
          <code>{workspace.path}</code>
        </div>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <footer>
          <button type="button" className="quiet-button" onClick={onClose}>
            Cancel
          </button>
          <button className="primary-button" disabled={busy || !workspace.writable}>
            {busy ? 'Saving…' : values.provider !== workspace.provider ? 'Save and switch agent' : 'Save settings'}
          </button>
        </footer>
      </form>
    </Modal>
  );
}
