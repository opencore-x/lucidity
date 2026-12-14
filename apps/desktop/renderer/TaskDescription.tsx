import { useLayoutEffect, useRef, useState } from 'react';
import { Pencil } from 'lucide-react';
import Markdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { api, errorText } from './api';

const plugins = [remarkGfm];

export function TaskDescription({ value, disabled, onChange, onError }: {
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
  onError: (message: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const editor = useRef<HTMLTextAreaElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (editing) editor.current?.focus({ preventScroll: true });
  }, [editing]);
  const components: Components = {
    img: ({ alt }) => alt ? <span>{alt}</span> : null,
    a: ({ href, children }) => href && /^https?:\/\//i.test(href)
      ? <a href={href} onClick={event => {
        event.preventDefault();
        void api.request('openExternal', { url: href }).catch(cause => onError(errorText(cause)));
      }}>{children}</a>
      : <>{children}</>,
    table: ({ children }) => <div className="task-description-table" role="region" aria-label="Table" tabIndex={0}><table>{children}</table></div>,
  };
  return <section className="task-description">
    <div className="task-section-heading">
      <h2>Description</h2>
      {!disabled && <button ref={toggle} type="button" onClick={() => setEditing(open => !open)}>
        {!editing && <Pencil size={13} />}{editing ? 'Done editing' : 'Edit description'}
      </button>}
    </div>
    {editing ? <textarea ref={editor} aria-label="Task description" value={value} rows={3} placeholder="Add a description…"
      onChange={event => onChange(event.target.value)} onKeyDown={event => {
        if (event.key !== 'Escape' || event.nativeEvent.isComposing || !toggle.current) return;
        event.stopPropagation();
        setEditing(false);
        toggle.current.focus({ preventScroll: true });
      }} />
      : value.trim() ? <div className="task-description-copy"><Markdown remarkPlugins={plugins} components={components}>{value}</Markdown></div>
        : <p className="personal-hint">No description.</p>}
  </section>;
}
