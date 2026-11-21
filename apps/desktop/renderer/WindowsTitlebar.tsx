import { useEffect, useRef, useState } from 'react';
import { applicationMenus } from '../src/windowsChrome';
import { api, errorText } from './api';
import { BrandMark } from './BrandMark';
import './windowsTitlebar.css';

export function WindowsTitlebar() {
  const header = useRef<HTMLElement>(null), previousFocus = useRef<HTMLElement | null>(null);
  const opening = useRef(false);
  const [error, setError] = useState('');
  const restoreFocus = () => {
    const dialog = header.current?.closest('dialog');
    const previous = previousFocus.current;
    if (previous?.isConnected && !header.current?.contains(previous) && (!dialog || dialog.contains(previous))) previous.focus();
    if (header.current?.contains(document.activeElement)) dialog?.querySelector<HTMLButtonElement>('.settings-back')?.focus();
  };
  const active = () => {
    const dialogs = document.querySelectorAll('dialog[open]');
    return !dialogs.length || dialogs[dialogs.length - 1].contains(header.current);
  };
  const open = async (index: number) => {
    if (opening.current || !active()) return;
    const button = header.current?.querySelectorAll('button')[index];
    if (!button) return;
    const bounds = button.getBoundingClientRect();
    // Keep native Edit actions aimed at the editor/input, not the menu trigger.
    if (header.current?.contains(document.activeElement)) restoreFocus();
    opening.current = true; setError('');
    try { await api.request('applicationMenu', { id: applicationMenus[index].id, x: bounds.left, y: bounds.bottom }); }
    catch (cause) { setError(errorText(cause)); }
    finally { opening.current = false; }
  };
  useEffect(() => {
    if (api.platform !== 'win32') return;
    const focusMenu = () => {
      if (!header.current?.contains(document.activeElement)) previousFocus.current = document.activeElement as HTMLElement;
      header.current?.querySelector('button')?.focus();
    };
    const keydown = (event: KeyboardEvent) => {
      if (!active() || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const index = applicationMenus.findIndex(menu => menu.key === event.key.toLowerCase());
      if (event.altKey && index >= 0) { event.preventDefault(); focusMenu(); void open(index); }
      else if (event.key === 'F10') { event.preventDefault(); focusMenu(); }
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, []);
  if (api.platform !== 'win32') return null;
  return <header className="windows-titlebar" ref={header}>
    <div className="windows-titlebar-content"><BrandMark size={16} />
      <nav aria-label="Application menus" onFocus={event => {
        if (event.relatedTarget instanceof HTMLElement && !header.current?.contains(event.relatedTarget)) previousFocus.current = event.relatedTarget;
      }} onKeyDown={event => {
        const buttons = Array.from(event.currentTarget.querySelectorAll('button'));
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
        if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
          event.preventDefault(); buttons[(index + (event.key === 'ArrowRight' ? 1 : buttons.length - 1)) % buttons.length]?.focus();
        } else if (event.key === 'ArrowDown') { event.preventDefault(); void open(index); }
        else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); restoreFocus(); }
      }}>{applicationMenus.map((menu, index) => <button key={menu.id} type="button" aria-haspopup="menu"
        onMouseDown={event => event.preventDefault()} onClick={() => void open(index)}>{menu.label}</button>)}</nav>
      <span className="windows-titlebar-name">Lucidity</span>
      {error && <span className="windows-menu-error" role="alert">{error}</span>}
    </div>
  </header>;
}
