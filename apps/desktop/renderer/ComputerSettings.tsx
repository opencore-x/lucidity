import { ProviderAccountsSettings } from './ProviderAccountsSettings';
import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { BATCH_INSTRUCTIONS_MAX, DEFAULT_BATCH_INSTRUCTIONS, DELIVERY_CHANNELS } from '@lucidity/shared';
import { useComputerSettings } from './useComputerSettings';
import { DefaultModelSettings } from './DefaultModelSettings';
import { LegacyDefaultModelSettings } from './LegacyDefaultModelSettings';
import { SettingRow } from './settingsUi';
import { Modal } from './ui';
import { ComputerPairingSettings } from './ComputerPairingSettings';

export type ComputerPage = 'accounts' | 'models' | 'voice' | 'schedule' | 'computer';
const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function Toggle({ id, checked, onChange }: { id: string; checked: boolean; onChange: (value: boolean) => void }) {
  return <input id={id} className="settings-toggle" type="checkbox" role="switch" checked={checked} onChange={e => onChange(e.target.checked)} />;
}

/** Saved on its own and applied to the next turn, so it never joins the restart draft. */
function BatchInstructions({ saved, disabled, onSave }: { saved?: string; disabled: boolean; onSave: (text: string) => Promise<unknown> }) {
  const current = saved ?? DEFAULT_BATCH_INSTRUCTIONS;
  const [text, setText] = useState(current);
  const [saving, setSaving] = useState(false);
  useEffect(() => { setText(current); }, [current]);
  const trimmed = text.trim();
  const save = (value: string) => { setSaving(true); void onSave(value).finally(() => setSaving(false)); };
  return <section className="settings-section"><h3>Batch mode</h3>
    <p className="settings-section-description">Batch mode turns on when two or more messages are queued for a coding conversation and ends when the queue empties. Agents receive these instructions with each turn while it is on. Changes apply to the next turn.</p>
    {saved === undefined ? <p className="settings-message">Update Lucidity on the paired computer to edit these instructions.</p> : <fieldset disabled={disabled || saving}>
      <label className="settings-textarea-label" htmlFor="batch-instructions">Instructions</label>
      <textarea id="batch-instructions" className="settings-textarea" rows={7} maxLength={BATCH_INSTRUCTIONS_MAX} value={text} onChange={e => setText(e.target.value)} />
      <div className="settings-textarea-actions">
        <button className="quiet-button" disabled={current === DEFAULT_BATCH_INSTRUCTIONS && trimmed === DEFAULT_BATCH_INSTRUCTIONS} onClick={() => save(DEFAULT_BATCH_INSTRUCTIONS)}>Restore default</button>
        <button className="primary-button" disabled={!trimmed || trimmed === current} onClick={() => save(trimmed)}>{saving ? 'Saving…' : 'Save'}</button>
      </div>
    </fieldset>}
  </section>;
}

