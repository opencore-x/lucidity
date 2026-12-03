import { useEffect, useRef, useState, type Dispatch, type FormEvent, type SetStateAction } from 'react';
import { ArrowUp, Clock, Webhook, Zap } from 'lucide-react';
import type { AutomationJobRow, WebhookRow } from '../src/automations';
import { api, errorText } from './api';
import { Popover } from './Popover';
import './automations.css';

type Rows<T> = { items: T[] } | { error: string } | undefined;

export function AutomationsIndicator({ chat, send }: {
  chat: { name: string; canSend: boolean } | undefined;
  send: (text: string) => Promise<void>;
}) {
  const [draft, setDraft] = useState('');
  return <Popover label="Automations" className="automations-indicator" showTooltip
    trigger={<Zap size={16} aria-hidden="true" />}>
    {close => <AutomationOverlay chat={chat} draft={draft} change={setDraft} send={send} close={close} />}
  </Popover>;
}

function AutomationOverlay({ chat, draft, change, send, close }: {
  chat: { name: string; canSend: boolean } | undefined;
  draft: string;
  change: Dispatch<SetStateAction<string>>;
  send: (text: string) => Promise<void>;
  close: () => void;
}) {
  const [jobs, setJobs] = useState<Rows<AutomationJobRow>>();
  const [webhooks, setWebhooks] = useState<Rows<WebhookRow>>();
  const [refresh, setRefresh] = useState(0);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string>();
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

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

  const sendable = !!chat?.canSend && !!draft.trim() && !sending;
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!sendable) return;
    setSending(true);
    setError(undefined);
    try {
      await send(draft.trim());
      change(current => current === draft ? '' : current);
      if (mounted.current) close();
    } catch (cause) { if (mounted.current) setError(errorText(cause)); }
    finally { if (mounted.current) setSending(false); }
  }

  const computerRows = jobs && 'items' in jobs ? jobs.items : [];
  const webhookRows = webhooks && 'items' in webhooks ? webhooks.items : [];
  const problems = [jobs, webhooks].flatMap(source => source && 'error' in source ? [source.error] : []);
  const date = (value?: string | null) => value ? new Date(value).toLocaleString() : undefined;
  return <>
    <strong className="automation-overlay-heading">Automations</strong>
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
    <form className="automation-overlay-form" onSubmit={submit}>
      <div className="automation-overlay-composer">
        <textarea aria-label="Automation request" placeholder="Ask about automations…" rows={2} maxLength={7600} autoFocus
          value={draft} readOnly={sending} onChange={event => change(event.currentTarget.value)}
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault(); event.currentTarget.form?.requestSubmit();
            }
          }} />
        <button type="submit" aria-label="Send automation request" title="Send to chat" disabled={!sendable}><ArrowUp size={15} aria-hidden="true" /></button>
      </div>
      {error ? <p role="alert">{error}</p> : <p>{sending ? 'Sending to chat…' : chat?.canSend ? `Send to ${chat.name}` : chat ? 'Chat is unavailable right now.' : 'Open a conversation to send.'}</p>}
    </form>
  </>;
}
