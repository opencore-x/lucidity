import { useCallback, useEffect, useRef, useState } from 'react';
import { ChartNoAxesColumn, ChevronDown, ChevronRight, LockKeyhole, RefreshCw } from 'lucide-react';
import { usageRows, type AccountUsageResult, type UsageAccount, type UsageAccountKey } from '@lucidity/shared';
import { api } from './api';
import { ComposerPopover } from './ComposerPopover';
import './accountUsage.css';

type Reading = AccountUsageResult['reading'];
const key = (a: UsageAccountKey) => a.provider + ':' + a.id;
const providerName = (a: UsageAccount) => a.provider === 'codex' ? 'Codex' : 'Claude';

// Use names only, including in titles, recovery actions and accessible labels.
function displayAccount(account: UsageAccount): UsageAccount {
  const name = account.label.includes('@')
    ? account.label
      .replace(/[^\s·|]*@[^\s·|]*/gu, '')
      .replace(/^[\s·•|,:–—-]+|[\s·•|,:–—-]+$/gu, '')
      .replace(/\s+/gu, ' ')
    : account.label;
  const personal = account.id === 'current' && (!name || name === 'Current computer account');
  return { ...account, label: personal ? 'Personal' : name || 'Account' };
}

type UsageProps = { scope: string; settings: () => void };

export function AccountUsage({ scope, settings }: UsageProps) {
  const [open, setOpen] = useState(false);
  // Keep the intent to inspect across scope changes, but discard the old request and readings.
  return <ScopedUsage key={scope} scope={scope} settings={settings} open={open} setOpen={setOpen} />;
}

function ScopedUsage({ scope, settings, open, setOpen }: UsageProps & { open: boolean; setOpen: (next: boolean) => void }) {
  const [result, setResult] = useState<AccountUsageResult | null>();
  const [loading, setLoading] = useState(false);
  const pending = useRef(false);
  const changeOpen = useCallback((next: boolean) => {
    if (next) setResult(undefined);
    setOpen(next);
  }, [setOpen]);
  const read = useCallback(async () => {
    if (pending.current) return;
    pending.current = true;
    setLoading(true);
    try {
      setResult(await api.request('readAccountUsage', { scope }));
    } catch {
      setResult(null);
    } finally {
      setLoading(false);
      pending.current = false;
    }
  }, [scope]);
  useEffect(() => {
    if (!open) return;
    void read();
    const refresh = setInterval(read, 60_000);
    return () => clearInterval(refresh);
  }, [open, read]);
  const initialLoading = open && result === undefined;
  return <>
    <span className="sr-only" role="status">{initialLoading && 'Checking usage…'}</span>
    <ComposerPopover open={open} onOpenChange={changeOpen} loading={initialLoading} icon={<ChartNoAxesColumn size={16} />}
      label="Check usage" loadingLabel="Checking usage…" triggerClassName="composer-usage-trigger"
      panelLabel="Usage" panelClassName="account-usage">
      {result === null && <div className="usage-header" role="status">
        {loading ? 'Retrying…' : 'Couldn’t check usage for this workspace.'}
        <Refresh name="usage" loading={loading} read={read} />
      </div>}
      {result && <UsagePanel scope={scope} result={result} loading={loading} read={read}
        settings={() => { setOpen(false); settings(); }} />}
    </ComposerPopover>
  </>;
}

function UsagePanel({ scope, settings, result, loading, read }: UsageProps & {
  result: AccountUsageResult; loading: boolean; read: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const clock = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(clock);
  }, []);
  const { required, others, reading } = result;
  const active = displayAccount(result.active);
  const title = active.label + ' · ' + providerName(active);
  const blocked = reading.state === 'unverified' || reading.state === 'signed-out';
  return <div className="usage-scroll">
    <div className="usage-header">
      {required && <LockKeyhole size={14} aria-label="Exclusive assignment" />}
      <strong title={title}>{title}</strong>
      <small>{required && (blocked || result.ownershipConflict) ? 'Required' : 'In use'}</small>
      <Refresh name={title} loading={loading} read={read} />
    </div>
    {result.ownershipConflict && <div className="usage-status">This conversation uses a different account. Start a new conversation to use {active.label}.</div>}
    <Windows account={active} reading={reading} loading={loading} now={now} settings={settings} />
    {!!others.length && <div className="usage-others">
      <button aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {others.length} other account{others.length === 1 ? '' : 's'}
        {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
      </button>
      {expanded && others.map(account => <OtherAccount key={key(active) + '/' + key(account)} scope={scope}
        account={displayAccount(account)} active={active} now={now} settings={settings} reload={read} />)}
    </div>}
  </div>;
}

