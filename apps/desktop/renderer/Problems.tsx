import { useEffect, useState } from 'react';
import { CircleAlert, TriangleAlert, X } from 'lucide-react';
import { monaco } from './monaco';
import { IconButton } from './ui';
export function useProblems(workspaceId?: string) {
  const [markers, setMarkers] = useState<monaco.editor.IMarker[]>([]);
  useEffect(() => {
    const update = () =>
      setMarkers(
        monaco.editor
          .getModelMarkers({})
          .filter(
            (marker) =>
              workspaceId &&
              marker.resource.path.startsWith(`/${workspaceId}/`) &&
              marker.severity >= monaco.MarkerSeverity.Warning,
          ),
      );
    update();
    const subscription = monaco.editor.onDidChangeMarkers(update);
    return () => subscription.dispose();
  }, [workspaceId]);
  return markers;
}
export function Problems({
  workspaceId,
  markers,
  onOpen,
  onClose,
}: {
  workspaceId: string;
  markers: monaco.editor.IMarker[];
  onOpen: (path: string, line: number, column: number) => void;
  onClose: () => void;
}) {
  return (
    <section className="problems-panel">
      <header className="panel-header">
        <span className="section-label">Problems</span>
        <span className="muted">Open-file diagnostics</span>
        <div className="spacer" />
        <IconButton label="Hide Problems" onClick={onClose}>
          <X size={13} />
        </IconButton>
      </header>
      <div className="problems-list">
        {markers.length ? (
          markers.map((marker, index) => {
            const file = marker.resource.path.slice(workspaceId.length + 2);
            return (
              <button
                key={`${file}:${marker.startLineNumber}:${index}`}
                onClick={() =>
                  onOpen(file, marker.startLineNumber, marker.startColumn)
                }
              >
                {marker.severity === monaco.MarkerSeverity.Error ? (
                  <CircleAlert size={13} />
                ) : (
                  <TriangleAlert size={13} />
                )}
                <span>{marker.message}</span>
                <small>
                  {file}:{marker.startLineNumber}
                </small>
              </button>
            );
          })
        ) : (
          <p>No problems reported in open files.</p>
        )}
      </div>
    </section>
  );
}
