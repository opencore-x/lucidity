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
  return <div className="notification-health">
    <p>Review notification frequency, dismissal and recovery in this desktop session. Up to 128 incidents are kept for 24 hours in memory. Closing the app or signing out clears them.</p>
    <p>The report contains issue types, counts and timings. Conversation text, file paths and account or device identifiers are excluded. Nothing is uploaded automatically.</p>
    <div className="notification-health-actions">
      <button onClick={() => refresh()}>Refresh report</button>
      <button onClick={() => void navigator.clipboard.writeText(text).then(() => setStatus('Report copied.'), () => setStatus('Couldn’t copy. Select the report below to copy it.'))}>Copy report</button>
      <button onClick={() => { diagnostics.clear(); refresh('Report cleared.'); }}>Clear report</button>
    </div>
    <p role="status">{status || `${report.incidents.length} incidents · ${report.incidents.filter(item => item.recoveredAt !== undefined).length} recovered · ${report.incidents.filter(item => item.dismissedAt !== undefined).length} dismissed`}</p>
    <label>Notification report<textarea readOnly value={text} spellCheck={false} /></label>
  </div>;
}
