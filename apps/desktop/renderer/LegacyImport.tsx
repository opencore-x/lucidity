import { useEffect, useState } from 'react';
import type { DesktopImportCandidate } from '@lucidity/shared';
import type { Requests } from '../src/protocol';
import { api, errorText } from './api';
import { Modal } from './ui';

export function LegacyImport({ onClose, hasDrafts, onImported }: {
  onClose(): void; hasDrafts(sourceId: string): boolean;
  onImported(result: Requests['legacyImport']['output'], copyDrafts: boolean): Promise<void>;
}) {
  const [candidates, setCandidates] = useState<DesktopImportCandidate[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [selected, setSelected] = useState<DesktopImportCandidate>();
  const [policy, setPolicy] = useState<'resume' | 'transcript' | ''>('');
  const [stopped, setStopped] = useState(false), [copyDrafts, setCopyDrafts] = useState(false);
  const [loading, setLoading] = useState(true), [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    void api.request('legacyList', undefined).then((result) => {
      if (active) { setCandidates(result.candidates); setErrors(result.errors); }
    }, (error) => { if (active) setErrors([errorText(error)]); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);
  return <Modal title="Import old desktop work" onClose={onClose} className="legacy-import">
    <p>Bring saved conversations from the older desktop app into Lucidity. Original profiles, folders and branches stay in place.</p>
    {loading ? <p role="status">Reading existing profiles…</p> : !candidates.length && !errors.length && <div className="legacy-empty" role="status"><strong>No saved work found</strong><p>There’s nothing to import from your paired computer.</p></div>}
    {!!candidates.length && <div className="legacy-candidates">
      {candidates.map((candidate) => <button key={`${candidate.profile}:${candidate.sourceId}`} className={`legacy-candidate ${candidate === selected ? 'selected' : ''}`} disabled={busy || candidate.state === 'unavailable'} onClick={() => {
        setSelected(candidate); setPolicy(candidate.session === 'recorded' ? 'resume' : ''); setStopped(false); setCopyDrafts(false);
      }}>
        <strong>{candidate.title}</strong><span>{candidate.profile} · {candidate.messageCount} messages{candidate.state === 'imported' ? ' · Already imported' : ''}</span>
        <code>{candidate.path}</code>{candidate.reason && <span>{candidate.reason}</span>}
      </button>)}
    </div>}
    {selected && <form onSubmit={(event) => {
      event.preventDefault(); if (!policy) return; setBusy(true); setErrors([]);
      void api.request('legacyImport', { profile: selected.profile, sourceId: selected.sourceId, version: selected.version, sessionPolicy: policy, confirmStopped: stopped })
        .then((result) => onImported(result, copyDrafts)).catch((error) => setErrors([errorText(error)])).finally(() => setBusy(false));
    }}>
      {selected.session === 'recorded' && <label className="import-choice"><input type="radio" name="session" checked={policy === 'resume'} onChange={() => setPolicy('resume')} /><span>Resume the recorded {selected.provider === 'claude' ? 'Claude' : 'Codex'} session. Provider retention is unverified; a failed resume will be reported.</span></label>}
      {selected.session !== 'recorded' && <p>No compatible provider session was recorded. The saved transcript and files can still be imported.</p>}
      <label className="import-choice"><input type="radio" name="session" checked={policy === 'transcript'} onChange={() => setPolicy('transcript')} /><span>Start a new {selected.provider === 'claude' ? 'Claude' : 'Codex'} session with the saved transcript as context when I next send a message.</span></label>
      {selected.state === 'busy' && <label className="import-choice"><input type="checkbox" checked={stopped} onChange={(event) => setStopped(event.target.checked)} /><span>I have stopped the old desktop host. I will inspect its unfinished work before continuing.</span></label>}
      {!!selected.queuedCount && <p>{selected.queuedCount} old queued messages will be kept as transcript notes. They will not execute.</p>}
      {hasDrafts(selected.sourceId) && <label className="import-choice"><input type="checkbox" checked={copyDrafts} onChange={(event) => setCopyDrafts(event.target.checked)} /><span>Copy unsaved drafts from this desktop. Keep the original drafts and any newer destination edits.</span></label>}
      <footer><button type="button" className="quiet-button" onClick={onClose}>Cancel</button><button className="primary-button" disabled={busy || !policy || selected.state === 'busy' && !stopped}>{busy ? 'Importing…' : 'Import saved work'}</button></footer>
    </form>}
    {errors.map((error, index) => <p className="form-error" role="alert" key={index}>{error}</p>)}
    {!selected && <footer><button className="quiet-button" onClick={onClose}>Close</button></footer>}
  </Modal>;
}