export function ComputerSettings({ page, active, onPendingChange }: { page: ComputerPage; active: boolean; onPendingChange: (dirty: boolean, busy: boolean) => void }) {
  const state = useComputerSettings(active && page !== 'accounts');
  const { loaded, connection, loading, busy, dirty, error, notice, restarting, checkingSave, connected, writable } = state;
  const [confirm, setConfirm] = useState<'restart' | 'access' | 'reload' | null>(null);
  const [pairingBusy, setPairingBusy] = useState(false);
  useEffect(() => { onPendingChange(dirty, busy || pairingBusy); }, [dirty, busy, pairingBusy, onPendingChange]);
  useEffect(() => { if (!connected || !loaded) setConfirm(null); }, [connected, loaded]);
  const config = loaded?.server.config, draft = loaded?.draft;
  const refresh = () => checkingSave ? void state.load() : dirty ? setConfirm('reload') : void state.load(true);
  const refreshLabel = checkingSave ? 'Check saved settings' : 'Reload computer settings';
  const label = connection?.presence?.computer?.name ?? connection?.presence?.machine ?? 'Paired computer';
  const needsControl = connected && !connection?.presence?.automaticControl && connection?.presence?.readOnly;
  const computerId = connection?.presence?.computer?.id;
  const relay = connection?.presence?.relay;
  const loadoutRelayReady = !relay || !!relay.configFields?.includes('modelLoadouts');
  if (page === 'accounts' && connection?.auth === 'signed-out')
    return <><h2 id={active ? 'settings-heading' : undefined} tabIndex={-1}>AI accounts</h2>
      <p className="settings-message" role="status">Sign in to Lucidity to see your AI accounts.</p></>;
  if (page === 'accounts') return <>
    {needsControl && <button className="primary-button" disabled={busy || checkingSave} onClick={() => void state.takeControl()}>Use on this device</button>}
    {(needsControl || !connection) && error && <p className="settings-error" role="alert">{error}</p>}
    <ProviderAccountsSettings key={`${connection?.account?.id}:${computerId}`} active={active} computerId={computerId} computerName={label}
      connected={connected} writable={writable} connectionPending={!connection && !error} connectionMessage={connection?.message}
      health={connection?.presence?.runtime?.providers} relay={connection?.presence?.relay} />
  </>;
  const isModels = page === 'models';
  const computerStatus = <div className={`settings-computer-status${isModels ? ' settings-computer-status-inline' : ''}`}>
    <div><strong>{label}</strong><span>{!connection ? 'Checking connection…' : !connected ? 'Computer unavailable' : connection.presence?.readOnly ? 'Viewing' : 'Connected'}</span></div>
    {needsControl && <button className="primary-button" disabled={busy || checkingSave} onClick={() => void state.takeControl()}>Use on this device</button>}
    <button className="settings-refresh" aria-label={refreshLabel} title={refreshLabel} disabled={!connected || busy || restarting || loading} onClick={refresh}><RefreshCw size={isModels ? 14 : 16} /></button>
  </div>;
  return <>
    {isModels ? <div className="settings-models-header">
      <p className="settings-section-description">{config?.modelLoadouts
        ? 'Set the model order for new conversations and background runs.'
        : 'Shared with your iPhone and saved on your paired computer.'}</p>
      {computerStatus}
    </div> : computerStatus}
    {page === 'computer' && <ComputerPairingSettings connection={connection} disabled={dirty || busy || restarting || checkingSave} onBusy={setPairingBusy} />}
    {connection && !connected && <p className="settings-message" role="status">{connection.message || 'Connect to your paired computer to read or change these settings.'}</p>}
    {connected && !connection?.presence?.automaticControl && connection?.presence?.readOnly && <p className="settings-message">These are the same settings shown on your iPhone. Use on this device to make changes.</p>}
    {loading && !loaded && <p role="status" className="settings-message">Reading computer settings…</p>}
    {error && <div className="settings-error" role="alert">{error} <button className="settings-link" disabled={!connected || busy || restarting || loading} onClick={refresh}>{checkingSave ? 'Check saved settings' : 'Reload settings'}</button></div>}
    {notice && <p className="settings-message" role="status">{notice}</p>}
    {config && draft && loaded && <>
      {page === 'models' && (config.modelLoadouts ? <>
        {!loadoutRelayReady && <p className="settings-message" role="status">The relay needs a Lucidity update before you can edit loadouts.</p>}
        <DefaultModelSettings key={loaded.server.computerId} computerId={loaded.server.computerId} loadouts={config.modelLoadouts}
          health={connection?.presence?.runtime?.providers} disabled={!writable || !loadoutRelayReady}
          onChange={modelLoadouts => void state.save({ modelLoadouts }, false)} />
      </> : <>
        <p className="settings-message" role="status">Update Lucidity on the paired computer to use model loadouts.</p>
        {(['chat', 'code'] as const).map(role => <LegacyDefaultModelSettings key={role} computerId={loaded.server.computerId}
          role={role} config={config} disabled={!writable} onChange={patch => void state.save(patch, false)} />)}
      </>)}
      {page === 'voice' && <section className="settings-section">
        <h3>Speech recognition</h3>
        {config.speech ? <fieldset disabled={!writable || !config.speech.available}>
          <SettingRow label="Speech model" htmlFor="speech-model" description={config.speech.available ? 'Transcribes recordings on this computer. Models download on first use; changes apply to your next recording.' : config.speech.reason ?? 'Speech recognition is unavailable on this computer.'}>
            <select id="speech-model" value={config.sttModel ?? ''} onChange={e => void state.save({ sttModel: e.target.value }, false)}>
              {!config.sttModel && <option value="" disabled>Choose a model</option>}
              {config.speech.models.map(model => <option key={model.id} value={model.id}>{model.label}</option>)}
              {config.sttModel && !config.speech.models.some(model => model.id === config.sttModel) && <option value={config.sttModel}>{config.sttModel} (unavailable)</option>}
            </select>
          </SettingRow>
        </fieldset> : <p className="settings-message">This computer does not report speech recognition settings. Update Lucidity on the paired computer to configure speech.</p>}
      </section>}
      {page === 'schedule' && <>
        <section className="settings-section"><h3>Briefings & reviews</h3>
          <p className="settings-section-description">Schedule changes apply when Lucid restarts.</p>
          <fieldset disabled={!writable}>
            <SettingRow label="Briefing time" htmlFor="briefing-time"><input id="briefing-time" type="time" required value={draft.briefingTime} onChange={e => state.edit({ briefingTime: e.target.value })} /></SettingRow>
            <SettingRow label="Weekly review" htmlFor="weekly-review"><Toggle id="weekly-review" checked={draft.weeklyReview} onChange={weeklyReview => state.edit({ weeklyReview })} /></SettingRow>
            {draft.weeklyReview && <>
              <SettingRow label="Review day" htmlFor="review-day"><select id="review-day" value={draft.weeklyReviewDay} onChange={e => state.edit({ weeklyReviewDay: Number(e.target.value) })}>{days.map((day, i) => <option key={day} value={i}>{day}</option>)}</select></SettingRow>
              <SettingRow label="Review time" htmlFor="review-time"><input id="review-time" type="time" required value={draft.weeklyReviewTime} onChange={e => state.edit({ weeklyReviewTime: e.target.value })} /></SettingRow>
            </>}
            <SettingRow label="Timezone" htmlFor="computer-timezone" description="Use an IANA timezone, such as Asia/Kolkata. An unset timezone follows the computer."><input id="computer-timezone" value={draft.timezone ?? ''} placeholder="Computer timezone" onChange={e => state.edit({ timezone: e.target.value })} /></SettingRow>
            <SettingRow label="Delivery" htmlFor="briefing-delivery" description="Where briefings and reviews are delivered."><select id="briefing-delivery" value={draft.delivery} onChange={e => state.edit({ delivery: e.target.value as typeof draft.delivery })}>{DELIVERY_CHANNELS.map(channel => <option key={channel} value={channel}>{channel === 'macos' ? 'macOS notification' : 'Computer log'}</option>)}</select></SettingRow>
          </fieldset>
        </section>
        <section className="settings-section"><h3>Memory</h3><fieldset disabled={!writable}>
          <SettingRow label="Reflect after briefing" htmlFor="reflect" description="Let Lucid update its memory after each briefing. Applies immediately."><Toggle id="reflect" checked={config.reflect} onChange={reflect => void state.save({ reflect }, false)} /></SettingRow>
        </fieldset></section>
      </>}
      {page === 'computer' && <>
        <section className="settings-section"><h3>Identity</h3><fieldset disabled={!writable}>
          <SettingRow label="Computer name" htmlFor="computer-name" description="The name shown on your devices. Changing it restarts Lucid."><input id="computer-name" value={draft.machineName} required onChange={e => state.edit({ machineName: e.target.value })} /></SettingRow>
        </fieldset></section>
        <section className="settings-section"><h3>Coding access</h3><fieldset disabled={!writable}>
          <SettingRow label="Allow coding in a live checkout" htmlFor="allow-in-place" description="Let Main edit existing files. Additional workers use separate worktrees. Applies immediately."><Toggle id="allow-in-place" checked={config.allowInPlace} onChange={allowInPlace => void state.save({ allowInPlace }, false)} /></SettingRow>
        </fieldset></section>
        <BatchInstructions saved={config.batchInstructions} disabled={!writable} onSave={batchInstructions => state.save({ batchInstructions }, false)} />
        <section className="settings-section"><h3>Capabilities</h3><p className="settings-section-description">What Lucid can use while you chat. Changes require a restart.</p><fieldset disabled={!writable}>
          <SettingRow label="Tasks & notes" htmlFor="capability-tasks" description="Read and edit your Lucidity tasks, projects and notes."><Toggle id="capability-tasks" checked={draft.tasks} onChange={tasks => state.edit({ tasks })} /></SettingRow>
          <SettingRow label="Memory" htmlFor="capability-memory" description="Update Lucid’s long-term memory."><Toggle id="capability-memory" checked={draft.memory} onChange={memory => state.edit({ memory })} /></SettingRow>
          <SettingRow label="Puny God" htmlFor="agent-access" description={`Allow shell commands and file edits while chatting, in ${config.shellCwd}. This is unsandboxed machine access. Auto mode still blocks the most destructive commands.`}><Toggle id="agent-access" checked={draft.agentMode !== 'off'} onChange={enabled => enabled ? setConfirm('access') : state.edit({ agentMode: 'off' })} /></SettingRow>
        </fieldset></section>
        <section className="settings-section"><h3>On this computer</h3><p className="settings-section-description">Read from the computer’s configuration.</p>
          {Object.entries({ 'API URL': config.apiUrl, 'Chat port': String(config.chatPort), 'Headless token': config.hasOauthToken ? 'Set' : 'None', 'Memory vault': config.vaultPath, 'Notes vault': config.notesPath ?? 'Not configured', Repositories: config.repos.map(repo => repo.id).join(', ') || 'None' }).map(([label, value]) => <SettingRow key={label} label={label}><span className="setting-value">{value}</span></SettingRow>)}
        </section>
      </>}
      {dirty && <footer className="settings-save-bar"><div><strong>{checkingSave ? 'Checking computer settings' : 'Unsaved computer settings'}</strong><span>{checkingSave ? 'Your edits are kept while we check the save.' : 'Restart Lucid to apply these changes.'}</span></div><button className="quiet-button" disabled={!connected || busy || restarting || checkingSave} onClick={() => setConfirm('reload')}>Discard</button><button className="primary-button" disabled={!writable} onClick={() => { if (state.preparedPatch()) setConfirm('restart'); }}>{busy ? 'Saving…' : 'Save & restart Lucid'}</button></footer>}
    </>}
    {confirm && connected && loaded && <Modal title={confirm === 'restart' ? 'Save & restart Lucid?' : confirm === 'access' ? 'Enable Puny God?' : 'Discard unsaved changes?'} className="settings-confirm" onClose={() => setConfirm(null)}>
      <div className="settings-confirm-body"><p>{confirm === 'restart' ? 'This restarts Lucid on your paired computer and cancels any coding turn in progress.' : confirm === 'access' ? `Lucid will be able to run shell commands and read, write and edit files in ${config?.shellCwd}. This is real, unsandboxed access to your computer. Enable it only if you accept that access.` : 'Your unsaved computer settings will be discarded and replaced with the current values from the computer.'}</p></div>
      <footer><button onClick={() => setConfirm(null)}>Cancel</button><button className={confirm === 'access' ? 'danger-button' : 'primary-button'} onClick={() => {
        if (confirm === 'access') state.edit({ agentMode: 'auto' });
        else if (confirm === 'reload') void state.load(true);
        else { const patch = state.preparedPatch(); if (patch) void state.save(patch, true); }
        setConfirm(null);
      }}>{confirm === 'restart' ? 'Save & restart' : confirm === 'access' ? 'Enable' : 'Discard changes'}</button></footer>
    </Modal>}
  </>;
}
