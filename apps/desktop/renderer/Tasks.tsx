import { useDesktopCommands } from './useDesktopCommands';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { z } from 'zod';
import { uuidv7 } from 'uuidv7';
import { Check, Circle, Inbox, CalendarDays, ListTodo, Plus, RefreshCw, Search, Maximize2, Minimize2, ChevronRight, Flag, Folder, UserRound, X } from 'lucide-react';
import { taskIdentifier, type Task, type Project, type Milestone, type Comment, type UpdateTask } from '@lucidity/shared';
import type { TaskFilter, TaskPage } from '../src/taskService';
import { api, errorText } from './api';
import { useDraft } from './personalDrafts';
import { ResizeHandle } from './ResizeHandle';
import { TaskDescription } from './TaskDescription';
import { TaskActivity } from './TaskActivity';
import './personal.css';
import './tasks.css';

const captureSchema = z.object({ id: z.string(), text: z.string() });
const emptyCapture = () => ({ id: uuidv7(), text: '' });
const statusLabel = (status: Task['status']) => ({ pending: 'To do', in_progress: 'In progress', completed: 'Completed', blocked: 'Blocked', deferred: 'Deferred' }[status]);
const dateInput = (value: Date | null | undefined) => {
  if (!value) return '';
  const date = new Date(value);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};
const minNavigation = 156;
const minList = 320;
const minDetail = 440;
const splitThreshold = 1040;

