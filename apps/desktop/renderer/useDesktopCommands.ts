import { useEffect, useRef } from 'react';
import { commandForKey, type DesktopCommand } from '../src/commands';
import { api } from './api';

const handlers = new Set<(command: DesktopCommand) => boolean>();
let stopListening: (() => void) | undefined;

function dispatch(command: DesktopCommand) {
  const dialog = Array.from(document.querySelectorAll<HTMLDialogElement>('dialog[open]')).at(-1);
  if (dialog) {
    if (command === 'closeTab') {
      if (dialog.dispatchEvent(new Event('cancel', { cancelable: true }))) dialog.close();
      return;
    }
    // A modal owns input. Never save or navigate the workspace behind it.
    if (command !== 'quickOpen' || !dialog.classList.contains('quick-open')) return;
  }
  for (const handle of handlers) if (handle(command)) break;
}

/** One dispatcher prevents native menus and hidden modes from handling a command twice. */
export function useDesktopCommands(handle: (command: DesktopCommand) => boolean) {
  const latest = useRef(handle); latest.current = handle;
  useEffect(() => {
    const handler = (command: DesktopCommand) => latest.current(command);
    handlers.add(handler);
    if (!stopListening) {
      const unsubscribe = api?.subscribe(event => {
        if (event.type === 'command') dispatch(event.command);
      });
      const keydown = (event: KeyboardEvent) => {
        if (event.defaultPrevented) return;
        const command = commandForKey(event, api?.platform ?? (navigator.platform.includes('Mac') ? 'darwin' : 'linux'));
        if (!command) return;
        if (command === 'find' && event.target instanceof Element && event.target.closest('.monaco-editor, .xterm')) return;
        event.preventDefault();
        event.stopPropagation();
        dispatch(command);
      };
      window.addEventListener('keydown', keydown, true);
      stopListening = () => { unsubscribe?.(); window.removeEventListener('keydown', keydown, true); };
    }
    return () => {
      handlers.delete(handler);
      if (!handlers.size) { stopListening?.(); stopListening = undefined; }
    };
  }, []);
}
