import { useEffect, useState } from 'react';
import type { RunReview as Review } from '@lucidity/shared';
import type { Snapshot, Workspace } from '../src/protocol';
import { api, errorText } from './api';
import { Modal } from './ui';

export function RunReview({ workspace, onClose, onContinue }: {
  workspace: Workspace; onClose(): void; onContinue(snapshot: Snapshot): void;
}) {
  const [review, setReview] = useState<Review>();
  const [instruction, setInstruction] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    void api.request('inspectRun', { workspaceId: workspace.id }).then(
      (value) => { if (active) setReview(value); },
      (cause) => { if (active) setError(errorText(cause)); });
    return () => { active = false; };
  }, [workspace.id]);
  return <Modal title="Review interrupted work" onClose={onClose} className="run-review">
    <p>The computer stopped before it could confirm the outcome. Review what happened and give a new instruction to continue.</p>
    {!review && !error && <p role="status">Inspecting saved output and file changes…</p>}
    {review && <>
      <p>{review.prompt}</p>
      {review.unresolved.map((item) => <p key={item} className="form-error">{item}</p>)}
      {review.inspectionError && <p role="alert">{review.inspectionError}</p>}
      {([['Saved progress', review.progress], ['Last answer', review.answer], ['Evidence', review.evidence], ['Changed files', review.changes], ['Diff', review.diff]] as const).map(([label, text]) =>
        text && <details key={label}><summary>{label}</summary><pre className="run-review-output">{text}</pre></details>)}
      {review.continuedAt ? <p>This turn already has a continuation. Refresh the conversation to follow it.</p> : <form onSubmit={(event) => {
        event.preventDefault(); setBusy(true); setError('');
        void api.request('continueRun', { workspaceId: workspace.id, requestId: review.requestId, reviewId: review.reviewId, instruction: instruction.trim() })
          .then(onContinue, (cause) => setError(errorText(cause))).finally(() => setBusy(false));
      }}>
        <label>How should the agent continue?<textarea required maxLength={8000} value={instruction} onChange={(event) => setInstruction(event.target.value)} /></label>
        <footer><button type="button" className="quiet-button" onClick={onClose}>Close</button><button className="primary-button" disabled={busy || !instruction.trim() || !workspace.writable}>{busy ? 'Continuing…' : 'Continue from review'}</button></footer>
      </form>}
    </>}
    {error && <p className="form-error" role="alert">{error}</p>}
  </Modal>;
}
