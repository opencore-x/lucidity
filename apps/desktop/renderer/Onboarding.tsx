import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Laptop, LoaderCircle, Monitor, TriangleAlert } from 'lucide-react';
import type { ConnectionView } from '../src/protocol';
import type { DaemonSetupState } from '../src/daemonSetup';
import { desktopDisplayName } from '../src/applicationIdentity';
import { canChangePairing, computerPlatform, keepsDesktopOpen, migrateDesktopPairing, pairingKey, readPairing, readyComputer, sameComputerName, verifiedLocalComputer } from '../src/onboarding';
import { DesktopShell } from './DesktopShell';
import { BrandMark } from './BrandMark';
import { ComputerRow, PairingSignIn, PairingWarnings, ReturnToComputerSetup, pairingNeedsSignIn, useComputerPairing } from './ComputerPairing';
import { SoftwareUpdateSetting } from './SoftwareUpdates';
import { api } from './api';
import './onboarding.css';

export function DesktopEntry({ connection }: { connection: ConnectionView }) {
  const accountId = connection.account!.id;
  const [confirmed, setConfirmed] = useState(() => readPairing(accountId, localStorage));
  const [disconnected, setDisconnected] = useState<string>();
  const [madeChoice, setMadeChoice] = useState(false);
  const leaveSetup = (id: string) => {
    try { localStorage.setItem(pairingKey(accountId), id); } catch { /* retain the current session */ }
    setConfirmed(id);
  };
  const requireSetup = () => {
    try { localStorage.setItem(pairingKey(accountId), ''); } catch { /* retain the current session */ }
    setConfirmed(undefined);
  };
  const established = confirmed && readyComputer(connection);
  const migrating = !confirmed && !disconnected && !madeChoice ? migrateDesktopPairing(connection, accountId, localStorage) : undefined;
  const pairingId = established ?? confirmed ?? migrating;
  const opened = keepsDesktopOpen(connection, pairingId);
  useEffect(() => {
    if (confirmed && !opened) requireSetup();
    if (pairingId && opened && pairingId !== confirmed) leaveSetup(pairingId);
  }, [confirmed, opened, pairingId]);
  return opened ? <ReturnToComputerSetup.Provider value={id => { setDisconnected(id); requireSetup(); }}>
    <DesktopShell accountId={accountId} computerId={pairingId!} connection={connection} />
  </ReturnToComputerSetup.Provider> : disconnected && connection.presence?.computer?.id === disconnected ? <main className="onboarding"><section className="onboarding-panel"><p className="computer-setup-status" role="status"><LoaderCircle aria-hidden="true" /> Checking for a paired computer…</p></section></main>
    : <Onboarding connection={connection} onChoose={() => setMadeChoice(true)} onFinish={leaveSetup} />;
}

