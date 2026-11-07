import { BrandMark } from './BrandMark';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Columns2,
  CircleAlert,
  FileCode2,
  Folder,
  FolderOpen,
  FolderInput,
  GitBranch,
  GitCompareArrows,
  MessageSquare,
  MoreHorizontal,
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
import { EFFORT_LEVELS, type AgentModelOption } from '@lucidity/shared';
import type { Changes, FileDiff, Snapshot, Workspace } from '../src/protocol';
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

const statusLabel: Record<Workspace['status'], string> = {
  idle: 'Idle',
  running: 'Working',
  'needs-approval': 'Needs you',
  interrupted: 'Stopped',
  failed: 'Needs attention',
};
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
}
const defaultUI: UIState = {
  tabs: {},
  selected: {},
  drafts: {},
  terminal: false,
  left: true,
  right: true,
  content: {},
  sidebarWidth: 220,
  explorerWidth: 280,
  terminalHeight: 210,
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
        depth === 0
          ? nodes
              .filter((n) => ['src', 'app', 'renderer'].includes(n.name))
              .map((n) => n.path)
          : [],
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

export function App() {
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
  const [files, setFiles] = useState<string[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [changes, setChanges] = useState<Changes>();
  const [view, setView] = useState<'files' | 'changes' | 'search'>('files');
  const [editorView, setEditorView] = useState<'files' | 'changes'>('files');
  const [diff, setDiff] = useState<FileDiff>();
  const [compare, setCompare] = useState(false);
  const [filter, setFilter] = useState('');
  const [quick, setQuick] = useState(false);
  const [quickQuery, setQuickQuery] = useState('');
  const [modal, setModal] = useState<
    'task' | 'settings' | 'review' | 'import' | null
  >(null);
  const [busy, setBusy] = useState(false);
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
  const buffers = useBuffers();
  const latestUI = useRef(ui);
  latestUI.current = ui;
  const textarea = useRef<HTMLTextAreaElement>(null);
  const messagesEnd = useRef<HTMLDivElement>(null);
  const followChat = useRef(true);
  const activeWorkspace = useRef<string | undefined>(undefined);
  const diffRequest = useRef(0);
  const ws =
    snapshot?.workspaces.find((w) => w.id === snapshot.activeId) ||
    snapshot?.workspaces[0];
  const wsId = ws?.id;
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
      if (event.type === 'snapshot') setSnapshot(event.snapshot);
      if (event.type === 'hostError') setError(event.message);
      if (event.type === 'prepareClose')
        void (async () => {
          try {
            localStorage.setItem('workbench', JSON.stringify(latestUI.current));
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
    try {
      localStorage.setItem('workbench', JSON.stringify(ui));
    } catch {
      setError(
        'Could not preserve the chat draft. Save or copy it before closing the app.',
      );
    }
  }, [ui]);
  useEffect(() => {
    if (!wsId || !ws?.toolsAvailable) return;
    let stale = false;
    let polling = false;
    followChat.current = true;
    setFileAction(undefined);
    setSplitPath(undefined);
    setDelivery(false);
    setModal((current) => (current === 'import' ? current : null));
    setFiles([]);
    setChanges(undefined);
    setDiff(undefined);
    setEditorView('files');
    setFilter('');
    setCompare(false);
    const refresh = async () => {
      if (polling) return;
      polling = true;
      try {
        const [index, status] = await Promise.all([
          api.request('files', { workspaceId: wsId }),
          api.request('changes', { workspaceId: wsId }),
        ]);
        if (stale) return;
        setFiles((current) =>
          current.length === index.paths.length &&
          current.every((file, i) => file === index.paths[i])
            ? current
            : index.paths,
        );
        setTruncated(index.truncated);
        setChanges(status);
        await refreshBuffers(wsId);
      } catch (cause) {
        if (!stale) setError(errorText(cause));
      } finally {
        polling = false;
      }
    };
    void refresh();
    const timer = setInterval(() => void refresh(), 2500);
    return () => {
      stale = true;
      clearInterval(timer);
    };
  }, [wsId, ws?.toolsAvailable]);
  useEffect(() => {
    if (!wsId || !selected || !ready) return;
    void act(() => openBuffer(wsId, selected));
  }, [wsId, selected, ready]);
  useEffect(() => {
    if (content === 'conversation' && followChat.current)
      messagesEnd.current?.scrollIntoView({ block: 'end' });
  }, [wsId, content, ws?.messages.length, ws?.messages.at(-1)?.text.length]);
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey) {
        if (event.shiftKey && event.key.toLowerCase() === 'f') {
          event.preventDefault();
          setView('search');
          setUI((current) => ({ ...current, right: true }));
        }
        if (event.key.toLowerCase() === 'p') {
          event.preventDefault();
          setQuick(true);
          setQuickQuery('');
        }
        if (event.key.toLowerCase() === 's' && buffer) {
          event.preventDefault();
          void act(() => saveBuffer((focusedBuffer() || buffer).key));
        }
        if (event.key === '`') {
          event.preventDefault();
          setUI((current) => ({ ...current, terminal: !current.terminal }));
        }
        if (event.code === 'KeyB' || event.key.toLowerCase() === 'b') {
          event.preventDefault();
          setUI((current) =>
            event.altKey
              ? { ...current, right: !current.right }
              : { ...current, left: !current.left },
          );
        }
      }
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, [buffer]);
  useEffect(() => {
    if (!wsId || editorView !== 'changes' || !diff) return;
    let stale = false;
    const timer = setInterval(() => {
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
    }, 2500);
    return () => {
      stale = true;
      clearInterval(timer);
    };
  }, [wsId, editorView, diff?.path]);
  function openFile(file: string) {
    if (!wsId) return;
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
    if (!wsId) return;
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
    const state = await act(() => api.request('chooseRepository', undefined));
    if (state) setSnapshot(state);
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
  async function send() {
    if (!wsId || busy || !ws?.canSend) return;
    const id = wsId;
    const draft = ui.drafts[id] || '';
    const attached = attachments[id];
    if (!draft.trim()) return;
    const text = attached
      ? `${draft}\n\nAttached selection from ${attached.path}:${attached.start}-${attached.end} (disk version ${attached.version}; selection may include unsaved edits):\n\n\`\`\`\n${attached.text}\n\`\`\``
      : draft;
    followChat.current = true;
    setBusy(true);
    const state = await act(() =>
      api.request('send', { workspaceId: id, text }),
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
    }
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

  return (
    <div
      style={
        {
          '--sidebar-width': `${ui.sidebarWidth}px`,
          '--explorer-width': `${ui.explorerWidth}px`,
          '--terminal-height': `${ui.terminalHeight}px`,
        } as React.CSSProperties
      }
      className={`workbench ${api?.platform === 'darwin' ? 'mac' : ''}`}
    >
      <header className="titlebar">
        <div className="brand">
          <BrandMark />
          <strong>
            Lucidity <span>Code</span>
          </strong>
        </div>
        <div className="titlebar-center">
          {ws ? (
            <>
              <GitBranch size={12} />
              <span>{changes?.branch || ws.branch}</span>
            </>
          ) : (
            'A place for your code'
          )}
        </div>
        <div className="window-actions">
          <IconButton
            label="Toggle worktrees · ⌘B"
            onClick={() => updateUI({ left: !ui.left })}
          >
            {ui.left ? (
              <PanelLeftClose size={16} />
            ) : (
              <PanelLeftOpen size={16} />
            )}
          </IconButton>
          <IconButton
            label="Toggle files · ⌘⌥B"
            onClick={() => updateUI({ right: !ui.right })}
          >
            {ui.right ? (
              <PanelRightClose size={16} />
            ) : (
              <PanelRightOpen size={16} />
            )}
          </IconButton>
        </div>
      </header>
      <ConnectionBar />
      {error && (
        <div className="error-banner" role="alert">
          <span>{error}</span>
          <IconButton label="Dismiss message" onClick={() => setError('')}>
            <X size={14} />
          </IconButton>
        </div>
      )}
      <div className="workspace-layout">
        {ui.left && (
          <aside className="sidebar">
            <div className="project-heading">
              <span className="project-icon">
                <Code2 size={18} />
              </span>
              <div>
                <strong>
                  {ws ? ws.repoPath.split(/[\\/]/).pop() : 'Repositories'}
                </strong>
                <span>On your paired computer</span>
              </div>
              <IconButton
                label="Refresh repositories"
                onClick={() => void openRepo()}
              >
                <FolderOpen size={15} />
              </IconButton>
            </div>
            <div className="section-heading">
              <span className="section-label">Worktrees</span>
              <span className="count">{snapshot?.workspaces.length || 0}</span>
              <div className="spacer" />
              <IconButton label="Import old desktop work" onClick={() => setModal('import')}><FolderInput size={15} /></IconButton>
              <IconButton label="New worktree" onClick={() => setModal('task')}>
                <Plus size={15} />
              </IconButton>
            </div>
            <div className="workspace-list">
              {snapshot?.workspaces.map((item) => (
                <button
                  className={`workspace-row ${item.id === wsId ? 'selected' : ''}`}
                  key={item.id}
                  onClick={() =>
                    void act(async () =>
                      setSnapshot(
                        await api.request('activate', { workspaceId: item.id }),
                      ),
                    )
                  }
                >
                  <span className={`workspace-dot ${item.status}`} />
                  <div>
                    <strong>{item.name}</strong>
                    <span>
                      {item.id === wsId
                        ? statusLabel[item.status]
                        : item.branch}
                    </span>
                  </div>
                  {item.isolated && <GitBranch size={12} />}
                </button>
              ))}
            </div>
            <button
              className="new-task"
              disabled={!ws}
              onClick={() => setModal('task')}
            >
              <Plus size={14} /> New worktree <span>Isolated branch</span>
            </button>
            <footer className="sidebar-footer">
              <span className="local-dot" />
              <span>Paired computer</span>
              <div className="spacer" />
              <IconButton
                label={ws?.isolated ? 'Worktree settings' : 'Main settings'}
                onClick={() => setModal('settings')}
              >
                <Settings2 size={15} />
              </IconButton>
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
          <header className="workspace-header">
            <div>
              <div className="eyebrow">
                {ws ? (ws.isolated ? 'Worktree' : 'Main') : 'Repository'}
              </div>
              <h1>{ws?.name || 'Choose a repository'}</h1>
            </div>
            <div className="spacer" />
            {ws && (
              <>
                <span className={`status-label ${ws.status}`}>
                  <span className={`workspace-dot ${ws.status}`} />
                  {statusLabel[ws.status]}
                </span>
                <button
                  className="quiet-button"
                  onClick={() => {
                    if (!ws.runCommand) setModal('settings');
                    else {
                      void act(async () => {
                        await api.request('run', { workspaceId: ws.id });
                        setTerminalKind('run');
                        setRunVersion((current) => current + 1);
                        updateUI({ terminal: true });
                      });
                    }
                  }}
                >
                  <Play size={13} /> Run
                </button>
              </>
            )}
          </header>
          {!ws ? (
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
                Load repositories
              </button>
              <div className="welcome-footnote">
                Files and commands stay on your paired computer.
              </div>
            </div>
          ) : (
            <div className="work-area">
              <div className="editor-tabs">
                <button
                  className={`file-tab ${content === 'conversation' ? 'active' : ''}`}
                  aria-pressed={content === 'conversation'}
                  onClick={showConversation}
                >
                  <MessageSquare size={13} /> Conversation
                  {working && <span className={`workspace-dot ${ws.status}`} />}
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
                <div className="spacer" />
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
              </div>
              <div className="editor-column" hidden={content !== 'editor'}>
                <div className="breadcrumbs">
                  <span>{ws.name}</span>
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
                        disabled={!dirty(buffer) || buffer.saving}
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
                  className={`editor-surface ${split && editorView !== 'changes' && !compare ? 'split' : ''}`}
                >
                  {editorView === 'changes' ? (
                    diff ? (
                      <DiffEditor diff={diff} />
                    ) : (
                      <div className="editor-empty">
                        <GitCompareArrows size={28} />
                        <h2>
                          {changes?.files.length
                            ? 'See what changed.'
                            : 'A clean working tree.'}
                        </h2>
                        <p>
                          {changes?.files.length
                            ? 'Choose a file in Changes to review its diff.'
                            : 'Your edits and the agent’s changes will appear here.'}
                        </p>
                      </div>
                    )
                  ) : compareDiff ? (
                    <DiffEditor diff={compareDiff} />
                  ) : buffer ? (
                    <div className="editor-pane">
                      <CodeEditor
                        buffer={buffer}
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
                      <h2>Start with the code.</h2>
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
                  {split && editorView !== 'changes' && !compare && buffer && (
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
                          {tabs.map((file) => (
                            <option key={file} value={file}>
                              {file}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="split-code">
                        <CodeEditor
                          buffer={splitBuffer || buffer}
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
                <header className="chat-header">
                  <span className="agent-mark"><BrandMark size={14} /></span>
                  <strong>Agent</strong>
                  <span className="muted">
                    {ws.provider === 'codex' ? 'Codex' : 'Claude'}
                  </span>
                  <div className="spacer" />
                  <IconButton
                    label="Agent settings"
                    onClick={() => setModal('settings')}
                  >
                    <MoreHorizontal size={17} />
                  </IconButton>
                </header>
                <div
                  className="messages"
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
                      <span className="eyebrow">{ws.isolated ? 'In this worktree' : 'In Main'}</span>
                      <h2>Agent conversation.</h2>
                      <p>
                        Describe a change, ask a question, or select code and
                        press <kbd>⌘L</kbd> to bring it here.
                      </p>
                      <div className="context-note">
                        <GitBranch size={13} />
                        <span>{ws.branch}</span>
                      </div>
                    </div>
                  )}
                  {ws.messages.map((message) => (
                    <article
                      key={message.id}
                      className={`message ${message.role}`}
                    >
                      <div className="message-meta">
                        <span>
                          {message.role === 'user'
                            ? 'You'
                            : message.provider === 'claude'
                              ? 'Claude'
                              : message.role === 'notice'
                                ? 'Lucidity'
                                : message.provider === 'codex' ? 'Codex' : 'Agent'}
                        </span>
                        {message.at !== undefined && <time>
                          {new Date(message.at).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </time>}
                      </div>
                      {message.text ? (
                        <Markdown
                          components={{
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
                      ) : (
                        <span className="thinking">
                          {working ? 'Working…' : 'No response received.'}
                        </span>
                      )}
                    </article>
                  ))}
                  {ws.activity && (
                    <div className="activity">
                      <span className={`workspace-dot ${ws.status}`} />
                      {ws.activity}
                    </div>
                  )}
                  {ws.error && (
                    <div className="turn-error" role="status">
                      {ws.error}
                    </div>
                  )}
                  <div ref={messagesEnd} />
                </div>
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
                {ws.queue.length > 0 && (
                  <div className="queue">
                    <div>
                      <span className="section-label">
                        {ws.queuePaused ? 'Paused queue' : 'Up next'} ·{' '}
                        {ws.queue.length}
                      </span>
                    </div>
                    {ws.queue.map((prompt) => (
                      <div key={prompt.id}>
                        <span>{prompt.text}</span>
                        <IconButton
                          label="Remove queued message"
                          onClick={() =>
                            void act(async () =>
                              setSnapshot(
                                await api.request('dropQueued', {
                                  workspaceId: ws.id,
                                  promptId: prompt.id,
                                }),
                              ),
                            )
                          }
                        >
                          <X size={12} />
                        </IconButton>
                      </div>
                    ))}
                  </div>
                )}
                {ws.reviewRequestId && <div className="approval"><strong>This turn needs review before continuing.</strong><button className="quiet-button" disabled={!ws.writable} onClick={() => setModal('review')}>Review interrupted work</button></div>}
                <div className="composer">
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
                          void send();
                        }
                      }}
                    />
                    <div className="composer-actions">
                      <button
                        className="mode-button"
                        title="Agent and approval settings"
                        onClick={() => setModal('settings')}
                      >
                        <span className="local-dot" />
                        {ws.permissionMode === 'auto' ? 'Auto' : 'Ask'}
                        <ChevronDown size={11} />
                      </button>
                      <div className="spacer" />
                      {working && (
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
                        title={working ? 'Queue follow-up' : 'Send message'}
                        aria-label={
                          working ? 'Queue follow-up' : 'Send message'
                        }
                        disabled={busy || !ws.canSend || !(ui.drafts[ws.id] || '').trim()}
                        onClick={() => void send()}
                      >
                        {working ? <Plus size={17} /> : <ArrowUp size={17} />}
                      </button>
                    </div>
                  </div>
                  <div className="composer-footnote">
                    {!ws.writable ? 'Viewing. Use on this device to make changes.' : ws.historyLoading ? 'Loading saved conversation…' : working
                      ? 'Follow-ups wait for this turn to finish.'
                      : 'Same conversation on every device.'}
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
                  <span className="count">{changes?.files.length || 0}</span>
                </button>
                <div className="spacer" />
                <IconButton
                  label="Search in files · ⌘⇧F"
                  onClick={() => setView('search')}
                  active={view === 'search'}
                >
                  <Search size={13} />
                </IconButton>
                <IconButton
                  label="New file"
                  onClick={() => setFileAction({ kind: 'create', path: '' })}
                >
                  <Plus size={13} />
                </IconButton>
              </div>
              {view !== 'search' && (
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
                {view === 'search' && wsId ? (
                  <SearchPanel
                    key={wsId}
                    workspaceId={wsId}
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
                  <p className="sidebar-empty">Your working tree is clean.</p>
                )}
                {truncated && (
                  <p className="sidebar-empty">Showing the first 15,000 files.</p>
                )}
              </div>
              {view === 'changes' && (
                <div className="change-actions">
                  <button
                    className="quiet-button"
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
      {fileAction && ws && (
        <FileActionModal
          workspaceId={ws.id}
          action={fileAction}
          onClose={() => setFileAction(undefined)}
          onDone={(result) => {
            const action = fileAction;
            setFileAction(undefined);
            if (action.kind !== 'create') {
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
        >
          <div className="quick-input">
            <Search size={16} />
            <input
              autoFocus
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
      {modal === 'task' && ws && (
        <TaskModal
          workspace={ws}
          onClose={() => setModal(null)}
          onCreate={async (name) => {
            const state = await api.request('newTask', {
              workspaceId: ws.id,
              name,
            });
            setSnapshot(state);
            setModal(null);
          }}
        />
      )}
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
        setSnapshot(result.snapshot); setModal(null);
        if (conflicts) setError(`${conflicts} existing file drafts were kept. Their original legacy drafts are also preserved.`);
      }} />}
    </div>
  );
}
function TaskModal({
  workspace,
  onClose,
  onCreate,
}: {
  workspace: Workspace;
  onClose: () => void;
  onCreate: (name: string) => Promise<void>;
}) {
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Modal title="New worktree" onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          setBusy(true);
          void onCreate(name.trim()).catch((cause) => {
            setError(errorText(cause));
            setBusy(false);
          });
        }}
      >
        <p>Create a separate branch and working copy for this change.</p>
        <label>
          Worktree name
          <input
            autoFocus
            required
            maxLength={100}
            placeholder="What are you working on?"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <div className="form-note">
          <GitBranch size={14} />
          <span>
            Starts from the repository’s configured base branch on your paired computer.
          </span>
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
          <button className="primary-button" disabled={busy || !name.trim()}>
            {busy ? 'Creating…' : 'Create worktree'}
          </button>
        </footer>
      </form>
    </Modal>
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
