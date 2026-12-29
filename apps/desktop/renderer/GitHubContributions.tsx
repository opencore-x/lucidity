import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { ArrowUpRight, ChevronLeft, ChevronRight, Plus, RefreshCw, X } from 'lucide-react';
import type { GitHubContributionsResponse, GitHubContributionSnapshot } from '@lucidity/shared';
import type { Requests } from '../src/protocol';
import { api, errorText } from './api';
import { contributionDayLabel, contributionQuarters, githubPin, githubShortcut, nearbyContributionDay } from './githubCalendar';
import { GitHubOcticon } from './GitHubOcticon';
import './githubContributions.css';

type Connection = Requests['githubConnection']['output'];
const shortcutRows = [
  { icon: 'reviews', label: 'Review requests' },
  { icon: 'pulls', label: 'My pull requests' },
  { icon: 'issues', label: 'Assigned issues' },
] as const;
const levels = ['NONE', 'FIRST_QUARTILE', 'SECOND_QUARTILE', 'THIRD_QUARTILE', 'FOURTH_QUARTILE'];

function useContributions(accountId: string, open: boolean) {
  const [connection, setConnection] = useState<Connection>();
  const [graph, setGraph] = useState<GitHubContributionsResponse>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [signIn, setSignIn] = useState<'idle' | 'starting' | 'waiting'>('idle');
  const [signInError, setSignInError] = useState('');
  const cache = useRef<{ id: string; graph: GitHubContributionsResponse } | undefined>(undefined);
  const revision = useRef(0);
  const request = useCallback(async (refresh = false) => {
    const current = ++revision.current;
    setBusy(true);
    setError('');
    try {
      const status = await api.request('githubConnection', { accountId });
      if (current !== revision.current) return;
      setConnection(status);
      const id = status.connection?.id;
      if (!id || cache.current?.id !== id) {
        cache.current = undefined;
        setGraph(undefined);
      }
      if (!id) return;
      setSignIn('idle');
      const saved = cache.current?.graph;
      if (!refresh && saved && Date.now() < saved.retryAt) return;
      const response = await api.request('githubContributions', { accountId, refresh });
      if (current !== revision.current) return;
      const result = !response.snapshot && saved?.snapshot && (response.status === 'refreshing' || response.status === 'unavailable')
        ? { ...response, snapshot: saved.snapshot } : response;
      cache.current = { id, graph: result };
      setGraph(result);
    } catch (cause) {
      if (current === revision.current) setError(errorText(cause));
    } finally {
      if (current === revision.current) setBusy(false);
    }
  }, [accountId]);

  useEffect(() => {
    if (!open) return;
    void request();
    const onFocus = () => { void request(); };
    window.addEventListener('focus', onFocus);
    return () => { revision.current++; window.removeEventListener('focus', onFocus); };
  }, [open, request]);

  useEffect(() => {
    if (!open || graph?.status !== 'refreshing') return;
    const timer = setTimeout(() => void request(), Math.max(1000, graph.retryAt - Date.now()));
    return () => clearTimeout(timer);
  }, [open, graph, request]);

  useEffect(() => api.subscribe(event => {
    if (event.type !== 'githubConnectionChanged' || event.accountId !== accountId) return;
    setSignIn('idle');
    setSignInError(event.error ?? '');
    if (!event.error) {
      cache.current = undefined;
      setGraph(undefined);
      if (open) void request(true);
    }
  }), [accountId, open, request]);

  async function connect() {
    setSignIn('starting');
    setSignInError('');
    try {
      await api.request('githubConnect', { accountId });
      setSignIn(previous => previous === 'starting' ? 'waiting' : previous);
    } catch (cause) {
      setSignIn('idle');
      setSignInError(errorText(cause));
    }
  }

  return { connection, graph, busy, error, signIn, signInError, request, connect };
}

