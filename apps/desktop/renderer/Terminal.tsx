import { useEffect, useRef, useState } from 'react';
import { Terminal as XTerm } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { RotateCcw, Square, X } from 'lucide-react';
import { api, errorText } from './api';
import '@xterm/xterm/css/xterm.css';
export function Terminal({
  workspaceId,
  kind,
  runVersion,
  onKind,
  onClose,
  onError,
}: {
  workspaceId: string;
  kind: 'shell' | 'run';
  runVersion: number;
  onKind: (kind: 'shell' | 'run') => void;
  onClose: () => void;
  onError: (message: string) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const term = useRef<XTerm | null>(null);
  const [running, setRunning] = useState(false);
  const [exitCode, setExitCode] = useState<number>();
  useEffect(() => {
    const terminal = new XTerm({
      cursorBlink: true,
      fontSize: 12,
      lineHeight: 1.35,
      fontFamily: '"SF Mono", Menlo, Consolas, monospace',
      theme: {
        background: '#171A1D',
        foreground: '#C8CFD2',
        cursor: '#DFC18A',
        selectionBackground: '#465155',
      },
      scrollback: 5000,
    });
    const addon = new FitAddon();
    terminal.loadAddon(addon);
    terminal.open(container.current!);
    addon.fit();
    term.current = terminal;
    let disposed = false;
    let ready = false;
    const unsubscribe = api.subscribe((event) => {
      if (
        event.type === 'terminal' &&
        event.workspaceId === workspaceId &&
        event.kind === kind &&
        ready
      )
        terminal.write(event.data);
      if (
        event.type === 'terminalExit' &&
        event.workspaceId === workspaceId &&
        event.kind === kind
      ) {
        setRunning(false);
        setExitCode(event.exitCode);
      }
    });
    void api
      .request('terminalOpen', {
        workspaceId,
        kind,
        cols: Math.max(2, terminal.cols),
        rows: Math.max(1, terminal.rows),
      })
      .then((result) => {
        if (disposed) return;
        terminal.write(result.output);
        setRunning(result.running);
        setExitCode(result.exitCode);
        ready = true;
      })
      .catch((error) => onError(errorText(error)));
    const input = terminal.onData((data) => {
      void api
        .request('terminalWrite', { workspaceId, kind, data })
        .catch((error) => onError(errorText(error)));
    });
    const observer = new ResizeObserver(() => {
      addon.fit();
      void api
        .request('terminalResize', {
          workspaceId,
          kind,
          cols: Math.min(500, Math.max(2, terminal.cols)),
          rows: Math.min(300, Math.max(1, terminal.rows)),
        })
        .catch(() => {});
    });
    observer.observe(container.current!);
    return () => {
      disposed = true;
      unsubscribe();
      input.dispose();
      observer.disconnect();
      terminal.dispose();
    };
  }, [workspaceId, kind, runVersion]);
  return (
    <section className="terminal-panel">
      <header className="panel-header">
        <button
          className={`section-label ${kind === 'shell' ? 'selected' : ''}`}
          onClick={() => onKind('shell')}
        >
          Terminal
        </button>
        <button
          className={`section-label ${kind === 'run' ? 'selected' : ''}`}
          onClick={() => onKind('run')}
        >
          Run
        </button>
        <span className="muted">
          {running
            ? kind === 'run'
              ? 'Running'
              : 'Local shell'
            : exitCode === undefined
              ? 'Not running'
              : `Exited ${exitCode}`}
        </span>
        <div className="spacer" />
        {kind === 'run' && running && (
          <button
            className="icon-button"
            title="Stop Run"
            onClick={() =>
              void api
                .request('stopRun', { workspaceId })
                .catch((error) => onError(errorText(error)))
            }
          >
            <Square size={12} />
          </button>
        )}
        {kind === 'shell' && !running && (
          <button
            className="icon-button"
            title="Start a new shell"
            onClick={() => {
              const t = term.current!;
              t.clear();
              void api
                .request('terminalRestart', {
                  workspaceId,
                  cols: t.cols,
                  rows: t.rows,
                })
                .then(() => setRunning(true))
                .catch((error) => onError(errorText(error)));
            }}
          >
            <RotateCcw size={13} />
          </button>
        )}
        <button className="icon-button" title="Hide terminal" onClick={onClose}>
          <X size={14} />
        </button>
      </header>
      <div className="terminal-host" ref={container} />
    </section>
  );
}
