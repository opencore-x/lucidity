import { useEffect, useRef, useState } from 'react';
import { Terminal as XTerm } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';

/** Read-only view of an interactive sign-in. Input goes through the form, so a keystroke never races a poll. */
export function LoginTerminal({ output, disabled, onSubmit }: { output: string; disabled: boolean; onSubmit: (text: string) => Promise<unknown> }) {
  const container = useRef<HTMLDivElement>(null);
  const term = useRef<XTerm | null>(null);
  const written = useRef('');
  const [code, setCode] = useState('');
  useEffect(() => {
    const terminal = new XTerm({
      disableStdin: true, cursorBlink: false, cursorInactiveStyle: 'none', convertEol: false,
      fontSize: 12, lineHeight: 1.3, rows: 9, cols: 90, scrollback: 500,
      fontFamily: '"Geist Mono", "SF Mono", Menlo, Consolas, monospace',
      theme: { background: '#151515', foreground: '#C8CFD2', selectionBackground: '#7C3AED40' },
    });
    terminal.open(container.current!);
    term.current = terminal;
    return () => { terminal.dispose(); term.current = null; written.current = ''; };
  }, []);
  useEffect(() => {
    const terminal = term.current;
    if (!terminal || output === written.current) return;
    if (output.startsWith(written.current)) terminal.write(output.slice(written.current.length));
    else { terminal.reset(); terminal.write(output); }
    written.current = output;
  }, [output]);
  return <div className="login-terminal">
    <div ref={container} className="login-terminal-screen" aria-label="Sign-in output" role="log" />
    <form className="login-terminal-input" onSubmit={async event => {
      event.preventDefault();
      if (!code.trim()) return;
      if (await onSubmit(`${code.trim()}\r`)) setCode('');
    }}>
      <input value={code} onChange={event => setCode(event.target.value)} placeholder="Paste the code from your browser, if asked" aria-label="Sign-in code"
        autoComplete="off" spellCheck={false} disabled={disabled} />
      <button className="quiet-button" type="submit" disabled={disabled || !code.trim()}>Send</button>
    </form>
  </div>;
}