function Calendar({ snapshot }: { snapshot: GitHubContributionSnapshot }) {
  const quarters = useMemo(() => contributionQuarters(snapshot.weeks.flatMap(week => week.contributionDays)), [snapshot]);
  const [quarterStart, setQuarterStart] = useState<number>();
  const [selected, setSelected] = useState<string>();
  const cells = useRef(new Map<string, HTMLButtonElement>());
  const picked = quarters.findIndex(quarter => quarter.start === quarterStart);
  const position = picked >= 0 ? picked : quarters.length - 1;
  const quarter = quarters[position]!;
  const day = quarter.days.find(item => item.date === selected) ?? quarter.days.at(-1)!;
  const move = (event: KeyboardEvent<HTMLButtonElement>, current: string) => {
    if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    const next = nearbyContributionDay(quarter.days, current, event.key);
    if (next) {
      setSelected(next.date);
      cells.current.get(next.date)?.focus();
    }
  };

  return <>
    <div className="github-contributions-total">
      <div><strong>{snapshot.totalContributions.toLocaleString()}</strong><span>contributions in the last year</span></div>
      <span>@{snapshot.login}</span>
    </div>
    <div className="github-contributions-period">
      <span aria-live="polite">{quarter.label}</span>
      <div>
        <button type="button" aria-label="Previous quarter" title="Previous quarter" disabled={position <= 0}
          onClick={() => setQuarterStart(quarters[position - 1]!.start)}><ChevronLeft size={16} /></button>
        <button type="button" aria-label="Next quarter" title="Next quarter" disabled={position >= quarters.length - 1}
          onClick={() => setQuarterStart(quarters[position + 1]!.start)}><ChevronRight size={16} /></button>
      </div>
    </div>
    <div className="github-contributions-grid" role="grid" aria-label={`Daily GitHub contributions, ${quarter.label}`}>
      {quarter.rows.map((row, weekday) => <div role="row" key={weekday}
        style={{ gridTemplateColumns: `22px repeat(${row.length}, minmax(0, 18px))` }}>
        <span role="rowheader" aria-label={['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][weekday]}>
          {['', 'M', '', 'W', '', 'F', ''][weekday]}
        </span>
        {row.map((item, week) => item
          ? <div key={item.date} role="gridcell" aria-selected={item.date === day.date}>
            <button type="button" aria-label={contributionDayLabel(item)} title={contributionDayLabel(item)}
              data-level={item.contributionLevel} tabIndex={item.date === day.date ? 0 : -1}
              ref={element => { if (element) cells.current.set(item.date, element); else cells.current.delete(item.date); }}
              onClick={() => setSelected(item.date)} onKeyDown={event => move(event, item.date)} />
          </div>
          : <span key={week} role="gridcell" />)}
      </div>)}
    </div>
    <div className="github-contributions-day" role="status">{contributionDayLabel(day)}</div>
    <div className="github-contributions-legend" role="img" aria-label="Color scale, fewer to more contributions">
      Less {levels.map(level => <i key={level} data-level={level} aria-hidden="true" />)} More
    </div>
  </>;
}

function Pins({ accountId, browse }: { accountId: string; browse: (url: string) => void }) {
  const key = 'github-contribution-pins:' + accountId;
  const [pins, setPins] = useState<string[]>(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
      return Array.isArray(saved) ? saved.filter((pin): pin is string => typeof pin === 'string' && githubPin(pin) === pin) : [];
    } catch { return []; }
  });
  const [editing, setEditing] = useState(false);
  const [input, setInput] = useState('');
  const [error, setError] = useState('');
  const editor = useRef<HTMLInputElement>(null);
  const add = useRef<HTMLButtonElement>(null);
  const inputId = useId();
  useEffect(() => { if (editing) editor.current?.focus(); }, [editing]);

  function update(next: string[]) {
    try {
      localStorage.setItem(key, JSON.stringify(next));
      setPins(next);
      setError('');
      return true;
    } catch {
      setError('Could not save your shortcuts. Try again.');
      return false;
    }
  }
  function close() {
    setEditing(false);
    setInput('');
    setError('');
    add.current?.focus();
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    const pin = githubPin(input);
    if (!pin) return setError('Enter a GitHub organization or owner/repository.');
    if (pins.some(name => name.toLowerCase() === pin.toLowerCase())) return setError('This shortcut is already pinned.');
    if (update([...pins, pin])) close();
  }

  return <section className="github-contributions-pins">
    <h3>Pinned shortcuts</h3>
    {pins.length > 0 && <ul>{pins.map(pin => <li key={pin}>
      <button className="github-pin-link" type="button" title={pin} onClick={() => browse(`https://github.com/${pin}`)}>{pin}<ArrowUpRight size={14} /></button>
      <button type="button" aria-label={`Remove ${pin}`} title={`Remove ${pin}`} onClick={() => {
        if (update(pins.filter(name => name !== pin))) add.current?.focus();
      }}><X size={15} /></button>
    </li>)}</ul>}
    <button ref={add} type="button" aria-expanded={editing} onClick={() => editing ? close() : setEditing(true)}><Plus size={14} />Add shortcut</button>
    {editing && <form onSubmit={submit} onKeyDown={event => {
      if (event.key === 'Escape') { event.stopPropagation(); event.preventDefault(); close(); }
    }}>
      <label htmlFor={inputId}>GitHub organization or repository</label>
      <div><input id={inputId} ref={editor} value={input} onChange={event => setInput(event.target.value)}
        placeholder="organization or owner/repository" maxLength={170} autoComplete="off" spellCheck={false} />
        <button type="submit">Add</button></div>
    </form>}
    {error && <p className="github-contributions-error" role="alert">{error}</p>}
  </section>;
}

