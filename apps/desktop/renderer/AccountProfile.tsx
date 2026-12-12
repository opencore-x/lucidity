import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { AtSign, Check, LoaderCircle, MessageCircle } from 'lucide-react';
import { HandleSchema, handleCandidates, normalizeHandle } from '@lucidity/shared';
import type { ChatRequests } from '../src/chatService';
import { api, errorText } from './api';
import { PersonAvatar } from './PersonButton';
import { Modal } from './ui';
import './accountProfile.css';

type Me = ChatRequests['chatMe']['output'];
type ProfileContext = {
  me?: Me; error: string; setupOpen: boolean; refresh: () => Promise<void>;
  claimed: (handle: string) => void; edit: () => void;
};
const Context = createContext<ProfileContext | null>(null);
export const useAccountProfile = () => useContext(Context);

/** Mounted inside the account-keyed shell, never across sign-ins. */
export function AccountProfileProvider({ accountId, children }: { accountId: string; children: ReactNode }) {
  const [me, setMe] = useState<Me>();
  const [error, setError] = useState('');
  const [dialog, setDialog] = useState<'offer' | 'edit'>();
  const alive = useRef(true), revision = useRef(0), offered = useRef(false);
  const offerKey = `handle-offered:${accountId}`;
  const refresh = useCallback(async () => {
    const request = ++revision.current;
    try {
      const value = await api.request('chatMe', undefined);
      if (alive.current && request === revision.current) { setMe(value); setError(''); }
    } catch (cause) { if (alive.current && request === revision.current) setError(errorText(cause)); }
  }, []);
  useEffect(() => {
    alive.current = true;
    void refresh();
    const update = () => { if (document.visibilityState === 'visible') void refresh(); };
    window.addEventListener('focus', update);
    const timer = setInterval(update, 60_000);
    return () => { alive.current = false; revision.current++; clearInterval(timer); window.removeEventListener('focus', update); };
  }, [refresh]);
  const markOffered = () => { offered.current = true; try { localStorage.setItem(offerKey, 'true'); } catch { /* still once this session */ } };
  useEffect(() => {
    if (!me || me.handle || offered.current) return;
    try { if (localStorage.getItem(offerKey)) return; } catch { /* storage may be unavailable */ }
    const timer = setTimeout(() => {
      // Never interrupt another form. Chat and Settings keep setup reachable.
      if (document.querySelector('.handle-gate')) { markOffered(); return; }
      if (document.querySelector('dialog[open]')) return;
      markOffered(); setDialog('offer');
    }, 900);
    return () => clearTimeout(timer);
  }, [me, offerKey]);
  useEffect(() => { if (me?.handle && dialog === 'offer') setDialog(undefined); }, [me?.handle, dialog]);
  const claimed = (handle: string) => {
    revision.current++; // A pre-save profile read must not restore the old handle.
    setMe(current => current ? { ...current, handle } : current);
    markOffered();
  };
  const edit = () => { markOffered(); setDialog('edit'); };
  return <Context.Provider value={{ me, error, setupOpen: !!dialog, refresh, claimed, edit }}>
    {children}
    {dialog && <HandleDialog key={dialog} offer={dialog === 'offer'} onClose={() => setDialog(undefined)} />}
  </Context.Provider>;
}

function HandleDialog({ offer, onClose }: { offer: boolean; onClose: () => void }) {
  const profile = useAccountProfile()!;
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  return <Modal title={offer ? 'Make yourself easy to find' : 'Your handle'} className="handle-dialog" initialFocus={input} onClose={() => { if (!busy) onClose(); }}>
    {profile.me && <HandleEditor me={profile.me} inputRef={input} onBusy={setBusy} onSaved={handle => { profile.claimed(handle); onClose(); }}
      onSkip={offer ? onClose : undefined} />}
  </Modal>;
}

export function ProfileSettings({ onBusy }: { onBusy?: (busy: boolean) => void }) {
  const profile = useAccountProfile();
  if (!profile) return null;
  if (!profile.me) return <ProfileLoading />;
  return <HandleEditor key={profile.me.id} me={profile.me} onSaved={profile.claimed} onBusy={onBusy} />;
}

function ProfileLoading() {
  const profile = useAccountProfile()!;
  return <div className="handle-loading" role="status">{profile.error ? <><p>{profile.error}</p><button onClick={() => void profile.refresh()}>Try again</button></> : <><LoaderCircle className="handle-spinner" size={20} /><p>Loading your profile…</p></>}</div>;
}

export function ChatIdentityGate({ children, active }: { children: ReactNode; active: boolean }) {
  const profile = useAccountProfile();
  if (!profile || profile.me?.handle) return children;
  if (!active || profile.setupOpen) return null;
  return <main className="handle-gate">
    <div className="handle-gate-content">
      <span className="handle-eyebrow"><MessageCircle size={16} /> CHAT</span>
      <h1>A familiar name.<br />A conversation away.</h1>
      <p className="handle-intro">Choose your @handle so colleagues can find you and start a conversation.</p>
      {profile.me ? <HandleEditor key={profile.me.id} me={profile.me} onSaved={profile.claimed} /> : <ProfileLoading />}
      <p className="handle-footnote">Code and Tasks are ready whenever you are.</p>
    </div>
  </main>;
}

