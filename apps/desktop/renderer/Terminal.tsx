import { useEffect, useRef, useState } from 'react';
import { Terminal as XTerm } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { RotateCcw, Square, X } from 'lucide-react';
import { api, errorText } from './api';
import '@xterm/xterm/css/xterm.css';
import type { TerminalOutput } from '@lucidity/shared';
export function Terminal({
  workspaceId,
  kind,
  runVersion,
  onKind,
  onClose,
  onError,
  writable,
}: {
  workspaceId: string;
  kind: 'shell' | 'run';
  runVersion: number;
  onKind: (kind: 'shell' | 'run') => void;
  onClose: () => void;
  onError: (message: string) => void;
  writable: boolean;
}) {
  const container = useRef<HTMLDivElement>(null);
  const term = useRef<XTerm | null>(null);
  const [running, setRunning] = useState(false);
  const [exitCode, setExitCode] = useState<number>();
  const [shellVersion, setShellVersion] = useState(0);
  const [connectionError, setConnectionError] = useState('');
  const writableRef = useRef(writable); writableRef.current = writable;
  useEffect(() => {
    const terminal = new XTerm({
      cursorBlink: true,
      fontSize: 13,
      lineHeight: 1.35,
      fontFamily: '"Geist Mono", "SF Mono", Menlo, Consolas, monospace',
      theme: {
        background: '#151515',
        foreground: '#C8CFD2',
        cursor: '#BDA7FF',
        selectionBackground: '#7C3AED40',
      },
      scrollback: 5000,
    });
    const addon = new FitAddon();
    terminal.loadAddon(addon);
    terminal.open(container.current!);
    addon.fit();
    term.current = terminal;
    let disposed = false;
    let generation: string | undefined, cursor: number | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const paint = (result: TerminalOutput) => {
      if (disposed) return;
      if (result.reset) terminal.reset();
      if (result.truncated) terminal.write('[Earlier terminal output was omitted]\r\n');
      terminal.write(result.output);
      generation = result.generation; cursor = result.cursor;
      setRunning(result.running); setExitCode(result.exitCode); setConnectionError('');
    };
    const poll = async () => {
      if (disposed) return;
      try { paint(await api.request('terminalRead', { workspaceId, kind, generation, cursor })); }
      catch (error) { if (!disposed) setConnectionError(errorText(error)); }
      finally { if (!disposed) timer = setTimeout(() => void poll(), 350); }
    };
    // Only this explicit panel open may start a shell. Recovery always reads.
    void api.request('terminalOpen', { workspaceId, kind, cols: Math.max(2, terminal.cols), rows: Math.max(1, terminal.rows) })
      .then(paint, (error) => { if (!disposed) setConnectionError(errorText(error)); })
      .finally(() => { if (!disposed) timer = setTimeout(() => void poll(), 350); });
    const input = terminal.onData((data) => {
      if (!generation || !writableRef.current) return;
      void api
        .request('terminalWrite', { workspaceId, kind, data, generation })
        .catch((error) => onError(errorText(error)));
    });
    const observer = new ResizeObserver(() => {
      addon.fit();
      if (!generation || !writableRef.current) return;
      void api
        .request('terminalResize', {
          workspaceId,
          kind,
          generation,
          cols: Math.min(500, Math.max(2, terminal.cols)),
          rows: Math.min(300, Math.max(1, terminal.rows)),
        })
        .catch(() => {});
    });
    observer.observe(container.current!);
    return () => {
      disposed = true;
      clearTimeout(timer);
      input.dispose();
      observer.disconnect();
      terminal.dispose();
    };
  }, [workspaceId, kind, runVersion, shellVersion]);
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
              : 'Paired computer shell'
            : exitCode === undefined
              ? 'Not running'
              : `Exited ${exitCode}`}
        </span>
        <div className="spacer" />
        {kind === 'run' && running && (
          <button
            className="icon-button"
            title="Stop Run"
            disabled={!writable}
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
            disabled={!writable}
            onClick={() => {
              const t = term.current!;
              t.clear();
              void api
                .request('terminalRestart', {
                  workspaceId,
                  cols: t.cols,
                  rows: t.rows,
                })
                .then(() => setShellVersion((version) => version + 1))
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
      {connectionError && <div className="terminal-connection" role="status">{connectionError}</div>}
      <div className="terminal-host" ref={container} />
    </section>
  );
}
