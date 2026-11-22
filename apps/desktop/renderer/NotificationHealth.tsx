import { useState, useSyncExternalStore } from 'react';
import type { NoticeDiagnostics } from '../src/noticeDiagnostics';

export function NotificationHealth({ diagnostics }: { diagnostics: NoticeDiagnostics }) {
  const revision = useSyncExternalStore(diagnostics.subscribeReset, diagnostics.resetVersion);
  const read = (status = '') => ({ diagnostics, revision: diagnostics.resetVersion(), report: diagnostics.report(), status });
  const [snapshot, setSnapshot] = useState(read);
  // Discard a cleared scope before committing its old report to the screen.
  if (snapshot.diagnostics !== diagnostics || snapshot.revision !== revision) setSnapshot(read());
  const { report, status } = snapshot;
  const refresh = (status = '') => setSnapshot(read(status));
  const setStatus = (status: string) => setSnapshot(current => current === snapshot && diagnostics.resetVersion() === revision
    ? { ...current, status } : current);
  const text = JSON.stringify(report, null, 2);
  const recovered = report.incidents.filter(item => item.recoveredAt !== undefined).length;
  const dismissed = report.incidents.filter(item => item.dismissedAt !== undefined).length;
  return <div className="notification-health">
    <h3>This session</h3>
    <dl className="notification-health-summary">
      <div><dt>Incidents</dt><dd>{report.incidents.length}</dd></div>
      <div><dt>Recovered</dt><dd>{recovered}</dd></div>
      <div><dt>Dismissed</dt><dd>{dismissed}</dd></div>
    </dl>
    <div className="notification-health-actions">
      <button onClick={() => refresh()}>Refresh report</button>
      <button onClick={() => void navigator.clipboard.writeText(text).then(() => setStatus('Report copied.'), () => setStatus('Couldn’t copy. Open Technical report to copy it manually.'))}>Copy report</button>
      <button onClick={() => { diagnostics.clear(); refresh('Report cleared.'); }}>Clear report</button>
    </div>
    <p className={status ? 'notification-health-status' : 'sr-only'} role="status">{status || `${report.incidents.length} incidents · ${recovered} recovered · ${dismissed} dismissed`}</p>
    <p className="notification-health-note">Stored on this desktop only. Nothing is uploaded automatically.</p>
    <details className="notification-health-details">
      <summary>Technical report</summary>
      <p>Includes issue types, counts and timings, without conversation text, file paths or account and device identifiers. Keeps up to 128 incidents for 24 hours; closing the app or signing out clears them.</p>
      <label>Report data<textarea readOnly value={text} spellCheck={false} /></label>
    </details>
  </div>;
}