function OtherAccount({ scope, active, account, now, settings, reload }: {
  scope: string; active: UsageAccount; account: UsageAccount; now: number; settings: () => void; reload: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [reading, setReading] = useState<Reading>();
  const [loading, setLoading] = useState(false);
  const { provider, id } = account;
  const activeKey = key(active);
  const read = useCallback(async () => {
    setLoading(true);
    try {
      const next = await api.request('readAccountUsage', { scope, inspect: { provider, id } });
      if (next.required || key(next.active) !== activeKey) { setReading(undefined); reload(); return; }
      setReading(next.reading);
    } catch {
      setReading({ provider, id, state: 'unavailable' });
    } finally { setLoading(false); }
  }, [scope, provider, id, activeKey, reload]);
  useEffect(() => {
    if (!open || loading) return;
    const timer = setTimeout(read, 60_000);
    return () => clearTimeout(timer);
  }, [open, loading, read]);
  const name = account.label + ' · ' + providerName(account);
  return <div className="usage-other">
    <div className="usage-other-header">
      <button aria-expanded={open} title={'Inspect ' + name + ' without switching this conversation'}
        onClick={() => { if (!open && !loading) void read(); setOpen(!open); }}>
        <span>{account.label}<small>{providerName(account)}{account.isDefault ? ' default' : ''}</small></span>
        {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
      </button>
      {open && <Refresh name={name} read={read} loading={loading} />}
    </div>
    {open && <Windows account={account} reading={reading} loading={loading} now={now} settings={settings} />}
  </div>;
}

function Refresh({ name, loading, read }: { name: string; loading: boolean; read: () => void }) {
  const label = 'Refresh ' + name;
  return <button className="icon-button" aria-disabled={loading} title={label} aria-label={label}
    onClick={() => { if (!loading) read(); }}><RefreshCw size={14} className={loading ? 'mcp-refresh-spinner' : undefined} /></button>;
}

function Windows({ account, reading, loading, now, settings }: {
  account: UsageAccount; reading?: Reading; loading: boolean; now: number; settings: () => void;
}) {
  const data = reading?.state === 'available' ? reading.data : undefined;
  const signedOut = reading?.state === 'signed-out';
  if (!data?.windows.length) return <div className="usage-status" role="status">
    {loading ? 'Checking usage…' : signedOut ? account.label + ' is signed out.' :
      reading?.state === 'unverified' ? 'Couldn’t verify ' + account.label + '.' : 'Usage unavailable for this account.'}
    {!loading && (signedOut || reading?.state === 'unverified') &&
      <button className="quiet-button" onClick={settings}>{signedOut ? 'Sign in to ' + account.label : 'Check account'}</button>}
  </div>;
  const rows = usageRows({ provider: account.provider, data, stale: false, loading: false }, now)
    .sort((a, b) => Number(b.period === '5 hours') - Number(a.period === '5 hours'));
  return <>
    {rows.map(row => <div className="usage-window" key={row.id}>
      <div><span>{row.period}{row.progress !== null && <> · <span className={row.progress >= .8 ? 'usage-high' : undefined}>{row.percentage}</span></>}</span><span>{row.detail}</span></div>
      {row.progress !== null && <progress aria-hidden="true" value={row.progress} max={1} />}
    </div>)}
    {loading && <div role="status" className="usage-status">Refreshing · last checked {new Date(data.sampledAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</div>}
  </>;
}
