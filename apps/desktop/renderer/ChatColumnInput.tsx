import { useState } from 'react';
import { CHAT_COLUMN_MAX, CHAT_COLUMN_MIN, parseChatColumn } from '../src/chatColumn';

/** A small corner field for the Code chat's maximum column width in pixels. Empty means automatic. */
export function ChatColumnInput({ value, onChange }: { value?: number; onChange: (width?: number) => void }) {
  const [draft, setDraft] = useState<string>();
  const shown = draft ?? (value === undefined ? '' : String(value));
  const commit = () => {
    const text = (draft ?? '').trim();
    if (draft !== undefined) {
      if (!text) onChange(undefined);
      else { const width = parseChatColumn(text); if (width !== undefined) onChange(width); }
    }
    setDraft(undefined);
  };
  return <input className="chat-column-input" type="number" inputMode="numeric" min={CHAT_COLUMN_MIN} max={CHAT_COLUMN_MAX} step={20}
    placeholder="auto" aria-label="Chat width in pixels" title={`Chat width in pixels (${CHAT_COLUMN_MIN} to ${CHAT_COLUMN_MAX}). Empty follows the window.`}
    value={shown} onChange={event => setDraft(event.currentTarget.value)} onBlur={commit}
    onKeyDown={event => {
      if (event.key === 'Enter') { event.preventDefault(); commit(); }
      else if (event.key === 'Escape') { event.stopPropagation(); setDraft(undefined); }
    }} />;
}
