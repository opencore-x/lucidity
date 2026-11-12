import { useLayoutEffect, useRef, useState } from 'react';
import { Square, TerminalSquare } from 'lucide-react';
import type { ShellCommand } from '@lucidity/shared';

export function ShellCommandCard({ command, writable, onStop }: {
  command: ShellCommand; writable: boolean; onStop(): Promise<void>;
}) {
  const output = useRef<HTMLPreElement>(null);
  const follow = useRef(true);
  const [stopping, setStopping] = useState(false);
  const running = command.state === 'running' || command.state === 'stopping';
  useLayoutEffect(() => {
    if (follow.current && output.current) output.current.scrollTop = output.current.scrollHeight;
  }, [command.output]);
  const status = command.state === 'running' ? 'Running' : command.state === 'stopping' ? 'Stopping…'
    : command.state === 'cancelled' ? 'Stopped' : command.state === 'interrupted' ? 'Interrupted by computer restart'
    : command.exitCode !== undefined && command.exitCode !== null ? `Exit ${command.exitCode}` : 'Failed to start';
  return <section className="shell-command" aria-label="Shell command">
    <header><TerminalSquare size={14} aria-hidden="true" /><code>{command.command}</code>
      {running && <button className="text-button" disabled={!writable || stopping || command.state === 'stopping'}
        aria-label="Stop shell command" onClick={() => {
          setStopping(true); void onStop().finally(() => setStopping(false));
        }}><Square size={12} />Stop</button>}
    </header>
    <pre ref={output} tabIndex={0} aria-label="Command output" onScroll={event => {
      const element = event.currentTarget;
      follow.current = element.scrollHeight - element.scrollTop - element.clientHeight < 24;
    }}>{command.output || (running ? 'Waiting for output…' : 'No output.')}</pre>
    <footer><span>{status}</span>{command.truncated && <span>Showing the latest output</span>}</footer>
  </section>;
}