function useTaskPanes() {
  const layout = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [preferredNavigation, setNavigation] = useState(204);
  const [preferredList, setList] = useState<number>();
  useLayoutEffect(() => {
    const element = layout.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const split = width >= splitThreshold;
  const navigationMax = split ? Math.min(300, width - minList - minDetail - 8) : 240;
  const navigation = Math.min(preferredNavigation, navigationMax);
  const listMax = Math.max(minList, width - navigation - minDetail - 8);
  const list = Math.min(preferredList ?? Math.max(364, Math.min(530, Math.round((width - navigation) * .33))), listMax);
  return { layout, split, navigation, navigationMax, setNavigation, list, listMax, setList };
}

function canEdit(task: Task, projects: Project[]) {
  return !task.projectId || ['owner', 'edit'].includes(projects.find(p => p.id === task.projectId)?.userAccess ?? '');
}
export function Tasks({ accountId, active, projectRequest, taskRequest }: { projectRequest?: { id: string; sequence: number }; taskRequest?: { id: string; sequence: number }; accountId: string; active: boolean }) {
  const [projectsLoading, setProjectsLoading] = useState(true), [projectsError, setProjectsError] = useState('');
  const handledProject = useRef<number | undefined>(undefined), handledTask = useRef<number | undefined>(undefined);
  const heading = useRef<HTMLHeadingElement>(null);
  const [projects, setProjects] = useState<Project[]>([]), [milestones, setMilestones] = useState<Milestone[]>([]);
  const [view, setView] = useState('all'), [milestone, setMilestone] = useState('');
  const [query, setQuery] = useState(''), [search, setSearch] = useState(''), [showCompleted, setShowCompleted] = useState(false);
  const [page, setPage] = useState<TaskPage>({ tasks: [], total: 0, hasMore: false });
  const [selected, setSelected] = useState(''), [revision, refresh] = useState(0), [loading, setLoading] = useState(true);
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const [newGroup, setNewGroup] = useState<'project' | 'milestone'>(), [groupName, setGroupName] = useState('');
  const [capture, setCapture, draftError] = useDraft(`${accountId}:capture`, emptyCapture(), captureSchema.parse);
  const [captureOpen, setCaptureOpen] = useState(false), [captureError, setCaptureError] = useState('');
  const captureId = useId();
  const captureInput = useRef<HTMLInputElement>(null), captureButton = useRef<HTMLButtonElement>(null);
  const captureVersion = useRef(0);
  const request = useRef(0), mutation = useRef(false);
  const groupInput = useRef<HTMLInputElement>(null);
  const searchInput = useRef<HTMLInputElement>(null), opener = useRef<HTMLButtonElement | null>(null);
  const [focusRequest, requestFocus] = useState<'search' | 'opener' | 'heading' | 'capture-input' | 'capture-button' | null>(null);
  const panes = useTaskPanes();
  const [focused, setFocused] = useState(false);
  const dismissDetail = () => { setSelected(''); setFocused(false); };
  const closeDetail = () => { dismissDetail(); requestFocus('opener'); };
  const dismissCapture = () => { captureVersion.current++; setCaptureOpen(false); setCaptureError(''); };
  const cancelCapture = () => { dismissCapture(); requestFocus('capture-button'); };
  const startGroup = (kind: 'project' | 'milestone') => {
    dismissCapture(); setNewGroup(kind); setGroupName('');
  };
  useEffect(() => {
    if (!focusRequest) return;
    const targets = {
      heading: heading.current, opener: opener.current?.isConnected ? opener.current : searchInput.current,
      search: searchInput.current, 'capture-input': captureInput.current, 'capture-button': captureButton.current,
    };
    const target = targets[focusRequest];
    target?.focus(); if (focusRequest === 'search') searchInput.current?.select(); requestFocus(null);
  }, [focusRequest]);
  useDesktopCommands(command => {
    if (!active) return false;
    if (command === 'find' && searchInput.current?.getClientRects().length) {
      searchInput.current.focus({ preventScroll: true }); searchInput.current.select(); return true;
    }
    if (command === 'closeTab') { closeDetail(); return true; }
    if (command === 'search' || command === 'quickOpen') { dismissDetail(); dismissCapture(); requestFocus('search'); return true; }
    return false;
  });
  useEffect(() => { if (newGroup) { if (selected) dismissDetail(); else groupInput.current?.focus(); } }, [newGroup, selected]);
  const project = projects.find(p => p.id === view);
  const builtInView = ['inbox', 'today', 'all'].includes(view);
  const writable = builtInView || !!project && ['owner', 'edit'].includes(project.userAccess ?? '');
  const canCapture = writable && !query.trim() && !search;
  const showCapture = canCapture && captureOpen && !newGroup;
  const end = new Date(); end.setHours(23, 59, 59, 999);
  const filter: TaskFilter = { ...(view === 'inbox' ? { projectId: null } : !builtInView ? { projectId: view } : {}),
    ...(view === 'today' ? { dueBefore: end.toISOString() } : {}), ...(milestone ? { milestoneId: milestone } : {}), open: !showCompleted };
  const refreshList = () => refresh(n => n + 1);
  useEffect(() => { const timer = setTimeout(() => setSearch(query.trim()), 250); return () => clearTimeout(timer); }, [query]);
  useEffect(() => {
    if (!active) return;
    let stale = false; setProjectsLoading(true); setProjectsError('');
    void api.request('taskProjects', undefined).then(items => { if (!stale) setProjects(items.filter(p => !p.isArchived)); }, cause => { if (!stale) { setProjects([]); setProjectsError(errorText(cause)); } }).finally(() => { if (!stale) setProjectsLoading(false); });
    return () => { stale = true; };
  }, [active, revision, projectRequest]);
  useEffect(() => {
    setMilestones([]); if (!project) return;
    let stale = false;
    void api.request('taskMilestones', { projectId: project.id }).then(items => { if (!stale) setMilestones(items); }, cause => { if (!stale) setError(errorText(cause)); });
    return () => { stale = true; };
  }, [project?.id, revision]);
  async function load(more = false) {
    const version = ++request.current; setLoading(true); setError('');
    try {
      const next = search ? await api.request('taskSearch', { query: search }).then(tasks => ({ tasks, total: tasks.length, hasMore: false }))
        : await api.request('taskList', { ...filter, offset: more ? page.tasks.length : 0 });
      if (version !== request.current) return;
      setPage(previous => ({ ...next, tasks: more ? [...previous.tasks, ...next.tasks.filter(t => !previous.tasks.some(p => p.id === t.id))] : next.tasks }));
    } catch (cause) { if (version === request.current) setError(errorText(cause)); }
    finally { if (version === request.current) setLoading(false); }
  }
  useEffect(() => {
    if (active) {
      if (!search && !builtInView && projectsLoading) { setLoading(true); }
      else if (!search && !builtInView && !project) { setPage({ tasks: [], total: 0, hasMore: false }); setLoading(false); }
      else void load();
    }
    return () => { request.current++; };
  }, [active, view, milestone, search, showCompleted, revision, project?.id, projectsLoading]);
  async function mutate(action: () => Promise<void>, onFailure: (message: string) => void = setError) {
    if (mutation.current) return; mutation.current = true; setBusy(true); setError('');
    try { await action(); refreshList(); } catch (cause) { onFailure(errorText(cause)); }
    finally { mutation.current = false; setBusy(false); }
  }
  const navigate = (next: string) => { dismissDetail(); dismissCapture(); setView(next); setMilestone(''); setQuery(''); setSearch(''); setPage({ tasks: [], total: 0, hasMore: false }); };
  useEffect(() => {
    if (!active || !projectRequest || handledProject.current === projectRequest.sequence) return;
    handledProject.current = projectRequest.sequence;
    navigate(projectRequest.id); setShowCompleted(false); setNewGroup(undefined); requestFocus('heading');
  }, [active, projectRequest]);
  useEffect(() => {
    if (!active || !taskRequest || handledTask.current === taskRequest.sequence) return;
    handledTask.current = taskRequest.sequence;
    dismissCapture(); opener.current = null; setFocused(false); setNewGroup(undefined); setSelected(taskRequest.id);
  }, [active, taskRequest]);
  const showList = !selected || (panes.split && !focused);
  return <div ref={panes.layout} className="personal-layout tasks-mode"
    data-view={focused ? 'focus' : selected ? (panes.split ? 'split' : 'detail') : 'list'}>
    <aside className="personal-sidebar" aria-label="Task navigation" style={{ flexBasis: panes.navigation }}>
      <div className="personal-section-label">Tasks</div>
      {([['inbox', 'Inbox', Inbox], ['today', 'Today', CalendarDays], ['all', 'All tasks', ListTodo]] as const).map(([key, name, Icon]) =>
        <button key={key} className={view === key ? 'selected' : ''} onClick={() => navigate(key)}><Icon size={16} />{name}</button>)}
      <div className="personal-section-label">Projects<button aria-label="New project" onClick={() => startGroup('project')}><Plus size={14} /></button></div>
      {projects.map(item => <button key={item.id} className={view === item.id ? 'selected' : ''} onClick={() => navigate(item.id)}><span className="project-color" style={{ background: item.color ?? undefined }} /><span>{item.name}</span></button>)}
    </aside>
    {!focused && <ResizeHandle direction="horizontal" label="Resize task navigation" value={panes.navigation} min={minNavigation} max={panes.navigationMax} onChange={panes.setNavigation} />}
    <main className="personal-main task-list-panel" hidden={!showList} style={selected ? { flexBasis: panes.list } : undefined}>
      <div className="tasks-list-frame">
      <header className="tasks-list-header">
        <div className="tasks-heading"><h1 ref={heading} tabIndex={-1}>{search ? 'Search results' : project?.name ?? ({ inbox: 'Inbox', today: 'Today', all: 'All tasks' }[view] ?? (projectsLoading ? 'Project' : 'Project unavailable'))}</h1><span className="tasks-count" aria-live="polite">{loading ? 'Loading…' : `${page.total}${search && page.total >= 50 ? '+' : ''} tasks`}</span></div>
        <div className="tasks-list-tools">
          <label className="personal-search"><Search size={15} /><input ref={searchInput} aria-label="Search all tasks" placeholder="Search all tasks" value={query} onChange={event => {
            setQuery(event.target.value);
            if (event.target.value.trim()) dismissCapture();
          }} />{query && <button aria-label="Clear search" onClick={() => { setQuery(''); searchInput.current?.focus(); }}><X size={14} /></button>}</label>
          <button aria-label="Refresh tasks" title="Refresh tasks" disabled={loading} onClick={refreshList}><RefreshCw size={15} /></button>
          {canCapture && <button ref={captureButton} className="tasks-new-task" type="button" aria-expanded={showCapture}
            aria-controls={showCapture ? captureId : undefined} disabled={busy || !!newGroup}
            onClick={() => {
              if (showCapture) cancelCapture();
              else { setCaptureOpen(true); requestFocus('capture-input'); }
            }}><Plus size={14} aria-hidden="true" />New task</button>}
        </div>
      </header>
      <div className="personal-filters tasks-list-filters">
        {project && <><select aria-label="Milestone" value={milestone} onChange={e => setMilestone(e.target.value)}><option value="">All milestones</option>{milestones.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</select>{writable && <button aria-label="New milestone" title="New milestone" onClick={() => startGroup('milestone')}><Plus size={15} /></button>}</>}
        {!search && <label><input type="checkbox" checked={showCompleted} onChange={e => setShowCompleted(e.target.checked)} /> Show completed</label>}
        {!writable && <span className="tasks-access">Read-only project</span>}
      </div>
      {newGroup && <form className="personal-capture tasks-capture" onSubmit={e => { e.preventDefault(); void mutate(async () => {
        if (newGroup === 'project') { const created = await api.request('taskProjectCreate', { name: groupName }); setProjects(p => [...p, created]); navigate(created.id); }
        else if (project) { const created = await api.request('taskMilestoneCreate', { projectId: project.id, name: groupName }); setMilestone(created.id); }
        setNewGroup(undefined); setGroupName('');
      }); }}><input ref={groupInput} autoFocus aria-label={`New ${newGroup} name`} placeholder={`New ${newGroup} name`} value={groupName} disabled={busy} onChange={e => setGroupName(e.target.value)} /><button disabled={busy || !groupName.trim()}>Create</button><button type="button" aria-label="Cancel creation" onClick={() => setNewGroup(undefined)}><X size={14} /></button></form>}
      {showCapture && <>
        <form id={captureId} className="personal-capture tasks-capture" aria-label="Quick add task" onSubmit={event => {
          event.preventDefault();
          const title = capture.text.trim();
          if (busy || !title) return;
          const version = captureVersion.current;
          setCaptureError('');
          void mutate(async () => {
            const created = await api.request('taskCreate', { id: capture.id, title, projectId: project?.id ?? null, milestoneId: milestone || null,
              ...(view === 'today' ? { dueDate: new Date() } : {}), captureContext: { capturedAt: new Date().toISOString(), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, source: 'app' } });
            setCapture(emptyCapture());
            if (captureVersion.current !== version) return;
            dismissCapture();
            opener.current = captureButton.current;
            setSelected(created.id);
          }, message => {
            if (captureVersion.current !== version) return;
            setCaptureError(message);
            requestFocus('capture-input');
          });
        }} onKeyDown={event => {
          if (event.key !== 'Escape' || busy || event.nativeEvent.isComposing) return;
          event.preventDefault();
          event.stopPropagation();
          cancelCapture();
        }}>
          <input ref={captureInput} aria-label="New task" aria-describedby={captureError ? `${captureId}-error` : undefined} placeholder="Add a task…"
            maxLength={500} disabled={busy} value={capture.text} onChange={event => setCapture({ ...capture, text: event.target.value })} />
          <button disabled={busy || !capture.text.trim()}>Add</button>
          <button type="button" disabled={busy} onClick={cancelCapture}>Cancel</button>
        </form>
        {captureError && <p id={`${captureId}-error`} className="personal-error" role="alert">{captureError}</p>}
      </>}
      {!search && !builtInView && !projectsLoading && !project && <p className="personal-error" role="alert">{projectsError || 'This project is unavailable. Your access may have changed or the project may be archived.'}</p>}
      {(error || draftError || (builtInView && projectsError)) && <p className="personal-error" role="alert">{error || draftError || projectsError}</p>}
      <div className="personal-scroll tasks-list-scroll" aria-label="Task list" aria-busy={loading}>
        {!page.tasks.length && <p className="personal-empty">{loading ? 'Loading tasks…' : error ? 'Tasks could not load. Try Refresh.' : search ? 'No matching tasks.' : !writable ? 'No tasks are visible in this project.' : showCompleted ? 'No tasks here yet. Add your first task above.' : 'No open tasks. Add a task or show completed work.'}</p>}
        {page.tasks.map(task => {
          const taskProject = projects.find(p => p.id === task.projectId);
          const dueDate = task.dueDate && new Date(task.dueDate);
          return <div className={`task-row ${selected === task.id ? 'selected' : ''}`} key={task.id}>
          <button className={`task-check ${task.status === 'completed' ? 'complete' : ''}`} aria-label={`${task.status === 'completed' ? 'Reopen' : 'Complete'} ${task.title}`} disabled={busy || !canEdit(task, projects)} onClick={() => void mutate(async () => {
            if (task.recurringFrequency && !task.currentOccurrenceId) throw Error('Open this repeating task to load its current occurrence.');
            await api.request('taskComplete', { id: task.id, state: task.status === 'completed' ? 'pending' : 'completed', occurrenceId: task.currentOccurrenceId ?? undefined });
          })}>{task.status === 'completed' ? <Check size={16} /> : <Circle size={17} />}</button>
          <button className="task-row-body" aria-current={selected === task.id ? 'true' : undefined} onClick={e => { opener.current = e.currentTarget; setSelected(task.id); }}>
            <span className={`tasks-row-title ${task.status === 'completed' ? 'task-completed' : ''}`}>{task.title}</span>
            <span className="tasks-row-context">
              {taskProject && !project && <span className="tasks-row-project"><span className="project-color" style={{ background: taskProject.color ?? undefined }} />{taskProject.name}</span>}
              {task.taskNumber != null && <span>{taskIdentifier(taskProject?.key, task.taskNumber) ?? `#${task.taskNumber}`}</span>}
              {task.status !== 'pending' && <span className="tasks-row-status" data-status={task.status}>{statusLabel(task.status)}</span>}
              {dueDate && <time dateTime={dueDate.toISOString()} title={`Due ${dueDate.toLocaleDateString()}`}><CalendarDays size={12} aria-hidden="true" /><span className="tasks-sr-only">Due </span>{dueDate.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</time>}
              {task.subtaskTotal ? <span>{task.subtaskCompleted ?? 0}/{task.subtaskTotal} subtasks</span> : null}
              {task.recurringFrequency && <span>Repeats {task.recurringFrequency}</span>}
              {task.assignee && <span>{task.assignee.name}</span>}
            </span>
          </button>
        </div>; })}
        {page.hasMore && <button className="personal-load" disabled={loading} onClick={() => void load(true)}>Load more</button>}
        {search && page.tasks.length >= 50 && <p className="personal-hint">Search returns up to 50 matches. Refine your search to find more.</p>}
      </div>
      </div>
    </main>
    {selected && showList && <ResizeHandle direction="horizontal" label="Resize task list" value={panes.list} min={minList} max={panes.listMax} onChange={panes.setList} />}
    {selected && <TaskDetail key={selected} accountId={accountId} id={selected} projects={projects} onClose={closeDetail} onChange={refreshList} onSelect={setSelected}
      workspace={{ focused, toggleFocus: () => setFocused(value => !value) }} />}
  </div>;
}

const editsSchema = z.object({ title: z.string(), description: z.string(), projectId: z.string().nullable(), milestoneId: z.string().nullable(),
  dueDate: z.string(), recurringFrequency: z.enum(['daily', 'weekly', 'monthly', 'yearly']).nullable(), priority: z.number() });
const taskDraftSchema = editsSchema.extend({ base: editsSchema });
export function TaskDetail({ accountId, id, projects, onClose, onChange, onSelect, referencedCommentId, workspace }: { accountId: string; id: string; projects?: Project[]; onClose: () => void; onChange: () => void; onSelect: (id: string) => void; referencedCommentId?: string; workspace?: { focused: boolean; toggleFocus: () => void } }) {
  const [task, setTask] = useState<Task>(), [loadedProjects, setLoadedProjects] = useState<Project[]>(), [error, setError] = useState(''), [revision, retry] = useState(0);
  const closeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => { closeButton.current?.focus(); }, [id]);
  useEffect(() => {
    let stale = false; setError('');
    void Promise.all([api.request('taskGet', { id }), projects ?? api.request('taskProjects', undefined)]).then(([value, accessibleProjects]) => { if (!stale) { setTask(value); setLoadedProjects(accessibleProjects); } }, e => { if (!stale) setError(errorText(e)); });
    return () => { stale = true; };
  }, [id, revision, projects]);
  const project = (projects ?? loadedProjects)?.find(item => item.id === task?.projectId);
  const identifier = taskIdentifier(project?.key, task?.taskNumber) ?? (task?.taskNumber ? `Task #${task.taskNumber}` : 'Task');
  return <aside className="personal-layout task-detail tasks-detail-panel" aria-label="Task details">
    <div className="personal-toolbar tasks-detail-header"><span className="tasks-detail-identity">{workspace && project && <><span className="project-color" style={{ background: project.color ?? undefined }} /><span>{project.name}</span><ChevronRight size={12} aria-hidden="true" /></>}{workspace ? identifier : task?.taskNumber ? `Task #${task.taskNumber}` : 'Task'}</span><div className="tasks-detail-tools">
      {workspace && <button type="button" aria-label="Task focus mode" aria-pressed={workspace.focused} title={workspace.focused ? 'Exit focus mode' : 'Focus task'} onClick={workspace.toggleFocus}>{workspace.focused ? <Minimize2 size={16} /> : <Maximize2 size={16} />}</button>}
      <button ref={closeButton} aria-label="Close task" title="Close task" onClick={onClose}><X size={16} /></button>
    </div></div>
    {error ? <div className="tasks-detail-error"><p role="alert" className="personal-error">{error}</p><button onClick={() => retry(n => n + 1)}>Retry task</button></div> : task && loadedProjects ? <TaskEditor key={id} {...{ accountId, task, onClose, onChange, onSelect, referencedCommentId }} projects={projects ?? loadedProjects} onTask={setTask} inWorkspace={!!workspace} /> : <p className="personal-empty" role="status">Loading task…</p>}
  </aside>;
}
function TaskEditor({ accountId, task, projects, onClose, onChange, onSelect, onTask, referencedCommentId, inWorkspace }: { accountId: string; task: Task; projects: Project[]; onClose: () => void; onChange: () => void; onSelect: (id: string) => void; onTask: (task: Task) => void; referencedCommentId?: string; inWorkspace: boolean }) {
  const original = { title: task.title, description: task.description ?? '', projectId: task.projectId, milestoneId: task.milestoneId, dueDate: dateInput(task.dueDate), recurringFrequency: task.recurringFrequency, priority: task.priority };
  const [edits, setEdits, draftError, clearEdits] = useDraft(`${accountId}:task:${task.id}`, { ...original, base: original }, taskDraftSchema.parse);
  const [comment, setComment, commentError] = useDraft(`${accountId}:comment:${task.id}`, emptyCapture(), captureSchema.parse);
  const [child, setChild, childError] = useDraft(`${accountId}:child:${task.id}`, emptyCapture(), captureSchema.parse);
  const [milestones, setMilestones] = useState<Milestone[]>([]), [comments, setComments] = useState<Comment[]>([]), [children, setChildren] = useState<TaskPage>({ tasks: [], total: 0, hasMore: false });
  const [relatedLoading, setRelatedLoading] = useState(true);
  const [commentsError, setCommentsError] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [deleting, setDeleting] = useState(false), [revision, refresh] = useState(0);
  const lock = useRef(false), alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  const writable = canEdit(task, projects);
  useEffect(() => { let stale = false; setMilestones([]); if (edits.projectId) void api.request('taskMilestones', { projectId: edits.projectId }).then(items => { if (!stale) setMilestones(items); }, e => { if (!stale) setError(errorText(e)); }); return () => { stale = true; }; }, [edits.projectId]);
  useEffect(() => {
    let stale = false;
    setRelatedLoading(true);
    setCommentsError('');
    void Promise.allSettled([api.request('taskComments', { id: task.id }), api.request('taskList', { parentTaskId: task.id })]).then(([commentResult, childResult]) => {
      if (stale) return;
      if (commentResult.status === 'fulfilled') setComments(commentResult.value);
      else setCommentsError(errorText(commentResult.reason));
      if (childResult.status === 'fulfilled') setChildren(childResult.value);
      else setError(errorText(childResult.reason));
      setRelatedLoading(false);
    });
    return () => { stale = true; };
  }, [task.id, revision]);
  async function act(action: () => Promise<void>, reload = true) {
    if (lock.current) return; lock.current = true; setBusy(true); setError('');
    try { await action(); if (alive.current && reload) { refresh(n => n + 1); onChange(); } }
    catch (e) { if (alive.current) setError(errorText(e)); }
    finally { lock.current = false; if (alive.current) setBusy(false); }
  }
  const patch = (value: Partial<typeof edits>) => setEdits({ ...edits, ...value });
  const dirty = Object.keys(original).some(key => edits[key as keyof typeof original] !== edits.base[key as keyof typeof original]);
  const formId = useId();
  const errorNotice = useRef<HTMLParagraphElement>(null);
  const referencedComment = comments.find(c => c.id === referencedCommentId);
  const completeAction = <button disabled={busy || !writable || (!!task.recurringFrequency && !task.currentOccurrenceId)} onClick={() => void act(async () => {
    onTask(await api.request('taskComplete', {
      id: task.id,
      state: task.status === 'completed' ? 'pending' : 'completed',
      occurrenceId: task.currentOccurrenceId ?? undefined,
    }));
  })}>{inWorkspace && <Check size={14} />}{task.status === 'completed' ? 'Reopen task' : task.recurringFrequency ? 'Complete occurrence' : 'Complete task'}</button>;
  const statusControl = !task.recurringFrequency && <select aria-label="Task status" disabled={busy || !writable} value={task.status} onChange={e => void act(async () => {
    onTask(await api.request('taskUpdate', { id: task.id, changes: { status: e.target.value as Task['status'] } }));
  })}>{(['pending', 'in_progress', 'completed', 'blocked', 'deferred'] as const).map(status =>
    <option key={status} value={status}>{statusLabel(status)}</option>)}</select>;

  const projectField = <select aria-label="Project" value={edits.projectId ?? ''} disabled={!!task.parentTaskId} onChange={e => patch({ projectId: e.target.value || null, milestoneId: null })}>
    <option value="">Inbox</option>{projects.filter(p => p.userAccess !== 'view' || p.id === task.projectId).map(p => <option value={p.id} key={p.id}>{p.name}</option>)}
  </select>;
  const milestoneField = <select aria-label="Milestone" value={edits.milestoneId ?? ''} onChange={e => patch({ milestoneId: e.target.value || null })}>
    <option value="">None</option>{milestones.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
  </select>;
  const dueField = <input aria-label="Due date" type="date" value={edits.dueDate} onChange={e => patch({ dueDate: e.target.value })} />;
  const repeatField = <select aria-label="Repeat" value={edits.recurringFrequency ?? ''} onChange={e => patch({ recurringFrequency: (e.target.value || null) as typeof edits.recurringFrequency })}>
    <option value="">Never</option>{['daily', 'weekly', 'monthly', 'yearly'].map(f => <option key={f} value={f}>{f}</option>)}
  </select>;
  const priorityField = <select aria-label="Priority" value={edits.priority} onChange={e => patch({ priority: Number(e.target.value) })}>
    {![100, 500, 900].includes(edits.priority) && <option value={edits.priority}>Custom priority</option>}<option value={100}>Low</option><option value={500}>Normal</option><option value={900}>High</option>
  </select>;
  const parentLink = task.parentTaskId && <button type="button" className="personal-link" onClick={() => onSelect(task.parentTaskId!)}>Open parent task</button>;
  const commentComposer = writable && <form className={inWorkspace ? 'task-activity-composer' : undefined} onSubmit={event => {
    event.preventDefault();
    void act(async () => {
      await api.request('taskCommentCreate', { id: task.id, draftId: comment.id, content: comment.text });
      setComment(emptyCapture());
    });
  }}>
    <textarea aria-label="New comment" rows={3} placeholder="Write a comment…" value={comment.text} disabled={busy} onChange={event => setComment({ ...comment, text: event.target.value })} />
    <button disabled={busy || !comment.text.trim()}>Post comment</button>
  </form>;
  const editorError = error || draftError || commentError || childError || (!inWorkspace && commentsError);
  const saveActions = <><button form={formId} className="primary" disabled={!writable || busy || !edits.title.trim() || !dirty}>Save changes</button><button type="button" disabled={!writable || busy || !dirty} onClick={() => clearEdits({ ...original, base: original })}>Reset changes</button></>;
  return <div className="tasks-editor"><div className="tasks-detail-content"><div className="tasks-detail-document">
    {editorError && <p ref={errorNotice} tabIndex={-1} className="personal-error" role="alert">{editorError}</p>}
    {!writable && <p className="personal-hint">This project is read-only.</p>}
    {referencedCommentId && <section className="task-referenced-comment"><h2>Referenced comment</h2>{relatedLoading ? <p role="status">Loading comment…</p> : referencedComment ? <article className="task-comment"><small>{referencedComment.authorName ?? (referencedComment.authorKind === 'agent' ? 'Lucid' : 'You')}</small><p>{referencedComment.content}</p></article> : <p className="personal-hint">This comment is no longer available.</p>}</section>}
    {inWorkspace ? <div className="tasks-document-status" data-status={task.status}>{statusControl || statusLabel(task.status)}</div>
      : <div className="personal-actions tasks-status-actions">{completeAction}{statusControl}</div>}
    <form id={formId} onSubmit={e => { e.preventDefault(); void act(async () => {
      const changes: UpdateTask = {};
      for (const key of Object.keys(original) as (keyof typeof original)[]) if (edits[key] !== edits.base[key] && original[key] !== edits.base[key] && edits[key] !== original[key]) throw Error('This task changed since the draft was started. Copy your edits before resetting changes.');
      for (const key of ['title', 'description', 'projectId', 'milestoneId', 'recurringFrequency', 'priority'] as const) if (edits[key] !== edits.base[key]) Object.assign(changes, { [key]: edits[key] });
      if (edits.dueDate !== edits.base.dueDate) changes.dueDate = edits.dueDate ? new Date(`${edits.dueDate}T12:00:00`) : null;
      if (changes.recurringFrequency) changes.recurrenceTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const next = await api.request('taskUpdate', { id: task.id, changes }); onTask(next);
      const saved = { title: next.title, description: next.description ?? '', projectId: next.projectId, milestoneId: next.milestoneId, dueDate: dateInput(next.dueDate), recurringFrequency: next.recurringFrequency, priority: next.priority };
      clearEdits({ ...saved, base: saved });
    }); }}><fieldset disabled={!writable || busy}>
      <label className="tasks-title-field">Title<textarea aria-label="Task title" value={edits.title} rows={2} maxLength={500} onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); if (dirty && edits.title.trim() && !busy) e.currentTarget.form?.requestSubmit(); } }} onChange={e => patch({ title: e.target.value })} /></label>
      {inWorkspace ? <TaskDescription value={edits.description} disabled={!writable || busy} onChange={description => patch({ description })} onError={setError} />
        : <><label>Description<textarea aria-label="Task description" value={edits.description} rows={3} onChange={e => patch({ description: e.target.value })} /></label>
          <div className="personal-fields"><label>Project{projectField}</label><label>Milestone{milestoneField}</label>
            <label>Due date{dueField}</label><label>Repeat{repeatField}</label><label>Priority{priorityField}</label></div></>}
    </fieldset></form>
    {!inWorkspace && parentLink}
    {relatedLoading && <p className="personal-hint" role="status">Loading subtasks and comments…</p>}
    <h2>Subtasks{!relatedLoading && <span>{children.total}</span>}</h2>
    {children.tasks.map(t => <button className="subtask-link" key={t.id} onClick={() => onSelect(t.id)}>{t.status === 'completed' ? <Check size={15} /> : <Circle size={15} />}{t.title}</button>)}
    {children.hasMore && <button disabled={busy} onClick={() => void act(async () => { const next = await api.request('taskList', { parentTaskId: task.id, offset: children.tasks.length }); setChildren({ ...next, tasks: [...children.tasks, ...next.tasks] }); }, false)}>Load more subtasks</button>}
    {writable && <form className="personal-capture" onSubmit={e => { e.preventDefault(); void act(async () => { await api.request('taskCreate', { id: child.id, title: child.text.trim(), parentTaskId: task.id, projectId: task.projectId, milestoneId: task.milestoneId }); setChild(emptyCapture()); }); }}><input aria-label="New subtask" placeholder="Add a subtask…" value={child.text} disabled={busy} onChange={e => setChild({ ...child, text: e.target.value })} /><button disabled={busy || !child.text.trim()}>Add</button></form>}
    {inWorkspace && <section className="task-properties" aria-label="Task properties">
      <fieldset disabled={!writable || busy} className="task-property-fields">
        <label><span><Folder size={15} aria-hidden="true" />Project</span>{projectField}</label>
        <div className="task-property"><span><UserRound size={15} aria-hidden="true" />Assignee</span><span>{task.assignee?.name ?? (task.assigneeId ? 'Assigned' : 'Unassigned')}</span></div>
        <label><span><CalendarDays size={15} aria-hidden="true" />Due date</span>{dueField}</label>
        <label><span><Flag size={15} aria-hidden="true" />Priority</span>{priorityField}</label>
      </fieldset>
      <details className="task-more-details">
        <summary><ChevronRight size={14} aria-hidden="true" />More details</summary>
        <fieldset disabled={!writable || busy} className="task-property-fields">
          <label><span>Milestone</span>{milestoneField}</label>
          <label><span>Repeat</span>{repeatField}</label>
          {task.reminderAt && <div className="task-property"><span>Reminder</span><time dateTime={new Date(task.reminderAt).toISOString()}>{new Date(task.reminderAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</time></div>}
        </fieldset>
        {parentLink}
      </details>
    </section>}
    {inWorkspace ? <TaskActivity id={task.id} revision={revision} comments={comments} commentsLoading={relatedLoading}
      commentsError={commentsError} onRetryComments={() => refresh(value => value + 1)} composer={commentComposer} />
      : <>
        <h2>Comments{!relatedLoading && <span>{comments.length}</span>}</h2>
        {!relatedLoading && !commentsError && !comments.length && <p className="personal-hint">No comments yet.</p>}
        {comments.map(c => <article className="task-comment" key={c.id}><small>{c.authorName ?? (c.authorKind === 'agent' ? 'Lucid' : 'You')} · {new Date(c.createdAt).toLocaleString()}</small><p>{c.content}</p></article>)}
        {commentComposer}
      </>}
    {writable && <div className="personal-actions task-delete">{deleting ? <><span>Move task to Trash?</span><button disabled={busy} onClick={() => void act(async () => { await api.request('taskDelete', { id: task.id }); onChange(); onClose(); })}>Move to Trash</button><button onClick={() => setDeleting(false)}>Cancel</button></> : <button onClick={() => setDeleting(true)}>Move to Trash…</button>}</div>}
  </div></div><footer className="tasks-editor-footer">{(error || (!inWorkspace && commentsError)) && <button className="tasks-error-link" onClick={() => { errorNotice.current?.scrollIntoView({ block: 'nearest' }); errorNotice.current?.focus(); }}>Action failed. View error</button>}<span className="tasks-save-state" role="status">{!writable ? 'Read-only' : busy ? 'Saving…' : dirty ? (draftError ? 'Draft could not be stored' : 'Unsaved changes') : 'No unsaved changes'}</span><div className="personal-actions">{inWorkspace && completeAction}{saveActions}</div></footer></div>;
}
