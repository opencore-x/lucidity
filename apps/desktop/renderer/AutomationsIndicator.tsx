import { useEffect, useMemo, useState } from 'react';
import { ArrowUp, Clock, Square, Webhook, Zap } from 'lucide-react';
import { computerAvailability } from '@lucidity/shared';
import type { AutomationJobRow, WebhookRow } from '../src/automations';
import type { ConnectionView } from '../src/protocol';
import { automationScope } from '../src/automationChat';
import { api, errorText } from './api';
import { MessageMarkdown } from './MessageMarkdown';
import { Popover } from './Popover';
import { useAutomationThread } from './useAutomationThread';
import './automations.css';

type Rows<T> = { items: T[] } | { error: string } | undefined;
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
  const chat = useAutomationThread(connection?.scope, online);
  return <Popover label="Automations" className="automations-indicator" showTooltip persistent
    trigger={<Zap size={16} aria-hidden="true" />}>
    {close => <AutomationOverlay chat={chat} online={online} canSend={!!connection?.scope && available.canSend}
      unavailable={available.title} close={close} />}
  </Popover>;
}

function AutomationOverlay({ chat, online, canSend, unavailable, close }: {
  chat: ReturnType<typeof useAutomationThread>;
  online: boolean;
  canSend: boolean;
  unavailable: string;
  close: () => void;
}) {
  const [jobs, setJobs] = useState<Rows<AutomationJobRow>>();
  const [webhooks, setWebhooks] = useState<Rows<WebhookRow>>();
  const [refresh, setRefresh] = useState(0);
  const [history, setHistory] = useState(false);
  const { thread, approval, error, controlling, send, control, newChat, changeDraft, setLocalError } = chat;

  useEffect(() => {
    let current = true;
    void api.request('automationJobs', undefined).then(items => {
      if (current) setJobs({ items });
    }, cause => { if (current) setJobs({ error: errorText(cause) }); });
    void api.request('webhookAutomations', undefined).then(items => {
      if (current) setWebhooks({ items });
    }, cause => { if (current) setWebhooks({ error: errorText(cause) }); });
    return () => { current = false; };
  }, [refresh]);

  const draft = thread.draft ?? '';
  const sending = !!thread.pending;
  const sendable = canSend && !!draft.trim() && !sending;
  const latest = useMemo(() => thread.messages.filter(item => item.role === 'assistant').at(-1), [thread.messages]);
  const hasHistory = !!thread.messages.length || !!thread.archive?.length;
  const renderMessage = (text: string, live = false) => <MessageMarkdown text={text} live={live} workspacePath="" onOpenFile={ignoreFileLink} onError={setLocalError} />;
  const computerRows = jobs && 'items' in jobs ? jobs.items : [];
  const webhookRows = webhooks && 'items' in webhooks ? webhooks.items : [];
  const problems = [jobs, webhooks].flatMap(source => source && 'error' in source ? [source.error] : []);
  const date = (value?: string | null) => value ? new Date(value).toLocaleString() : undefined;
  return <>
    <div className="automation-overlay-heading">
      <strong>Automations</strong>
      {hasHistory && <button type="button" aria-expanded={history} onClick={() => setHistory(value => !value)}>{history ? 'Hide conversation' : 'Open conversation'}</button>}
      {!!thread.messages.length && <button type="button" disabled={sending} onClick={() => { newChat(); setHistory(false); }}>New chat</button>}
    </div>
    <div className="automation-overlay-content">
    <div className="automation-overlay-rows" aria-label="Saved automations">
      {computerRows.map(job => <div className="automation-overlay-row" key={job.id} title={date(job.latestRun)}>
        <Clock size={14} aria-hidden="true" /><span title={job.name}>{job.name}</span><small>{job.status}</small>
      </div>)}
      {webhookRows.map(rule => <div className="automation-overlay-row" key={rule.id} title={date(rule.lastDeliveryAt)}>
        <Webhook size={14} aria-hidden="true" /><span title={rule.name}>{rule.name}</span>
        <small>{!rule.hasSecret ? 'Needs secret' : !rule.verifiedAt ? 'Awaiting test' : rule.enabled ? 'Enabled' : 'Paused'}</small>
      </div>)}
      {(!jobs || !webhooks) && <p role="status">Loading automations…</p>}
      {jobs && webhooks && !problems.length && !computerRows.length && !webhookRows.length && <p>No automations yet.</p>}
      {!!problems.length && <div className="automation-overlay-problems" role="status">
        {[...new Set(problems)].map(message => <p key={message}>{message}</p>)}
        <button type="button" onClick={() => { setJobs(undefined); setWebhooks(undefined); setRefresh(value => value + 1); }}>Refresh</button>
      </div>}
    </div>
    {(history || latest || thread.pending?.text || approval) && <section className="automation-overlay-transcript" aria-label="Automations conversation">
      {history ? [...(thread.archive ?? []), thread.messages].map((messages, index) => messages.length ?
        <div className="automation-overlay-thread" key={messages[0]!.id}>
          {index < (thread.archive?.length ?? 0) && <small>Previous conversation</small>}
          {messages.map(message => <div key={`${message.id}:${message.role}`} className="automation-overlay-message">
            <small>{message.role === 'user' ? 'You' : 'Lucid'}</small>
            {message.role === 'user' ? <div>{message.text}</div> : renderMessage(message.text)}
          </div>)}
        </div> : null) : !thread.pending?.text && latest && <div className="automation-overlay-message"><small>Lucid</small>{renderMessage(latest.text)}</div>}
      {thread.pending?.text && <div className="automation-overlay-message"><small>Lucid</small>{renderMessage(thread.pending.text, true)}</div>}
      {approval && <div className="automation-overlay-approval">
        <strong>Allow {approval.toolName ?? 'this action'}?</strong>
        <pre>{JSON.stringify(approval.toolInput ?? {}, null, 2)}</pre>
        <button type="button" disabled={controlling || !online} onClick={() => void control(true)}>Allow</button>
        <button type="button" disabled={controlling || !online} onClick={() => void control(false)}>Deny</button>
      </div>}
    </section>}
    </div>
    <form className="automation-overlay-form" onSubmit={event => { event.preventDefault(); if (sendable) void send(); }}>
      <div className="automation-overlay-composer">
        <textarea aria-label="Automation request" placeholder="Ask about automations…" rows={4} maxLength={7600} autoFocus
          value={draft} readOnly={sending} onChange={event => changeDraft(event.currentTarget.value)}
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault(); event.currentTarget.form?.requestSubmit();
            }
          }} />
        {sending ? <button type="button" aria-label="Stop automation request" title="Stop" disabled={controlling || !online} onClick={() => void control()}><Square size={13} aria-hidden="true" /></button>
          : <button type="submit" aria-label="Send automation request" title="Send to Lucid" disabled={!sendable}><ArrowUp size={15} aria-hidden="true" /></button>}
      </div>
      {error ? <p role="alert">{error}</p> : sending || !canSend ? <p role="status">{sending ? (online ? 'Lucid is working…' : 'Waiting to reconnect…') : unavailable}</p> : null}
      <button type="button" className="automation-overlay-close" onClick={close}>Close</button>
    </form>
  </>;
}
