import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowRight, GitBranch, Inbox, Paperclip, Plus, RefreshCw, Send, UserRound, UsersRound, X } from 'lucide-react';
import { uuidv7 } from 'uuidv7';
import { repositoryRequestStatus, RequestImagesSchema, REQUEST_IMAGE_LIMIT, type RequestImage, type RepositoryInbox, type RepositoryRequest, type RepositoryPendingCount } from '@lucidity/shared';
import type { ConnectionView, Workspace } from '../src/protocol';
import type { RepositoryRequestAction } from '../src/repositoryRequestService';
import { api, errorText } from './api';
import { Popover } from './Popover';
import { useDesktopCommands } from './useDesktopCommands';
import { acceleratorLabel, desktopCommands } from '../src/commands';
import { PersonButton, PersonAvatar } from './PersonButton';
import { prepareComposerImage } from './composerImages';
import { RequestImages } from './RequestImages';
import './repositoryRequests.css';

export function RepositoryRequests({ workspaces, repository, clearRepository, onPendingChange }: {
  workspaces: Workspace[]; repository?: string; clearRepository?: () => void;
  onPendingChange?: (count: RepositoryPendingCount | undefined) => void;
}) {
  const [connection, setConnection] = useState<ConnectionView>();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(0);
  const countsChanged = useRef(onPendingChange); countsChanged.current = onPendingChange;
  const refreshCounts = useRef(() => {});
  useEffect(() => { let live = true; void api.request('connection', undefined).then(value => { if (live) setConnection(value); }).catch(() => {});
    const off = api.subscribe(event => { if (event.type === 'connection') setConnection(event.connection); });
    return () => { live = false; off(); };
  }, []);
  useEffect(() => {
    let active = true, version = 0;
    setPending(0); countsChanged.current?.(undefined);
    if (!connection?.account?.id || connection.auth !== 'signed-in') return;
    const refresh = () => {
      const request = ++version;
      void api.request('repositoryPendingCount', undefined).then(count => {
        if (active && request === version) { setPending(count.pending); countsChanged.current?.(count); }
      }).catch(() => {});
    };
    refreshCounts.current = refresh;
    refresh(); const timer = setInterval(refresh, 20_000);
    return () => { active = false; refreshCounts.current = () => {}; clearInterval(timer); };
  }, [connection?.account?.id, connection?.auth]);
  const accountId = connection?.auth === 'signed-in' ? connection.account?.id : undefined;
  // The panel opens on the last inbox it saw and refreshes behind it, so it never opens blank.
  const [inbox, setInbox] = useState<{ accountId: string; data: RepositoryInbox }>();
  useEffect(() => {
    if (!accountId) return;
    let live = true;
    void api.request('repositoryInbox', undefined).then(data => { if (live) setInbox({ accountId, data }); }, () => {});
    return () => { live = false; };
  }, [accountId]);
  // A repository's request badge opens the panel scoped to it, and gets focus back when it closes.
  const opener = useRef<HTMLElement | null>(null);
  const icon = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!repository) return;
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setOpen(true);
  }, [repository]);
  useDesktopCommands(command => {
    // Only the visible titlebar's button answers; hidden accounts keep theirs mounted.
    if (command !== 'toggleRequests' || !accountId || !icon.current?.checkVisibility()) return false;
    if (open) closePanel(); else changeOpen(true);
    return true;
  });
  const changeOpen = (next: boolean) => { if (!next || repository) clearRepository?.(); if (next) opener.current = null; setOpen(next); };
  const closePanel = () => {
    const back = opener.current?.isConnected ? opener.current : icon.current?.closest('button');
    opener.current = null;
    changeOpen(false);
    back?.focus();
  };
  const label = `Team requests, ${pending} awaiting approval`;
  return <Popover label={label} className="repository-requests-entry" persistent open={open && !!accountId} onOpenChange={changeOpen}
    trigger={<>
      {/* Only the inbox icon until a teammate's request waits for approval; then the button opens out to say so. */}
      <span ref={icon} className="requests-button-icon"><Inbox size={15} aria-hidden="true" /></span>
      <span className="titlebar-pill-extra" data-collapsed={pending > 0 ? undefined : true} aria-hidden="true">
        <span className="requests-button-label">Team requests</span><span className="request-count has-pending">{pending}</span>
      </span>
    </>}>
    {accountId && <RepositoryInboxPanel key={`${accountId}:${repository ?? ''}`} accountId={accountId} repository={repository}
      cached={inbox?.accountId === accountId ? inbox.data : undefined} onLoaded={data => setInbox({ accountId, data })}
      computerId={connection?.presence?.computer?.id} imageDeliveryReady={connection?.presence?.runtime?.features.includes('repository-request-images')} deliveryReady={!!connection?.connected && !!connection.presence?.daemonConnected && connection.workReady !== false && !!connection.presence.runtime?.features.includes('repository-requests')} workspaces={workspaces}
      onChanged={() => refreshCounts.current()} onClose={closePanel} />}
  </Popover>;
}

