import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowUp, Clock, Eraser, LoaderCircle, MessageSquare, Square, Webhook, Zap } from 'lucide-react';
import { computerAvailability } from '@lucidity/shared';
import type { ConnectionView } from '../src/protocol';
import { automationRowPrompt, automationScope, webhookRowPrompt } from '../src/automationChat';
import { webhookStatus } from '../src/automations';
import { acceleratorLabel, desktopCommands } from '../src/commands';
import { api } from './api';
import { AutomationModelPicker } from './AutomationModelPicker';
import { AutomationPlanDialog } from './AutomationPlanDialog';
import { MessageMarkdown } from './MessageMarkdown';
import { Popover } from './Popover';
import { ThinkingOrb } from './ThinkingOrb';
import { useAutomationRows } from './useAutomationRows';
import { useAutomationThread } from './useAutomationThread';
import { useDesktopCommands } from './useDesktopCommands';
import './automations.css';

const ignoreFileLink = () => {};

export function AutomationsIndicator() {
  const [connection, setConnection] = useState<{ view: ConnectionView; scope?: string }>();
  useEffect(() => {
    let alive = true, observed = false;
    const receive = (view: ConnectionView) => setConnection(previous => ({ view,
      scope: automationScope(view) ?? (view.auth === 'signed-in' && view.account?.id === previous?.view.account?.id ? previous?.scope : undefined),
    }));
    const unsubscribe = api?.subscribe(event => {
      if (event.type === 'connection') { observed = true; receive(event.connection); }
    });
    void api?.request('connection', undefined).then(view => { if (alive && !observed) receive(view); }, () => {});
    return () => { alive = false; unsubscribe?.(); };
  }, []);
  return <AutomationPanel key={connection?.scope} connection={connection} />;
}

function AutomationPanel({ connection }: { connection?: { view: ConnectionView; scope?: string } }) {
  const view = connection?.view;
  const online = !!view?.connected && !!view.presence?.daemonConnected;
  const available = computerAvailability(view?.presence ?? null, view ? (view.connected ? 'online' : 'offline') : 'checking', 'ask');
  const choosesModel = !!view?.presence?.runtime?.features.includes('ask-models');
  const rows = useAutomationRows(connection?.scope);
  const chat = useAutomationThread(connection?.scope, online, choosesModel, rows.webhooks);
  const [open, setOpen] = useState(false);
  const icon = useRef<HTMLSpanElement>(null);
  const intro = useStartupIntro();
  const count = rows.jobs && rows.webhooks ? rows.jobs.length + rows.webhooks.length : undefined;
  useDesktopCommands(command => {
    // Only the indicator in the visible titlebar answers; hidden accounts keep theirs mounted.
    if (command !== 'toggleAutomations' || !icon.current?.checkVisibility()) return false;
    setOpen(value => !value);
    return true;
  });
  return <Popover label="Automations" className="automations-indicator" showTooltip persistent open={open} onOpenChange={setOpen}
    trigger={<>
      <span ref={icon} className="automations-trigger-icon"><Zap size={15} aria-hidden="true" /></span>
      <span className="titlebar-pill-extra" data-collapsed={!intro || open || undefined} aria-hidden="true">
        <span className="automations-trigger-label">Automations</span>
        {count !== undefined && <span className="automations-trigger-count">{count}</span>}
      </span>
    </>}>
    {close => <AutomationOverlay chat={chat} rows={rows} online={online} choosesModel={choosesModel} canSend={!!connection?.scope && available.canSend}
      unavailable={available.title} close={close} />}
  </Popover>;
}

const INTRO_MS = 10_000;

/** For the first ten seconds after the app starts, the trigger shows its name and count before settling to the icon. */
function useStartupIntro() {
  const [on, setOn] = useState(() => performance.now() < INTRO_MS);
  useEffect(() => {
    if (!on) return;
    const timer = setTimeout(() => setOn(false), INTRO_MS - performance.now());
    return () => clearTimeout(timer);
  }, [on]);
  return on;
}