export function GitHubContributions({ accountId }: { accountId: string }) {
  const [open, setOpen] = useState(false);
  const [linkError, setLinkError] = useState('');
  const { connection, graph, busy, error, signIn, signInError, request, connect } = useContributions(accountId, open);
  const wrapper = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const id = useId();

  const close = () => {
    setOpen(false);
    setLinkError('');
    trigger.current?.focus();
  };
  useEffect(() => {
    if (!open) return;
    closeButton.current?.focus();
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !wrapper.current?.contains(event.target)) { setOpen(false); setLinkError(''); }
    };
    window.addEventListener('pointerdown', outside, true);
    return () => window.removeEventListener('pointerdown', outside, true);
  }, [open]);

  const reconnect = graph?.status === 'reconnect' || graph?.status === 'disconnected';
  const connected = !!connection?.connection && !reconnect;
  const signedOut = !!connection && !connected;
  const snapshot = graph?.snapshot;
  const browse = (url: string) => {
    setLinkError('');
    void api.request('openExternal', { url }).catch(cause => setLinkError(errorText(cause)));
  };

  return <div className="github-contributions" ref={wrapper}>
    <button ref={trigger} type="button" className="icon-button toolbar-icon-button github-contributions-trigger"
      title="Contributions" aria-label="Contributions" aria-haspopup="dialog" aria-expanded={open}
      aria-controls={open ? id : undefined} onClick={() => open ? close() : setOpen(true)}><span className="github-activity-mark" aria-hidden="true" /></button>
    {open && <section id={id} role="dialog" aria-labelledby={`${id}-heading`} className="github-contributions-popover"
      data-signed-out={signedOut} onKeyDown={event => {
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
      }}>
      <header className="github-contributions-header">
        <span className="github-activity-mark" aria-hidden="true" />
        <h2 id={`${id}-heading`}>GitHub contributions</h2>
        <button ref={closeButton} type="button" aria-label="Close contributions" title="Close contributions" onClick={close}><X size={16} /></button>
      </header>
      {signedOut && <div className="github-contributions-sign-in">
        <GitHubOcticon icon="github" size={92} />
        <h3>{reconnect ? 'Reconnect GitHub' : 'Connect GitHub'}</h3>
        <p>Connect your account to see your contribution history here.</p>
        <button className="github-contributions-connect" type="button" disabled={!connection.available || signIn === 'starting'}
          onClick={() => void connect()}>{signIn === 'starting' ? 'Opening browser…' : 'Connect GitHub'}</button>
        {(signInError || !connection.available || signIn === 'waiting') &&
          <p role={signInError ? 'alert' : 'status'} className="github-contributions-sign-in-status">
            {signInError || (!connection.available ? 'GitHub connection is currently unavailable.' : 'Finish connecting in your browser.')}
          </p>}
      </div>}
      {!connection && <div className="github-contributions-notice" role="status">
        {error || 'Checking GitHub connection…'}
        {error && <button type="button" onClick={() => void request()}>Try again</button>}
      </div>}
      {connected && <>
        <div className="github-contributions-card">
          {snapshot ? <Calendar key={connection.connection!.id} snapshot={snapshot} />
            : <p className="github-contributions-notice" role="status">
              {error || (busy || graph?.status === 'refreshing' ? 'Loading contributions…' : 'Contributions are unavailable right now.')}
            </p>}
          <div className="github-contributions-refresh">
            <span role="status">{snapshot && error ? error : busy || graph?.status === 'refreshing' ? 'Refreshing…' :
              snapshot && graph?.status === 'unavailable' ? 'Showing saved contributions' : ''}</span>
            <button type="button" aria-label="Refresh contributions" title="Refresh contributions" disabled={busy}
              onClick={() => void request(true)}><RefreshCw size={13} /></button>
          </div>
        </div>
        <section className="github-contributions-shortcuts">
          <h3>Quick launch</h3>
          <div>{shortcutRows.map(({ icon, label }) => <button type="button" key={icon}
            onClick={() => browse(githubShortcut(icon, snapshot?.login ?? connection.connection!.login))}>
            <GitHubOcticon icon={icon} size={13} />{label}</button>)}</div>
        </section>
        <Pins accountId={accountId} browse={browse} />
        {linkError && <p className="github-contributions-error" role="alert">{linkError}</p>}
      </>}
    </section>}
  </div>;
}
