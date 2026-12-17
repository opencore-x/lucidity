import { useContext, useEffect, useRef, useState } from 'react';
import { LoaderCircle } from 'lucide-react';
import type { ConnectionView } from '../src/protocol';
import { canChangePairing } from '../src/onboarding';
import { ComputerRow, PairingSignIn, PairingWarnings, ReturnToComputerSetup, pairingNeedsSignIn, useComputerPairing } from './ComputerPairing';
import { SettingRow } from './settingsUi';
import { Modal } from './ui';

export function ComputerPairingSettings({ connection, disabled, onBusy }: {
  connection: ConnectionView | null;
  disabled: boolean;
  onBusy: (busy: boolean) => void;
}) {
  const leave = useContext(ReturnToComputerSetup);
  const computer = connection?.presence?.computer;
  const [target, setTarget] = useState<{ id: string; name: string; pairedAt: string }>();
  const [changed, setChanged] = useState(false);
  const cancel = useRef<HTMLButtonElement>(null);
  const pairing = useComputerPairing(!!leave && !!connection?.connected, JSON.stringify([computer?.id, computer?.pairedAt]), result => {
    if (!target) return;
    if (result.status === 'disconnected' && (!result.computerId || result.computerId === target.id)) leave?.(target.id);
    if (result.status === 'changed') { setTarget(undefined); setChanged(true); }
  });
  const { info, sending, checking, error } = pairing;
  const pending = !!target && (sending || checking);
  useEffect(() => { onBusy(pending); return () => onBusy(false); }, [pending, onBusy]);
  if (!leave) return null;
  const signIn = pairingNeedsSignIn(info);
  const allowed = !!connection && !!computer && !disabled && !signIn && !sending && !checking && canChangePairing(connection, info, computer.id);
  const close = () => { if (!pending) setTarget(undefined); };
  const stale = !!target && connection?.connected && computer !== undefined && (computer?.id !== target.id || computer?.pairedAt !== target.pairedAt);
  const confirmedInfo = info?.computerId === target?.id ? info : undefined;

  return <section className="settings-section" aria-label="Computer pairing">
    <SettingRow label="Computer connection" description="Disconnect this computer from your Lucidity account.">
      <button className="quiet-button" disabled={!allowed} onClick={() => { if (computer) { setChanged(false); setTarget(computer); } }}>Disconnect computer</button>
    </SettingRow>
    {signIn && !target && <PairingSignIn />}
    {error && !target && <p className="settings-error" role="alert">{error} <button className="settings-link" onClick={() => void pairing.read()}>Try again</button></p>}
    {changed && <p className="settings-message" role="status">The paired computer changed. Review the current connection.</p>}
    {target && <Modal title={`Disconnect ${target.name}?`} className="settings-confirm computer-disconnect" initialFocus={cancel} onClose={close}>
      <div className="settings-confirm-body">
        {pending ? <p className="computer-setup-status" role="status"><LoaderCircle aria-hidden="true" />{sending ? 'Disconnecting this computer…' : 'Checking whether this computer disconnected…'}</p> : <>
          <ComputerRow name={target.name} detail="Paired computer" will="disconnect" />
          <p>Lucidity will lose remote access to {target.name}. Files and repositories stay there. You’ll need to set up a computer to keep using Lucidity on this desktop.</p>
          <PairingWarnings info={confirmedInfo} refresh={() => void pairing.read()} />
          {stale ? <p role="alert">The paired computer changed. Close this confirmation and review the current connection.</p>
            : info?.status === 'failed' && <p role="alert">{info.message || 'Couldn’t disconnect this computer. Try again.'}</p>}
          {signIn && <PairingSignIn />}
        </>}
        {error && <p role="status">{error}</p>}
      </div>
      <footer>
        <button ref={cancel} disabled={pending} onClick={close}>Cancel</button>
        <button className="danger-button" disabled={!allowed || stale || confirmedInfo?.activeWork || computer?.id !== target.id}
          onClick={() => void pairing.change('disconnectComputer', target.id, target.pairedAt)}>Disconnect computer</button>
      </footer>
    </Modal>}
  </section>;
}