export function HandleEditor({ me, onSaved, onSkip, onBusy, inputRef }: {
  me: Me; onSaved: (handle: string) => void; onSkip?: () => void; onBusy?: (busy: boolean) => void;
  inputRef?: React.RefObject<HTMLInputElement | null>;
}) {
  const id = useId();
  const [raw, setRaw] = useState(me.handle ?? '');
  const [verdict, setVerdict] = useState<{ handle: string; available: boolean; reason?: string }>();
  const [error, setError] = useState(''), [busy, setBusy] = useState(false), [saved, setSaved] = useState(false), [retry, setRetry] = useState(0);
  const alive = useRef(true), typed = useRef(false), saving = useRef(false);
  const canonical = normalizeHandle(raw), validation = HandleSchema.safeParse(raw);
  const unchanged = canonical === me.handle;
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    if (me.handle) return;
    let cancelled = false;
    void (async () => {
      for (const candidate of handleCandidates({ name: me.name }).slice(0, 4)) {
        if (cancelled || typed.current) return;
        try {
          const result = await api.request('chatHandleAvailable', { handle: candidate });
          if (cancelled || typed.current) return;
          if (result.available) { setRaw(candidate); setVerdict({ ...result, handle: candidate }); return; }
        } catch { return; }
      }
    })();
    return () => { cancelled = true; };
  }, [me.id, me.name, me.handle]);
  useEffect(() => {
    if (!validation.success || unchanged) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      void api.request('chatHandleAvailable', { handle: canonical }).then(result => {
        if (!cancelled) { setVerdict({ ...result, handle: canonical }); setError(''); }
      }, cause => { if (!cancelled) setError(errorText(cause)); });
    }, 400);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [canonical, unchanged, retry]);
  const current = verdict?.handle === canonical ? verdict : undefined;
  const available = validation.success && current?.available === true && !error;
  const checking = validation.success && !unchanged && !current && !error;
  const firstClaim = !me.handle;
  const saveLabel = busy ? 'Saving handle…' : unchanged ? 'Handle saved' : me.handle ? 'Save handle' : 'Use this handle';
  const hint = error || (!raw ? '3–20 characters. Letters, numbers and underscores.' : !validation.success ? validation.error.issues[0].message
    : unchanged ? 'This is your current handle.' : checking ? 'Checking availability…' : current?.available ? `@${canonical} is available` : current ? current.reason ?? 'That handle is taken. Try another.' : '');
  const save = async () => {
    if (!available || unchanged || saving.current) return;
    saving.current = true; setBusy(true); onBusy?.(true); setError('');
    try {
      const result = await api.request('chatClaimHandle', { handle: canonical });
      if (!alive.current) return;
      setSaved(true); onSaved(result.handle);
    } catch (cause) { if (alive.current) { setError(errorText(cause)); setVerdict(undefined); } }
    finally { saving.current = false; if (alive.current) { setBusy(false); onBusy?.(false); } }
  };
  return <form className="handle-editor" onSubmit={event => { event.preventDefault(); void save(); }}>
    <div className="handle-identity"><PersonAvatar person={me} large /><div><strong>{me.name}</strong><span>{canonical ? `@${canonical}` : 'Your place in Lucidity'}</span></div><AtSign size={24} className="handle-watermark" aria-hidden="true" /></div>
    <div className="handle-fields">
      <label htmlFor={id}>Your handle</label>
      <div className={`handle-input ${available ? 'available' : ''}`}><span aria-hidden="true">@</span><input id={id} ref={inputRef} value={raw} placeholder="yourname" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={40} disabled={busy}
        aria-describedby={`${id}-hint`} aria-invalid={!!raw && (!validation.success || !!error || current?.available === false)}
        onChange={event => { typed.current = true; setRaw(event.target.value); setVerdict(undefined); setError(''); setSaved(false); }} />
        {!firstClaim && <button className="handle-save" type="submit" disabled={!available || unchanged || busy} aria-label={saveLabel} title={saveLabel}>
          {checking || busy ? <LoaderCircle size={18} className="handle-spinner" aria-hidden="true" /> : <Check size={18} aria-hidden="true" />}
        </button>}</div>
      <div id={`${id}-hint`} className={`handle-hint ${error || (!!raw && !validation.success) || current?.available === false ? 'bad' : available ? 'good' : ''}`} role="status">{saved && unchanged ? 'Your handle is saved across Lucidity.' : hint}
        {error && <button type="button" onClick={() => { setError(''); setVerdict(undefined); setRetry(value => value + 1); }}>Check again</button>}</div>
      <p className="handle-explanation">{me.handle ? 'Changing your handle frees your old one immediately. Old profile links may lead to someone else.' : 'People can find and message you with this. You can change it later in Settings.'}</p>
    </div>
    {firstClaim && <div className="handle-actions">
      <button className="handle-save handle-primary" type="submit" disabled={!available || busy}>
        {checking || busy ? <LoaderCircle size={18} className="handle-spinner" aria-hidden="true" /> : null}
        {busy ? 'Saving…' : canonical && validation.success ? `Use @${canonical}` : 'Choose a handle'}
      </button>
      {onSkip && <button type="button" className="handle-skip" disabled={busy} onClick={onSkip}>Set up later</button>}
    </div>}
  </form>;
}
