import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, ArrowRight, Check, Laptop, Monitor, Network } from 'lucide-react';
import type { ConnectionView } from '../src/protocol';
import type { DaemonSetupState } from '../src/daemonSetup';
import { needsOnboarding, onboardingChoice, onboardingComputer, type ComputerChoice } from '../src/onboarding';
import { DesktopShell } from './DesktopShell';
import { BrandMark } from './BrandMark';
import { RepositoryFoldersButton } from './RepositoryFoldersButton';
import { api, errorText } from './api';
import './onboarding.css';

export function DesktopEntry({ connection }: { connection: ConnectionView }) {
  const account = connection.account!;
  const [setup, setSetup] = useState(() => needsOnboarding(account.id, localStorage));
  const finish = () => {
    try { localStorage.setItem(`desktop-onboarding:${account.id}`, 'done'); } catch { /* current session can continue */ }
    setSetup(false);
  };
  return setup ? <Onboarding connection={connection} onFinish={finish} />
    : <DesktopShell accountId={account.id} />;
}

export function Onboarding({ connection, onFinish }: { connection: ConnectionView; onFinish: () => void }) {
  const [step, setStep] = useState(0), [chosenComputer, setChosenComputer] = useState<ComputerChoice>('local');
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const [selectedComputer, setSelectedComputer] = useState<string>();
  const [setup, setSetup] = useState<DaemonSetupState>();
  const heading = useRef<HTMLHeadingElement>(null), alive = useRef(true);
  const available = onboardingChoice(connection);
  const pairedHere = available === 'local';
  const needsSetup = available === 'unpaired';
  const choice = pairedHere ? 'local' : chosenComputer;
  const computer = onboardingComputer(connection, choice);
  const needsControl = computer.ready && !computer.writable;
  const canSetUpHere = needsSetup || computer.local;
  const pairedOnline = connection.presence?.daemonConnected;
  const pairedStatus = pairedOnline ? 'Connected · Agent already running' : 'Paired · Waiting for connection';
  const repositoriesReady = computer.ready && connection.presence?.computer?.id === selectedComputer;
  useEffect(() => { heading.current?.focus(); }, [step]);
  useEffect(() => {
    // Signing in already started this computer's setup, so open on its progress.
    let active = true;
    void api.request('daemonSetupState', undefined).then(state => {
      if (!active || !state.running) return;
      setSetup(state); setChosenComputer('local'); setStep(current => current === 0 ? 1 : current);
    }).catch(() => {});
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (step !== 1 || choice !== 'local' || computer.online) return;
    let active = true, timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      try { const state = await api.request('daemonSetupState', undefined); if (active) setSetup(state); }
      catch { if (active) setSetup({ available: false, running: false, message: 'Could not check computer setup. Go back and try again.' }); }
      if (active) timer = setTimeout(() => void refresh(), 1500);
    };
    void refresh();
    return () => { active = false; clearTimeout(timer); };
  }, [step, choice, computer.online]);
  useEffect(() => {
    alive.current = true;
    const unsubscribe = api.subscribe(event => { if (event.type === 'prepareClose') void api.request('confirmClose', { saved: true }); });
    return () => { alive.current = false; unsubscribe(); };
  }, []);
  const control = async () => {
    setBusy(true); setError('');
    try { await api.request('takeControl', undefined); }
    catch (cause) { if (alive.current) setError(errorText(cause)); }
    finally { if (alive.current) setBusy(false); }
  };
  const next = () => { setSelectedComputer(connection.presence?.computer?.id); setStep(2); };
  const startSetup = async () => {
    setBusy(true); setError('');
    try { const state = await api.request('startDaemonSetup', undefined); if (alive.current) setSetup(state); }
    catch (cause) { if (alive.current) setError(errorText(cause)); }
    finally { if (alive.current) setBusy(false); }
  };
  const actions = (primary: ReactNode, showSkip = true) => <div className="onboarding-actions">{primary}{showSkip && <button className="quiet-button" disabled={busy} onClick={onFinish}>Set up later</button>}</div>;
  return <main className="onboarding" aria-label="Welcome to Lucidity">
    <aside className="onboarding-story">
      <div className="onboarding-brand"><BrandMark size={32} /><span>Lucidity</span></div>
      <div className="onboarding-promise"><span className="onboarding-eyebrow">A place for your work</span><h1>Pick up<br />where you left off.</h1><p>Your ideas, conversations and code.<br />Connected across your devices.</p></div>
      <ol className="onboarding-progress" aria-label="Setup progress">{['Choose your computer', 'Connect your workspace', 'Bring your repositories'].map((label, index) => <li key={label} aria-current={step === index ? 'step' : undefined}><span>{index < step ? <Check size={13} /> : index + 1}</span>{label}</li>)}</ol>
    </aside>
    <section className="onboarding-panel">
      <header>{step > 0 && <button className="quiet-button" disabled={busy} onClick={() => { setError(''); setStep(step - 1); }}><ArrowLeft size={15} /> Back</button>}<span>{connection.account?.name}</span></header>
      <div className="onboarding-content">
        <span className="onboarding-eyebrow">{step + 1} / 3</span>
        <h2 tabIndex={-1} ref={heading}>{step === 0 ? 'Where will you work?' : step === 1 ? pairedHere ? 'Use this computer.' : choice === 'local' ? 'Make this computer yours.' : 'Your work is already there.' : 'Repositories'}</h2>
        {step === 0 && <>
          <p className="onboarding-lead">Choose the computer that holds your code and runs your agents.</p>
          <div className="onboarding-options">
            <button className={needsSetup ? 'option-card option-card-emphasis' : 'option-card'} disabled={!needsSetup && !pairedHere} onClick={() => { setChosenComputer('local'); setStep(1); }}>
              <span className="option-card-icon" aria-hidden="true"><Laptop size={38} strokeWidth={1.5} /><ArrowRight size={18} /></span>
              <span>
                {needsSetup && <span className="onboarding-recommendation">Recommended</span>}
                <strong>{pairedHere ? `${pairedOnline ? 'Continue with' : 'Connect to'} ${computer.name}` : 'Set up this computer'}</strong>
                <small>{pairedHere ? pairedStatus : needsSetup ? 'Set up the background agent to work with your local repositories.' : available === 'remote' ? `Your account is paired with ${computer.name}.` : 'Checking your account before setup…'}</small>
              </span>
            </button>
            <button className="option-card" disabled={available !== 'remote'} onClick={() => { setChosenComputer('remote'); setStep(1); }}>
              <span className="option-card-icon" aria-hidden="true"><Network size={38} strokeWidth={1.5} /><ArrowRight size={18} /></span>
              <span>
                <strong>{available === 'remote' ? `Connect to ${computer.name}` : 'Connect to a different computer'}</strong>
                <small>{available === 'remote' ? pairedStatus : available ? 'No other computer is paired.' : 'Checking for your paired computer…'}</small>
              </span>
            </button>
          </div>
          <button className="onboarding-later" onClick={onFinish}>Explore first, set up later</button>
        </>}
        {step === 1 && <>
          <p className="onboarding-lead">{pairedHere ? 'Your repositories and agents are already paired with this computer.' : choice === 'local' ? 'Lucidity uses a separate background agent, so closing the desktop app won’t interrupt work on a configured computer.' : 'Sign in with the same account on both devices. Your repositories and agents stay on the paired computer.'}</p>
          <div className="onboarding-connection"><Monitor size={24} /><div><strong>{computer.matches ? computer.name : choice === 'local' ? 'This computer' : 'Paired computer'}</strong><span>{computer.online ? 'Connected' : computer.matches ? 'Waiting for connection' : choice === 'local' ? 'Background agent not connected here' : 'No remote computer connected'}</span></div>{computer.ready && <Check size={20} />}</div>
          {!computer.ready && <p className="onboarding-explanation" role="status">{computer.online ? connection.message || 'This computer needs a compatible Lucidity update.' : choice === 'local'
            ? !canSetUpHere ? available === 'remote'
              ? `Your account is paired with ${computer.name}. Go back to connect to it.`
              : 'Checking your account before setting up this computer…'
              : setup?.message ?? (setup?.available ? 'Open guided setup to connect your account and enable background startup. Continue here once this computer connects.' : 'Checking computer setup…')
            : 'Open Lucidity’s agent on your paired computer and keep it online. It will appear here when connected.'}</p>}
          {needsControl && <p className="onboarding-explanation">Another device currently controls this computer. Use it here to choose repositories.</p>}
          {actions(choice === 'local' && !computer.online
            ? <button className="primary-button" disabled={busy || !canSetUpHere || !setup?.available || setup.running} onClick={() => void startSetup()}>{setup?.running ? 'Setup in progress…' : busy ? 'Opening setup…' : 'Set up background agent'}</button>
            : needsControl
            ? <button className="primary-button" disabled={busy} onClick={() => void control()}>{busy ? 'Connecting…' : 'Use on this device'}</button>
            : <button className="primary-button" disabled={!computer.writable} onClick={next}>Continue <ArrowRight size={16} /></button>)}
        </>}
        {step === 2 && <>
          {repositoriesReady ? <>
            <p className="onboarding-lead">Repositories already configured on {computer.name} will be available when you open Lucidity.</p>
            {computer.local ? <RepositoryFoldersButton /> : <p className="onboarding-explanation">To add repositories later, open Lucidity on {computer.name} and choose Add folder.</p>}
          </> : <p className="onboarding-explanation" role="status">The computer connection changed. Go back to check it before adding repositories.</p>}
          {actions(<button className="primary-button" disabled={!repositoriesReady} onClick={onFinish}>Open Lucidity <ArrowRight size={16} /></button>, !repositoriesReady)}
        </>}
        {error && <p className="form-error" role="alert">{error}</p>}
      </div>
    </section>
  </main>;
}