function AutomationOverlay({ chat, rows, online, choosesModel, canSend, unavailable, close }: {
  chat: ReturnType<typeof useAutomationThread>;
  rows: ReturnType<typeof useAutomationRows>;
  online: boolean;
  /** Older computers ignore a model choice, so the picker only shows where it is honoured. */
  choosesModel: boolean;
  canSend: boolean;
  unavailable: string;
  close: () => void;
}) {
  const { thread, approval, error, controlling, send, control, clear, undoClear, canUndoClear, changeDraft, suggest, setLocalError } = chat;
  const { jobs, webhooks, problems, loading, refresh } = rows;

  useEffect(refresh, [refresh]);
  useEffect(() => {
    chat.opened();
    // Quitting with the panel open still counts as closing it.
    window.addEventListener('pagehide', chat.closed);
    return () => { window.removeEventListener('pagehide', chat.closed); chat.closed(); };
  }, []);

  const draft = thread.draft ?? '';
  const sending = !!thread.pending;
  const sendable = canSend && !!draft.trim() && !sending;
  const renderMessage = (text: string, live = false) => <MessageMarkdown text={text} live={live} workspacePath="" onOpenFile={ignoreFileLink} onError={setLocalError} />;
  const computerRows = jobs ?? [];
  const webhookRows = webhooks ?? [];
  const showTranscript = !!thread.messages.length || !!thread.pending?.text || !!approval || sending || !!thread.cleared;
  const empty = !thread.messages.length && !sending && !approval;
  const transcript = useRef<HTMLElement>(null);
  const pinned = useRef(true);
  // Follow new content while the reader is at the bottom; leave them where they are if they scrolled up.
  useLayoutEffect(() => {
    const element = transcript.current;
    if (element && pinned.current) element.scrollTop = element.scrollHeight;
  }, [thread.messages, thread.pending?.text, approval, showTranscript]);
  const composer = useRef<HTMLTextAreaElement>(null);
  const [focusRequest, setFocusRequest] = useState(0);
  useEffect(() => {
    const element = composer.current;
    if (!focusRequest || !element) return;
    element.focus();
    element.setSelectionRange(element.value.length, element.value.length);
    element.scrollTop = element.scrollHeight;
  }, [focusRequest]);
  /** Put a row's question in the composer for the reader to edit and send. */
  const ask = (prompt: string, webhookId?: string) => { suggest(prompt, webhookId); setFocusRequest(value => value + 1); };
  const shortcut = acceleratorLabel(desktopCommands.toggleAutomations.accelerator,
    api?.platform ?? (navigator.platform.includes('Mac') ? 'darwin' : 'linux'));
  const date = (value?: string | null) => value ? new Date(value).toLocaleString() : undefined;
  const [reviewing, setReviewing] = useState<string>();
  return <div className="automation-overlay-layout" data-wide={showTranscript || undefined}>
    {reviewing && <AutomationPlanDialog key={reviewing} jobId={reviewing} online={online}
      onChanged={refresh} onClose={() => setReviewing(undefined)} />}
    <div className="automation-overlay-list">
    <div className="automation-overlay-heading">
      <strong className="automation-overlay-title"><Zap size={14} aria-hidden="true" />Automations</strong>
      {loading && <span className="automation-spinner" role="status"><LoaderCircle size={14} aria-hidden="true" /><span className="sr-only">Loading automations</span></span>}
    </div>
    <div className="automation-overlay-rows" aria-label="Saved automations">
      {computerRows.map(job => <div className="automation-overlay-row-group" key={job.id}>
        <button type="button" className="automation-overlay-row" title={date(job.latestRun)}
          onClick={() => job.plan ? setReviewing(job.id) : ask(automationRowPrompt(job.name, job.status))}>
          <Clock size={14} aria-hidden="true" /><span title={job.name}>{job.name}</span><small>{job.status}</small>
        </button>
        {job.custom && !job.plan && <button type="button" className="automation-overlay-tool" aria-label={`Choose where ${job.name} posts results`}
          title="Post results in a chat" onClick={() => setReviewing(job.id)}><MessageSquare size={14} aria-hidden="true" /></button>}
      </div>)}
      {webhookRows.map(rule => {
        return <button type="button" className="automation-overlay-row" key={rule.id} title={date(rule.lastDeliveryAt)}
          onClick={() => ask(webhookRowPrompt(rule), rule.id)}>
          <Webhook size={14} aria-hidden="true" /><span title={rule.name}>{rule.name}</span><small>{webhookStatus(rule)}</small>
        </button>;
      })}
      {jobs && webhooks && !problems.length && !computerRows.length && !webhookRows.length && <p>No automations yet.</p>}
      {!!problems.length && <div className="automation-overlay-problems" role="status">
        {[...new Set(problems)].map(message => <p key={message}>{message}</p>)}
        <button type="button" onClick={refresh}>Refresh</button>
      </div>}
    </div>
    <p className="automation-overlay-shortcut" aria-label={`Shortcut: ${shortcut}`}><kbd>{shortcut}</kbd> to open or close</p>
    </div>
    <div className="automation-overlay-chat">
    {showTranscript && <section ref={transcript} className="automation-overlay-transcript" aria-label="Automations conversation"
      onScroll={event => { const element = event.currentTarget; pinned.current = element.scrollHeight - element.scrollTop - element.clientHeight < 24; }}>
      {empty && <div className="automation-overlay-empty" aria-hidden="true"><Zap size={96} strokeWidth={1.25} /></div>}
      {thread.messages.map(message => <div key={`${message.id}:${message.role}`} className="automation-overlay-message">
        <small>{message.role === 'user' ? 'You' : 'Lucid'}</small>
        {message.role === 'user' ? <div>{message.text}</div> : renderMessage(message.text)}
      </div>)}
      {sending && !thread.pending?.text && !approval && <div className="automation-overlay-message automation-overlay-thinking" role="status">
        <small>Lucid</small><ThinkingOrb size={20} /><span className="sr-only">Lucid is working</span>
      </div>}
      {thread.pending?.text && <div className="automation-overlay-message"><small>Lucid</small>{renderMessage(thread.pending.text, true)}</div>}
      {approval && <div className="automation-overlay-approval">
        <strong>Allow {approval.toolName ?? 'this action'}?</strong>
        <pre>{JSON.stringify(approval.toolInput ?? {}, null, 2)}</pre>
        <button type="button" disabled={controlling || !online} onClick={() => void control(true)}>Allow</button>
        <button type="button" disabled={controlling || !online} onClick={() => void control(false)}>Deny</button>
      </div>}
    </section>}
    <form className="automation-overlay-form" onSubmit={event => { event.preventDefault(); if (sendable) { pinned.current = true; void send(); } }}>
      <div className="automation-overlay-composer">
        <textarea ref={composer} aria-label="Automation request" placeholder="Create a new automation, or ask about one…" rows={4} maxLength={7600} autoFocus
          value={draft} readOnly={sending} onChange={event => changeDraft(event.currentTarget.value)}
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault(); event.currentTarget.form?.requestSubmit();
            }
          }} />
        <div className="automation-overlay-toolbar">
          <button type="button" className="automation-overlay-tool" aria-label="Clear chat" title="Clear chat"
            disabled={sending || !thread.messages.length} onClick={clear}><Eraser size={14} aria-hidden="true" /></button>
          {choosesModel && <AutomationModelPicker value={chat.model} onChange={chat.setModel} disabled={sending} />}
          {canUndoClear && <span className="automation-overlay-undo" role="status">Chat cleared<button type="button" onClick={undoClear}>Undo</button></span>}
          <span className="automation-overlay-spacer" />
          {sending ? <button type="button" className="automation-overlay-send" aria-label="Stop automation request" title="Stop" disabled={controlling || !online} onClick={() => void control()}><Square size={13} aria-hidden="true" /></button>
            : <button type="submit" className="automation-overlay-send" aria-label="Send automation request" title="Send to Lucid" disabled={!sendable}><ArrowUp size={15} aria-hidden="true" /></button>}
        </div>
      </div>
      {error ? <p role="alert">{error}</p> : sending && !online ? <p role="status">Waiting to reconnect…</p> : !sending && !canSend ? <p role="status">{unavailable}</p> : null}
      <button type="button" className="automation-overlay-close" onClick={close}>Close</button>
    </form>
    </div>
  </div>;
}