export function Onboarding({ connection, onChoose, onFinish }: { connection: ConnectionView; onChoose: () => void; onFinish: (id: string) => void }) {
  const paired = connection.presence?.computer;
  const [selected, setSelected] = useState<string>();
  const [target, setConfirm] = useState<{ id: string; pairedAt: string }>();
  const confirm = target?.id;
  const [switched, setSwitched] = useState<string>();
  const [local, setLocal] = useState<DaemonSetupState>();
  const [restoring, setRestoring] = useState(false);
  const [showRestore, setShowRestore] = useState(false);
  const [starting, setStarting] = useState(false);
  const [expired, setExpired] = useState(false);
  const [setupError, setSetupError] = useState(false);
  const [reviewChanged, setReviewChanged] = useState(false);
  const [differentComputer, setDifferentComputer] = useState(false);
  const automaticallyStarted = useRef<string | undefined>(undefined);
  const startLock = useRef(false);
  const active = useRef(true);
  const heading = useRef<HTMLHeadingElement>(null);
  const current = useRef(connection); current.current = connection;
  const pairing = useComputerPairing(connection.connected && !expired, `${paired?.id ?? ''}:${paired?.pairedAt ?? ''}:${connection.presence?.daemonConnected}`, result => {
    if (result.status === 'connected' && result.computerId && result.computerId !== confirm && result.verifiedLocal) {
      setSwitched(result.computerId); setConfirm(undefined);
    }
    if (result.status === 'changed') { setConfirm(undefined); setReviewChanged(true); }
  });
  const { info, sending, checking } = pairing;
  const currentInfo = useRef(info); currentInfo.current = info;
  const ready = readyComputer(connection);
  const verified = verifiedLocalComputer(connection, info);
  useEffect(() => {
    if (!verified || ready) { setShowRestore(false); return; }
    const timer = setTimeout(() => setShowRestore(true), 500);
    return () => clearTimeout(timer);
  }, [verified, ready]);
  const localName = info?.localName || 'This computer';
  const os = computerPlatform(info?.platform || api.platform || '');
  const matchingName = !!paired && !verified && (!connection.localComputerId || connection.localComputerId === paired.id) && sameComputerName(info?.localName ?? '', paired.name);
  const willWait = !!selected && selected === paired?.id;
  const changing = sending || checking;
  useEffect(() => {
    if (ready && !changing && (verified || ready === selected || ready === switched)) onFinish(ready);
  }, [ready, changing, verified, selected, switched, onFinish]);
  const start = async (expectedLocalId?: string) => {
    const view = current.current;
    if (startLock.current || !view.connected ||
        (expectedLocalId ? view.presence?.computer?.id !== expectedLocalId || !verifiedLocalComputer(view, currentInfo.current) : view.presence?.computer !== null)) return;
    startLock.current = true; setStarting(true); setRestoring(!!expectedLocalId); setSetupError(false);
    try {
      const result = await api.request('startDaemonSetup', undefined);
      if (active.current) {
        setLocal(result);
        // A slow launch can settle without another presence event.
        if (!result.running) void pairing.read();
      }
    }
    catch { if (active.current) setSetupError(true); }
    finally { startLock.current = false; if (active.current) setStarting(false); }
  };
  useEffect(() => {
    if (!verified || !paired || ready || !connection.connected || connection.presence?.daemonConnected ||
        !info || info.status !== 'idle' || automaticallyStarted.current === paired.id) return;
    automaticallyStarted.current = paired.id;
    // The installed app may already be restoring on sign-in. Do not launch a second attempt.
    void api.request('daemonSetupState', undefined).then(state => {
      if (!active.current) return;
      if (state.running) { setRestoring(true); setLocal(state); }
      else void start(paired.id);
    }).catch(() => { if (active.current) setSetupError(true); });
  }, [verified, paired?.id, ready, connection.connected, connection.presence?.daemonConnected, info?.status]);
  useEffect(() => {
    if (!connection.connected || paired !== null) return;
    let current = true;
    void api.request('daemonSetupState', undefined).then(result => {
      if (current && result.running) setLocal(result);
    }).catch(() => {});
    return () => { current = false; };
  }, [connection.connected, paired === null]);
  useEffect(() => {
    if (!local?.running || expired) return;
    let polling = false;
    const timer = setInterval(async () => {
      if (polling) return;
      polling = true;
      try {
        const state = await api.request('daemonSetupState', undefined);
        if (active.current) setLocal(state);
      } catch { if (active.current) { setLocal(undefined); setSetupError(true); } }
      finally { polling = false; }
    }, 1500);
    return () => clearInterval(timer);
  }, [local?.running, expired]);
  useEffect(() => {
    active.current = true;
    const unsubscribe = api.subscribe(event => { if (event.type === 'prepareClose') void api.request('confirmClose', { saved: true }); });
    return () => { active.current = false; unsubscribe(); };
  }, []);
  const stale = !!confirm && connection.connected && paired !== undefined && (paired?.id !== confirm || paired?.pairedAt !== target?.pairedAt);
  const launch = () => {
    if (!connection.connected || !info) return;
    onChoose();
    setReviewChanged(false);
    if (paired) { if (canChangePairing(connection, info, paired.id)) setConfirm(paired); }
    else if (paired === null) void start();
  };
  const oldConnection = !!paired && paired.id === confirm ? paired : undefined;
  const online = !!connection.presence?.daemonConnected && (verified || willWait || (!!switched && switched === paired?.id));
  const registering = online && !connection.presence?.runtime;
  const awaitingCompatibility = online && !registering && connection.workReady === false;
  const incompatible = awaitingCompatibility && connection.compatibility === 'blocked';
  const needsSignIn = connection.signInRequired || pairingNeedsSignIn(info) || local?.message === 'Sign in again to manage this computer.';
  const failedRestore = info?.status === 'failed' && !ready;
  // Passive checks (including a switch whose reply was lost) may have no
  // outstanding startDaemonSetup call. Retrying only reads the pairing.
  const waiting = connection.connected && !sending && !starting && !incompatible && !needsSignIn &&
    (checking || local?.running || paired === undefined || ((registering || awaitingCompatibility) && !failedRestore));
  useEffect(() => {
    if (!waiting) { setExpired(false); return; }
    if (expired) return;
    const timer = setTimeout(() => setExpired(true), 120_000);
    return () => clearTimeout(timer);
  }, [waiting, expired]);
  const recheck = () => setExpired(false);
  const timeoutMessage = registering ? 'This computer connected, but its background service hasn’t finished starting.'
    : awaitingCompatibility ? `${desktopDisplayName} couldn’t confirm compatibility. Check your connection and try again.`
    : `${desktopDisplayName} couldn’t confirm the connection. Check your network and try again.`;
  const failedLocal = !starting && !local?.running && (setupError || failedRestore || (!!local && (!local.available || !!local.message)));
  const setupFailure = (local?.message || (failedRestore ? info?.message : undefined))?.replace(' You can explore Lucidity and finish setup after updating the app.', '');
  const showingSetup = verified || starting || !!local || !!switched || !!info && (info.status === 'preparing' || info.status === 'checking');
  const preparing = sending || info?.status === 'preparing';
  const title = needsSignIn ? 'Sign in again'
    : !connection.connected ? 'This computer is offline'
    : waiting && expired ? 'Connection not confirmed'
    : incompatible ? `Update ${desktopDisplayName} to continue`
    : registering && !failedLocal ? 'Starting the background service'
    : awaitingCompatibility && !failedLocal ? (connection.compatibility === 'updating' ? 'Updating your computer' : 'Checking compatibility')
    : changing ? (preparing ? 'Preparing this computer' : confirm ? 'Checking the switch' : 'Checking your computer')
    : stale || reviewChanged ? 'The paired computer changed'
    : oldConnection ? (matchingName ? 'Disconnect previous connection?' : `Disconnect ${oldConnection.name}?`)
    : willWait ? `Connecting to ${paired?.name}`
    : failedLocal ? 'Couldn’t finish setup'
    : showingSetup ? (verified || restoring ? showRestore ? 'Restoring your connection' : 'Checking your computer' : 'Getting this computer ready')
    : paired && !matchingName ? 'Choose a computer' : 'Set up this computer';
  useEffect(() => { heading.current?.focus(); }, [title]);
  const recent = paired?.lastSeenAt ? new Date(paired.lastSeenAt) : undefined;
  const lastOnline = recent && Number.isFinite(recent.getTime()) ? `Last online ${recent.toLocaleString()}` : undefined;
  const canChooseLocal = !!info && !needsSignIn && connection.connected && (paired === null || (!!paired && canChangePairing(connection, info, paired.id)));
  const clearChoice = () => { setConfirm(undefined); setSelected(undefined); setReviewChanged(false); setDifferentComputer(false); };
  const keepPaired = (id: string) => { onChoose(); setReviewChanged(false); setSelected(id); };
  return <main className="onboarding" aria-label="Computer setup">
    <aside className="onboarding-story"><div className="onboarding-brand"><BrandMark size={32} /><span>{desktopDisplayName}</span></div></aside>
    <section className="onboarding-panel">
      <div className="onboarding-content">
        <h2 ref={heading} tabIndex={-1}>{oldConnection && !changing && !stale && <TriangleAlert aria-hidden="true" />} {title}</h2>
        {needsSignIn ? <><p role="alert">{desktopDisplayName} couldn’t verify your session. Sign in again to finish connecting this computer.</p>
          <div className="onboarding-actions"><PairingSignIn /></div></>
          : !connection.connected ? <p role="status">Check your internet connection. {desktopDisplayName} will reconnect automatically.</p>
          : waiting && expired ? <><p role="alert">{timeoutMessage}</p>
            <button className="primary-button" onClick={recheck}>Check again</button></>
          : incompatible ? <><p className="onboarding-lead">{connection.message || 'An update is required to connect.'}</p><SoftwareUpdateSetting /></>
          : registering && !failedLocal ? <p className="computer-setup-status" role="status"><LoaderCircle aria-hidden="true" />
            Waiting for this computer to finish starting. First setup can take a few minutes.</p>
          : awaitingCompatibility && !failedLocal ? <p className="computer-setup-status" role="status"><LoaderCircle aria-hidden="true" />
            {connection.compatibility === 'updating' ? `${desktopDisplayName} will open when the update finishes.` : `Checking that ${desktopDisplayName} can work with your paired computer.`}</p>
          : changing ? <p className="computer-setup-status" role="status"><LoaderCircle aria-hidden="true" />{preparing && confirm
          ? 'Checking the new connection before disconnecting your paired computer.'
          : preparing ? 'Starting the background service. First setup can take a few minutes.'
          : `Checking which computer is paired. ${desktopDisplayName} will retry this check automatically.`}</p>
          : stale || reviewChanged ? <><p className="onboarding-lead">Review the current pairing before deciding what to disconnect.</p><button className="primary-button" onClick={() => { clearChoice(); void pairing.read(); }}>Review connection</button></>
          : oldConnection ? <>
            <ComputerRow name={oldConnection.name} detail={matchingName ? 'Previous connection' : 'Paired computer'} will="disconnect" />
            <ComputerRow name={localName} detail={['This computer', os].filter(Boolean).join(' · ')} will="connect" />
            {matchingName && <p>{desktopDisplayName} couldn’t verify that the previous connection belongs to this PC.</p>}
            <p>{desktopDisplayName} will lose remote access {matchingName ? 'through that pairing' : `to ${oldConnection.name}`}. Files and repositories stay on their current computer.</p>
            <PairingWarnings info={info?.computerId === confirm ? info : undefined} refresh={() => void pairing.read()} />
            {info?.status === 'failed' && <p role="alert">{info.message || 'Couldn’t verify the new connection. Check your internet connection and try again.'}</p>}
            <div className="onboarding-actions"><button autoFocus className="quiet-button" onClick={clearChoice}>Cancel</button>
              <button className="danger-button" disabled={needsSignIn || info?.activeWork || !canChangePairing(connection, info, oldConnection.id)}
                onClick={() => void pairing.change('switchComputer', oldConnection.id, oldConnection.pairedAt)}>{info?.status === 'failed' ? 'Try again' : 'Disconnect and switch'}</button></div>
          </> : willWait ? <><ComputerRow name={paired!.name} detail={lastOnline} />
            <p role="status">{desktopDisplayName} will reconnect automatically when this computer is back online.</p>
            <button className="quiet-button" onClick={clearChoice}><ArrowLeft size={14} /> Back</button></>
          : failedLocal ? <><p role="alert">{setupError ? `${desktopDisplayName} couldn’t confirm setup. Review the connection and try again.` : setupFailure || 'Computer setup is unavailable.'}</p>
            {(paired && !verified || setupError) ? <button className="primary-button" onClick={() => { setLocal(undefined); setSetupError(false); void pairing.read(); }}>Review connection</button>
              : <button className="primary-button" disabled={needsSignIn || !connection.connected || (paired !== null && !verified)} onClick={() => void start(verified ? paired?.id : undefined)}>Try again</button>}
            {local?.available === false && <SoftwareUpdateSetting />}</>
          : showingSetup ? <><ComputerRow name={localName} detail={['This computer', os].filter(Boolean).join(' · ')} />
            {(!(verified || restoring) || showRestore) && <p className="computer-setup-status" role="status"><LoaderCircle aria-hidden="true" />{verified || restoring ? 'Restoring your connection on this computer…' : 'First setup can take a few minutes. Code opens when the connection is ready.'}</p>}</>
          : !info || paired === undefined ? <p role="status">Checking your computer…</p>
          : paired && !matchingName ? <>
            <p className="onboarding-lead">Choose where {desktopDisplayName} will run.</p>
            <div className="onboarding-options">
              <button className="option-card" disabled={!canChooseLocal} onClick={launch}>
                <span className="option-card-icon" aria-hidden="true"><Laptop size={34} /><ArrowRight size={16} /></span>
                <span><strong>Use this computer</strong><small>{[localName, os].filter(Boolean).join(' · ')}</small>
                  <small className="onboarding-disconnect"><TriangleAlert size={14} aria-hidden="true" /> Disconnects {paired.name}</small></span>
              </button>
              <button className="option-card option-card-emphasis" onClick={() => keepPaired(paired.id)}>
                <span className="option-card-icon" aria-hidden="true"><Monitor size={34} /><ArrowRight size={16} /></span>
                <span><span className="onboarding-recommendation">Recommended</span><strong>Use {paired.name}</strong>
                  <small>{connection.presence?.daemonConnected ? 'Online' : 'Offline'}{!connection.presence?.daemonConnected && lastOnline ? ` · ${lastOnline}` : ''}</small></span>
              </button>
            </div>
            <p>{desktopDisplayName} reconnects automatically to the computer you keep paired. You’ll confirm before switching.</p>
          </> : <>
            {matchingName ? <p>Your account already has a computer with this name. It may be this PC.</p> : <p>Connect this computer to finish setting up {desktopDisplayName}.</p>}
            <ComputerRow name={localName} detail={['This computer', os].filter(Boolean).join(' · ')} />
            {matchingName && <p className="onboarding-disconnect"><TriangleAlert size={15} aria-hidden="true" /> Disconnects the earlier connection{lastOnline ? ` · ${lastOnline}` : ''}</p>}
            <div className="onboarding-actions">
              <button className="primary-button" disabled={!canChooseLocal} onClick={launch}>Use this computer</button>
              {matchingName && <button className="quiet-button" aria-expanded={differentComputer} onClick={() => setDifferentComputer(value => !value)}>These are different computers</button>}
            </div>
            {matchingName && differentComputer && <div className="onboarding-existing-option">
              <p>If the saved connection belongs to another computer, you can keep using it. {desktopDisplayName} will reconnect when it’s available.</p>
              <button className="quiet-button" onClick={() => keepPaired(paired!.id)}>Use existing connection</button>
            </div>}
          </>}
        {pairing.error && !needsSignIn && !expired && <p className="form-error" role="alert">{pairing.error}{!changing && <> <button className="quiet-button" onClick={() => void pairing.read()}>Try again</button></>}</p>}
      </div>
    </section>
  </main>;
}