export function RepositoryInboxPanel({ accountId, computerId, deliveryReady = false, imageDeliveryReady = false, repository, workspaces, cached, onLoaded, onClose, onChanged }: {
  accountId: string; computerId?: string; deliveryReady?: boolean; imageDeliveryReady?: boolean; repository?: string; workspaces: Workspace[]; onClose: () => void;
  /** The last inbox loaded for this account, shown at once while a fresh one loads. */
  cached?: RepositoryInbox; onLoaded?: (data: RepositoryInbox) => void;
  onChanged?: () => void;
}) {
  const [data, setData] = useState<RepositoryInbox | undefined>(cached);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => { panel.current?.focus(); }, []);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const actionFeedbackRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (actionError) actionFeedbackRef.current?.scrollIntoView({ block: 'center' }); }, [actionError]);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false), alive = useRef(true);
  // Opened from a repository with exactly one request waiting: go straight to reviewing it.
  const onlyPending = (inbox: RepositoryInbox) => {
    const pending = inbox.requests.filter(row => row.repoId === repository && row.recipient.id === accountId && row.status === 'pending');
    return pending.length === 1 ? pending[0].id : undefined;
  };
  const [initialSelection] = useState(() => repository && cached ? onlyPending(cached) : undefined);
  const loadVersion = useRef(0), initialReview = useRef(!!repository && !initialSelection);
  const [tab, setTab] = useState<'inbox' | 'sent' | 'sharing'>('inbox');
  const sharingTab = useRef<HTMLButtonElement>(null);
  const [selected, setSelected] = useState<string | undefined>(initialSelection);
  const [targetId, setTargetId] = useState('');
  const [compose, setCompose] = useState(false);
  const [destinationId, setDestinationId] = useState('');
  const [prompt, setPrompt] = useState('');
  const [sendId, setSendId] = useState(uuidv7);
  const [images, setImages] = useState<RequestImage[]>([]), [preparing, setPreparing] = useState(false);
  const [reviewedImages, setReviewedImages] = useState('');
  const imagePicker = useRef<HTMLInputElement>(null), imageLock = useRef(false);
  const addImages = async (files: File[]) => {
    if (lock.current || imageLock.current || !files.length) return;
    imageLock.current = true; setPreparing(true); setActionError('');
    try {
      if (images.length + files.length > REQUEST_IMAGE_LIMIT) throw Error(`Attach up to ${REQUEST_IMAGE_LIMIT} screenshots.`);
      const additions = await Promise.all(files.map(async file => {
        const { id: _id, offset: _offset, ...image } = await prepareComposerImage(file); return image;
      }));
      const next = RequestImagesSchema.safeParse([...images, ...additions]);
      if (!next.success) throw Error('Screenshots exceed the 6 MB request limit. Choose fewer or smaller images.');
      if (alive.current) { setImages(next.data); setSendId(uuidv7()); }
    } catch (cause) { if (alive.current) setActionError(errorText(cause)); }
    finally { imageLock.current = false; if (alive.current) setPreparing(false); }
  };
  const [repoId, setRepoId] = useState(repository ?? ''), [projectId, setProjectId] = useState('');
  const load = useCallback(async () => {
    const version = ++loadVersion.current;
    try {
      const next = await api.request('repositoryInbox', undefined);
      if (alive.current && version === loadVersion.current) {
        setData(next); setLoadError(''); onLoaded?.(next);
        if (initialReview.current) {
          initialReview.current = false;
          const only = onlyPending(next);
          if (only) setSelected(only);
        }
      }
    } catch (cause) { if (alive.current && version === loadVersion.current) setLoadError(errorText(cause)); }
  }, [accountId, repository]);
  useEffect(() => { alive.current = true; void load(); const timer = setInterval(() => { if (!lock.current) void load(); }, 15_000);
    return () => { alive.current = false; clearInterval(timer); };
  }, [load]);
  const act = async (action: RepositoryRequestAction, done?: () => void) => {
    if (lock.current) return; lock.current = true; setBusy(true); setActionError('');
    ++loadVersion.current;
    try { await api.request('repositoryRequestAction', action); onChanged?.(); if (alive.current) { done?.(); await load(); } }
    catch (cause) { if (alive.current) setActionError(errorText(cause)); }
    finally { lock.current = false; if (alive.current) setBusy(false); }
  };
  const rows = data?.requests.filter(row => (!repository || row.repoId === repository) && (tab === 'sent' ? row.sender.id === accountId : row.recipient.id === accountId)) ?? [];
  const detail = rows.find(row => row.id === selected);
  const targets = deliveryReady && detail && detail.computerId === computerId ? workspaces.filter(w => w.repoId === detail.repoId && w.writable && w.conversationRevision && w.branch && !w.preparing && !w.preparationError) : [];
  const target = targets.find(w => w.id === targetId);
  const repositories = [...new Set(workspaces.flatMap(w => w.repoId ? [w.repoId] : []))];
  const choices = data?.destinations.filter(d => d.enabled && d.owner.id !== accountId && (!repository || d.repoId === repository)) ?? [];
  const ownedDestinations = data?.destinations.filter(d => d.owner.id === accountId && (!repository || d.repoId === repository)) ?? [];
  const actionFeedback = actionError && <p ref={actionFeedbackRef} className="request-error" role="alert">{actionError}</p>;
  const reviewing = !compose && detail;
  const showTeamIntro = !!data && !loadError && !compose && tab === 'inbox' && !rows.length;
  const selectTab = (next: typeof tab) => {
    initialReview.current = false;
    setActionError(''); setTab(next); setSelected(undefined); setCompose(false);
  };
  const awaitingApproval = reviewing && detail.recipient.id === accountId && detail.status === 'pending';
  const imagesReady = !detail?.images?.length || (imageDeliveryReady && reviewedImages === `${detail.id}:${detail.digest}`);
  const decision = awaitingApproval && <>
    <button disabled={busy} onClick={() => void act({ action: 'close', id: detail.id })}>Decline</button>
    <button className="primary-button" disabled={busy || !target || !imagesReady} onClick={() => { if (target && imagesReady) void act({ action: 'approve', id: detail.id, input: { digest: detail.digest, ...(detail.images?.length ? { imageProtocol: 1 } : {}), target: { workerId: target.workerId, mode: target.mode ?? (target.workerId ? 'worktree' : 'in-place'), conversationRevision: target.conversationRevision!, expectedBranch: target.branch } } }); }}>{busy ? 'Saving…' : 'Approve & queue'}</button>
  </>;
  const shortcut = acceleratorLabel(desktopCommands.toggleRequests.accelerator, api?.platform ?? (navigator.platform.includes('Mac') ? 'darwin' : 'linux'));
  const title = reviewing ? 'Review request' : repository ? `Requests · ${repository}` : 'Team requests';
  return <div ref={panel} className="repository-inbox requests-panel" tabIndex={-1} aria-label={title}
    onKeyDown={event => { if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); event.stopPropagation(); onClose(); } }}>
    <header><h2>{title}</h2><span className="requests-panel-shortcut" title="Open or close Team requests"><kbd>{shortcut}</kbd></span><button type="button" className="requests-panel-close" aria-label="Close team requests" title="Close" onClick={onClose}><X size={15} aria-hidden="true" /></button></header>
    <div className="requests-panel-body">
    {!reviewing && <>
    <div className="request-toolbar"><nav aria-label="Request folders">{(['inbox', 'sent', 'sharing'] as const).map(key => <button key={key} ref={key === 'sharing' ? sharingTab : undefined} aria-pressed={tab === key} disabled={busy || !data}
      onClick={() => selectTab(key)}>{key === 'inbox' ? `Inbox${data ? ` (${data.requests.filter(r => r.recipient.id === accountId && r.status === 'pending' && (!repository || r.repoId === repository)).length})` : ''}` : key === 'sent' ? 'Sent' : 'Sharing'}</button>)}</nav>
      <button aria-label="Refresh requests" onClick={() => void load()} disabled={busy}><RefreshCw size={15} /></button>
      <button onClick={() => { initialReview.current = false; setActionError(''); setCompose(true); setSelected(undefined); setTab('sent'); }} disabled={busy || !data}><Plus size={15} /> New request</button></div></>}
    {loadError && <div className="request-error" role="alert"><p>{loadError}</p><button onClick={() => void load()} disabled={busy}>Try again</button></div>}
    {!data && !loadError && <p role="status">Loading requests…</p>}
    {compose ? <form className="request-compose" onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); void addImages(Array.from(event.dataTransfer.files)); }}
      onPaste={event => { if (event.clipboardData.files.length) { event.preventDefault(); void addImages(Array.from(event.clipboardData.files)); } }}
      onSubmit={event => { event.preventDefault(); if (imageLock.current) return; void act({ action: 'send', input: { id: sendId, destinationId, prompt, ...(images.length ? { images } : {}) } }, () => { setCompose(false); setPrompt(''); setImages([]); setSendId(uuidv7()); }); }}>
      <label>Repository<select value={destinationId} disabled={busy} onChange={event => { setDestinationId(event.target.value); setSendId(uuidv7()); }} required>
        <option value="">Choose a teammate’s repository</option>{choices.map(d => <option key={d.id} value={d.id}>{d.repoId} · {d.owner.name} · {d.projectName}</option>)}</select></label>
      {!choices.length && <p>No shared repositories yet. A teammate can enable one in Sharing.</p>}
      <label>Prompt<textarea autoFocus value={prompt} rows={7} maxLength={100000} disabled={busy} placeholder="What would you like their agent to do?"
        onChange={event => { setPrompt(event.target.value); setSendId(uuidv7()); }} /></label>
      <input ref={imagePicker} hidden type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple onChange={event => { void addImages(Array.from(event.target.files ?? [])); event.target.value = ''; }} />
      <button type="button" disabled={busy || preparing || images.length >= REQUEST_IMAGE_LIMIT} onClick={() => imagePicker.current?.click()}><Paperclip size={15} />{preparing ? 'Preparing screenshots…' : 'Attach screenshots'}</button>
      <div className="request-image-drafts">{images.map((image, index) => <figure key={index}>
        <img src={`data:${image.mediaType};base64,${image.dataBase64}`} alt={image.name || `Screenshot ${index + 1}`} />
        <label>Caption<input value={image.caption ?? ''} maxLength={500} disabled={busy || preparing} placeholder={image.name || 'Describe this screenshot'} onChange={event => { setImages(current => current.map((item, i) => i === index ? { ...item, caption: event.target.value } : item)); setSendId(uuidv7()); }} /></label>
        <button type="button" disabled={busy || preparing} aria-label={`Remove screenshot ${index + 1}`} onClick={() => { setImages(current => current.filter((_, i) => i !== index)); setSendId(uuidv7()); }}>Remove</button>
      </figure>)}</div>
      <p className="request-note">Your prompt and attached screenshots are sent together. The owner reviews them before anything runs. Their chat and results stay private.</p>
      {actionFeedback}
      <footer><button type="button" disabled={busy || preparing} onClick={() => { setActionError(''); setCompose(false); }}>Back</button><button className="primary-button" disabled={busy || preparing || !destinationId || !prompt.trim()}>{busy ? 'Sending…' : 'Send for approval'}</button></footer>
    </form> : tab === 'sharing' ? <div className="request-sharing">
      <p>Share a repository with a project to accept requests from its members.</p>
      {actionFeedback}
      {ownedDestinations.map(d => <div className="request-sharing-row" key={d.id}><div><strong>{d.repoId}</strong><p>{d.projectName} · {d.enabled ? 'Accepting requests' : 'Paused'}</p></div>
        <button disabled={busy} onClick={() => void act({ action: 'share', input: { id: d.id, repoId: d.repoId, projectId: d.projectId, computerId: d.computerId, enabled: !d.enabled } })}>{d.enabled ? 'Pause sharing' : 'Enable sharing'}</button></div>)}
      <form onSubmit={event => { event.preventDefault(); if (computerId) void act({ action: 'share', input: { id: uuidv7(), repoId, projectId, computerId, enabled: true } }); }}>
        <label>Repository<select value={repoId} onChange={e => setRepoId(e.target.value)} disabled={busy}><option value="">Choose your repository</option>{repositories.map(id => <option key={id}>{id}</option>)}</select></label>
        <label>Project<select value={projectId} onChange={e => setProjectId(e.target.value)} disabled={busy}><option value="">Choose a project</option>{data?.projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        {!computerId && <p>Connect your paired computer to share its repositories.</p>}
        <button className="primary-button" disabled={busy || !repoId || !projectId || !computerId}>Enable requests</button>
      </form>
    </div> : detail ? <div className="request-detail">
      <div className="request-detail-toolbar"><button className="request-back" disabled={busy} onClick={() => { setActionError(''); setSelected(undefined); }}>← All {tab === 'inbox' ? 'requests' : 'sent requests'}</button>
        <button className="icon-button" aria-label="Refresh requests" onClick={() => void load()} disabled={busy}><RefreshCw size={15} /></button></div>
      <div className="request-heading"><div><RequestHeading row={detail} /></div><p className="request-status" data-status={detail.status}>{repositoryRequestStatus[detail.status]}</p></div>
      <div className="request-review-layout">
      <section className="request-prompt-section" aria-label="Prompt to review"><h4>Prompt</h4><div className="request-prompt" tabIndex={0}>{detail.prompt}</div>
        {!!detail.images?.length && <RequestImages key={`${detail.id}:${detail.digest}`} row={detail} onReady={setReviewedImages} />}</section>
      {detail.recipient.id === accountId && detail.status === 'pending' && <div className="request-approval">
        <label>Run in<select value={targetId} onChange={e => setTargetId(e.target.value)} disabled={busy}>
          <option value="">Choose a worktree</option>{targets.map(w => <option key={w.id} value={w.id}>{w.shortName || w.name}</option>)}</select></label>
        {target && <p className="request-target"><strong>{target.name}</strong><span>{target.branch}</span></p>}
        {!targets.length && <p>{!deliveryReady ? 'Connect and update Lucidity on the paired computer to approve requests.' : 'Open this repository on its paired computer and create or restore a worktree, then refresh.'}</p>}
        {!!detail.images?.length && !imageDeliveryReady && <p>Update Lucidity on the paired computer to receive screenshots with this request.</p>}
        <p className="request-note">Approving adds this exact prompt to the selected queue.{target?.queuePaused ? ' Its queue is paused; resume it when you are ready.' : ' It will wait for the current turn.'} Results stay private.</p>
        {actionFeedback}
      </div>}
      </div>
      {!(detail.recipient.id === accountId && detail.status === 'pending') && actionFeedback}
      {['pending', 'approved'].includes(detail.status) && detail.sender.id === accountId && <button disabled={busy} onClick={() => void act({ action: 'close', id: detail.id })}>Cancel request</button>}
      {detail.status === 'approved' && detail.recipient.id === accountId && <button disabled={busy} onClick={() => void act({ action: 'close', id: detail.id })}>Withdraw approval</button>}
      {detail.status === 'delivered' && <p className="request-note">Delivered means it entered the agent’s conversation. It does not mean the work is complete.</p>}
    </div> : <div className="request-list">
      {showTeamIntro && <RequestTeamIntro sharing={ownedDestinations.some(d => d.enabled)} disabled={busy} onSharing={() => { selectTab('sharing'); sharingTab.current?.focus(); }} />}
      {data && !loadError && !rows.length && tab === 'sent' && <div className="request-empty"><Send size={28} aria-hidden="true" /><h3>Nothing sent yet</h3><p>Start a new request to send a prompt to a teammate’s shared repository. You can follow its status here.</p></div>}
      {rows.map(row => <button className="request-row" key={row.id} onClick={() => { setActionError(''); setSelected(row.id); setTargetId(''); }}>
        <span className="request-row-top"><span className="request-row-identity"><PersonAvatar person={tab === 'inbox' ? row.sender : row.recipient} /><strong>{tab === 'inbox' ? row.sender.name : row.recipient.name}</strong></span><span className="request-status" data-status={row.status}>{repositoryRequestStatus[row.status]}</span></span>
        <span className="request-repository">{row.repoId} · {row.projectName}</span><span className="request-snippet">{row.prompt}</span>
        {!!row.images?.length && <span className="request-note"><Paperclip size={13} aria-hidden="true" /> {row.images.length} screenshot{row.images.length === 1 ? '' : 's'}</span>}
      </button>)}
      {data && rows.length > 0 && <p className="request-note">Active requests and recent history, up to 200 requests. Completed history is kept here for 30 days.</p>}
    </div>}
    </div>
    {decision && <footer className="requests-panel-footer">{decision}</footer>}
  </div>;
}
function RequestTeamIntro({ sharing, disabled, onSharing }: { sharing: boolean; disabled: boolean; onSharing: () => void }) {
  return <section className="request-team-intro" aria-label="Team requests">
    <div className="request-team-example" aria-hidden="true">
      <div className="request-team-example-label"><UsersRound size={17} /> Example request</div>
      <div className="request-team-person">
        <span className="request-team-avatar"><UserRound size={17} /></span>
        <div><strong>@teammate</strong><span>Could you review the sign-in flow?</span></div>
      </div>
      <div className="request-team-route"><ArrowDown size={14} /></div>
      <div className="request-team-person">
        <span className="request-team-avatar"><GitBranch size={17} /></span>
        <div><strong>@you</strong><span>Review and choose a worktree</span></div>
      </div>
    </div>
    <div className="request-team-copy">
      <h3>Work with teammates in Code</h3>
      <p>Share a repository with your project so teammates can send prompts to your agent. You choose the worktree and approve each request before it runs.</p>
      <button type="button" className="primary-button" disabled={disabled} onClick={onSharing}>{sharing ? 'Manage sharing' : 'Set up sharing'}<ArrowRight size={15} aria-hidden="true" /></button>
    </div>
  </section>;
}
function RequestHeading({ row }: { row: RepositoryRequest }) {
  return <><div className="request-person"><PersonButton person={row.sender} />{row.sender.handle && <span>@{row.sender.handle}</span>}<span>to {row.recipient.name}’s agent</span></div><h3>{row.repoId}</h3><p className="request-note">{row.projectName} · {new Date(row.createdAt).toLocaleString()}</p></>;
}
