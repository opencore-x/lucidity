import { useDesktopCommands } from './useDesktopCommands';
import { useEffect, useRef, useState } from 'react';
import { z } from 'zod';
import { FileText, FolderOpen, Plus, RefreshCw, Search, Paperclip, Download, Upload, X } from 'lucide-react';
import Markdown from 'react-markdown';
import type { NoteFile, NoteIndex, NoteVault } from '../src/notesService';
import { api, errorText } from './api';
import { useDraft, savedDrafts } from './personalDrafts';
import './personal.css';
import './notes.css';

export function Notes({ accountId, active }: { accountId: string; active: boolean }) {
  const [vault, setVault] = useState<NoteVault | null>(), [index, setIndex] = useState<NoteIndex>({ notes: [], folders: [], truncated: false });
  const [query, setQuery] = useState(''), [folder, setFolder] = useState('*'), [selected, setSelected] = useState('');
  const [error, setError] = useState(''), [loading, setLoading] = useState(false), [busy, setBusy] = useState(false), [revision, refresh] = useState(0);
  const [creating, setCreating] = useState(false), [name, setName] = useState('');
  const lock = useRef(false);
  const searchInput = useRef<HTMLInputElement>(null);
  useDesktopCommands(command => {
    if (!active) return false;
    if (command === 'closeTab') { setSelected(''); searchInput.current?.focus(); return true; }
    if (command === 'find' || command === 'search' || command === 'quickOpen') { searchInput.current?.focus({ preventScroll: true }); searchInput.current?.select(); return true; }
    return false;
  });
  useEffect(() => {
    let stale = false;
    void api.request('noteVault', undefined).then(next => { if (!stale) setVault(next); }, e => { if (!stale) setError(errorText(e)); });
    return () => { stale = true; };
  }, []);
  useEffect(() => {
    if (!vault || !active) return;
    let stale = false; setLoading(true);
    const timer = setTimeout(() => {
      void api.request('noteList', { vaultId: vault.id, query }).then(next => {
        for (const saved of savedDrafts(`${accountId}:note:${vault.id}:`)) {
          const parsed = draftSchema.safeParse(saved.value);
          if (parsed.success && parsed.data.text !== parsed.data.base && !next.notes.some(n => n.path === saved.key) && (!query || `${saved.key}\n${parsed.data.text}`.toLowerCase().includes(query.toLowerCase()))) next.notes.push({ path: saved.key, title: `Recovered draft: ${saved.key.split('/').at(-1)}`, modified: Date.now() });
        }
        if (!stale) setIndex(next);
      }, e => { if (!stale) setError(errorText(e)); }).finally(() => { if (!stale) setLoading(false); });
    }, query ? 200 : 0);
    return () => { stale = true; clearTimeout(timer); };
  }, [vault?.id, active, query, revision]);
  async function act(action: () => Promise<void>) {
    if (lock.current) return; lock.current = true; setBusy(true); setError('');
    try { await action(); } catch (e) { setError(errorText(e)); } finally { lock.current = false; setBusy(false); }
  }
  const choose = () => void act(async () => { const next = await api.request('noteChooseVault', undefined); if (next && next.id !== vault?.id) { setVault(next); setSelected(''); setFolder('*'); setIndex({ notes: [], folders: [], truncated: false }); } });
  const currentFolder = folder === '*' ? '' : folder;
  return <div className="personal-layout notes-mode">
    <aside className="notes-browser">
      <div className="personal-toolbar"><h1>Notes</h1><button aria-label="Choose Notes vault" title={vault?.path ?? 'Choose vault'} disabled={busy} onClick={choose}><FolderOpen size={17} /></button></div>
      {vault && <><div className="notes-vault-name" title={vault.path}>{vault.name}</div><label className="personal-search"><Search size={16} /><input ref={searchInput} aria-label="Search notes" placeholder="Search notes and content" value={query} onChange={e => setQuery(e.target.value)} /></label>
        <div className="personal-filters"><select aria-label="Notes folder" value={folder} onChange={e => setFolder(e.target.value)}><option value="*">All folders</option>{index.folders.map(f => <option value={f} key={f}>{f || 'Vault root'}</option>)}</select>
          <button aria-label="New note" onClick={() => { setCreating(true); setName(''); }}><Plus size={16} /></button><button aria-label="Refresh notes" disabled={loading} onClick={() => { setError(''); refresh(n => n + 1); }}><RefreshCw size={15} /></button>
          <button aria-label="Import Markdown note" title="Import Markdown note" disabled={busy} onClick={() => void act(async () => { const result = await api.request('noteImport', { vaultId: vault.id, folder: currentFolder }); if (result) { setSelected(result.path); refresh(n => n + 1); } })}><Upload size={15} /></button>
        </div>
        {creating && <form className="personal-capture" onSubmit={e => { e.preventDefault(); void act(async () => {
          const basename = name.trim().endsWith('.md') ? name.trim() : `${name.trim()}.md`, target = currentFolder ? `${currentFolder}/${basename}` : basename;
          const saved = await api.request('noteSave', { vaultId: vault.id, path: target, text: `# ${name.trim().replace(/\.md$/, '')}\n\n`, version: null });
          if (!saved.ok) throw Error('A note with this name already exists. Choose another name.');
          setSelected(target); setCreating(false); refresh(n => n + 1);
        }); }}><input autoFocus aria-label="New note name" placeholder="Note name" value={name} disabled={busy} onChange={e => setName(e.target.value)} /><button disabled={busy || !name.trim()}>Create</button><button type="button" aria-label="Cancel note creation" onClick={() => setCreating(false)}><X size={13} /></button></form>}
        <div className="personal-scroll" aria-busy={loading}>{index.notes.filter(n => folder === '*' || n.path.slice(0, Math.max(0, n.path.lastIndexOf('/'))) === folder).map(note => <button className={`note-list-item ${selected === note.path ? 'selected' : ''}`} key={note.path} onClick={() => setSelected(note.path)}><FileText size={16} /><span><strong>{note.title}</strong><small>{note.path}</small></span></button>)}
          {!index.notes.length && <p className="personal-empty">{loading ? 'Loading notes…' : query ? 'No matching notes.' : 'Your notes will appear here.'}</p>}
          {index.truncated && <p className="personal-hint">Some files were too large or the scan limit was reached.</p>}
        </div></>}
      {error && <p className="personal-error" role="alert">{error}</p>}
    </aside>
    {vault && selected ? <NoteEditor key={`${vault.id}:${selected}`} {...{ accountId, vault, selected, active }} onSelect={setSelected} onSaved={() => refresh(n => n + 1)} />
      : <main className="notes-welcome"><FileText size={36} /><h2>{vault ? 'A little space to think.' : 'Open your Notes vault'}</h2><p>{vault ? 'Choose a note or create one.' : 'Choose the folder where you keep your Lucidity Markdown notes.'}</p>{!vault && <button className="quiet-button" disabled={busy} onClick={choose}>Choose vault folder</button>}</main>}
  </div>;
}

const draftSchema = z.object({ text: z.string(), version: z.string(), base: z.string() });
const fromFile = (file: NoteFile) => ({ text: file.text, base: file.text, version: file.version });
function NoteEditor(props: { accountId: string; vault: NoteVault; selected: string; active: boolean; onSelect: (path: string) => void; onSaved: () => void }) {
  const [file, setFile] = useState<NoteFile>(), [error, setError] = useState('');
  useEffect(() => { let stale = false; void api.request('noteRead', { vaultId: props.vault.id, path: props.selected }).then(next => { if (!stale) setFile(next); }, e => {
    if (stale) return;
    const saved = savedDrafts(`${props.accountId}:note:${props.vault.id}:`).find(d => d.key === props.selected), parsed = draftSchema.safeParse(saved?.value);
    if (parsed.success && parsed.data.text !== parsed.data.base) setFile({ path: props.selected, text: parsed.data.base, version: '' });
    else setError(errorText(e));
  }); return () => { stale = true; }; }, [props.vault.id, props.selected]);
  return file ? <NoteDocument {...props} file={file} /> : <main className="notes-document"><p className={error ? 'personal-error' : 'personal-empty'}>{error || 'Opening note…'}</p></main>;
}
function NoteDocument({ accountId, vault, file, active, onSelect, onSaved }: { accountId: string; vault: NoteVault; file: NoteFile; active: boolean; onSelect: (path: string) => void; onSaved: () => void }) {
  const [draft, setDraft, draftError, clearDraft] = useDraft(`${accountId}:note:${vault.id}:${file.path}`, fromFile(file), draftSchema.parse);
  const [preview, setPreview] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [conflict, setConflict] = useState<NoteFile | null | undefined>(draft.version !== file.version ? file.version ? file : null : undefined);
  const [message, setMessage] = useState(''), [copyName, setCopyName] = useState('');
  const current = useRef(draft); current.current = draft;
  const lock = useRef(false), alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  const dirty = draft.text !== draft.base;
  useEffect(() => {
    if (!active) return;
    let stale = false, reading = false;
    const check = async () => {
      if (stale || reading || lock.current || document.hidden) return; reading = true;
      try {
        const next = await api.request('noteRead', { vaultId: vault.id, path: file.path });
        if (stale || lock.current) return;
        if (next.version !== current.current.version) {
          if (current.current.text !== current.current.base) setConflict(next);
          else { clearDraft(fromFile(next)); setConflict(undefined); }
        }
      } catch (e) { if (!stale) setError(errorText(e)); } finally { reading = false; }
    };
    void check(); const timer = setInterval(() => void check(), 5000); window.addEventListener('focus', check);
    return () => { stale = true; clearInterval(timer); window.removeEventListener('focus', check); };
  }, [active, vault.id, file.path]);
  async function act(action: () => Promise<void>) {
    if (lock.current) return; lock.current = true; setBusy(true); setError(''); setMessage('');
    try { await action(); } catch (e) { if (alive.current) setError(errorText(e)); }
    finally { lock.current = false; if (alive.current) setBusy(false); }
  }
  const save = () => void act(async () => {
    const result = await api.request('noteSave', { vaultId: vault.id, path: file.path, text: current.current.text, version: current.current.version });
    if (result.ok) { clearDraft(fromFile(result.file)); if (alive.current) { setConflict(undefined); setMessage('Saved'); onSaved(); } }
    else if (alive.current) setConflict(result.disk);
  });
  useDesktopCommands(command => {
    if (!active || command !== 'save') return false;
    if (dirty && conflict === undefined) save();
    return true;
  });
  const follow = (url: string) => void act(async () => {
    if (/^https?:\/\//i.test(url)) { await api.request('openExternal', { url }); return; }
    if (!url || url.startsWith('#') || /^[a-z]+:/i.test(url)) return;
    const segments = file.path.split('/').slice(0, -1);
    for (const segment of decodeURIComponent(url.split('#')[0]).split('/')) { if (segment === '..') { if (!segments.length) throw Error('The link is outside this vault.'); segments.pop(); } else if (segment && segment !== '.') segments.push(segment); }
    const target = segments.join('/');
    if (/\.md$/i.test(target)) onSelect(target); else await api.request('noteOpenAttachment', { vaultId: vault.id, path: target });
  });
  return <main className="notes-document">
    <div className="personal-toolbar"><div className="note-heading"><strong>{file.path.split('/').at(-1)?.replace(/\.md$/i, '')}</strong><small>{file.path} {dirty ? '· Unsaved changes' : ''}</small></div><div className="personal-actions">
      <button aria-label="Add note attachment" title="Add attachment" disabled={busy} onClick={() => void act(async () => {
        const folder = file.path.split('/').slice(0, -1).join('/'), result = await api.request('noteImport', { vaultId: vault.id, folder, attachment: true });
        if (result) { const name = result.path.split('/').at(-1)!; setDraft({ ...current.current, text: `${current.current.text}\n[${name.replace(/[\[\]]/g, '')}](${encodeURIComponent(name)})\n` }); }
      })}><Paperclip size={16} /></button>
      <button aria-label="Export note" title="Export saved note" disabled={busy || dirty} onClick={() => void act(async () => { if (await api.request('noteExport', { vaultId: vault.id, path: file.path })) setMessage('Exported'); })}><Download size={16} /></button>
      <button aria-pressed={preview} onClick={() => setPreview(!preview)}>{preview ? 'Edit' : 'Preview'}</button><button className="primary" disabled={busy || !dirty || conflict !== undefined} onClick={save}>Save</button>
    </div></div>
    {(error || draftError) && <p className="personal-error" role="alert">{error || draftError}</p>}
    {conflict !== undefined && <div className="note-conflict" role="alert"><p>{conflict ? 'This note changed outside Lucidity. Your draft is preserved.' : 'This note was removed outside Lucidity. Your draft is preserved.'}</p>
      {conflict && <><details><summary>View current file</summary><pre>{conflict.text}</pre></details><button disabled={busy} onClick={() => { clearDraft(fromFile(conflict)); setConflict(undefined); }}>Discard draft and load current file</button></>}
      <form className="personal-capture" onSubmit={e => { e.preventDefault(); void act(async () => {
        const name = copyName.trim().endsWith('.md') ? copyName.trim() : `${copyName.trim()}.md`, folder = file.path.split('/').slice(0, -1).join('/'), target = folder ? `${folder}/${name}` : name;
        const saved = await api.request('noteSave', { vaultId: vault.id, path: target, text: draft.text, version: null });
        if (!saved.ok) throw Error('That note already exists. Choose another name.'); onSaved(); onSelect(target);
      }); }}><input aria-label="Conflict copy name" placeholder="Save draft as a new note" value={copyName} onChange={e => setCopyName(e.target.value)} /><button disabled={busy || !copyName.trim()}>Save copy</button></form>
    </div>}
    {preview ? <article className="notes-preview personal-scroll"><Markdown components={{ a: ({ href, children }) => <button className="note-link" onClick={() => follow(href ?? '')}>{children}</button>, img: ({ src, alt }) => <button className="note-link" onClick={() => follow(typeof src === 'string' ? src : '')}><Paperclip size={14} />{alt || 'Open image'}</button> }}>{draft.text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '')}</Markdown></article>
      : <textarea className="note-textarea" aria-label="Note Markdown" spellCheck disabled={busy} value={draft.text} onChange={e => { setDraft({ ...draft, text: e.target.value }); setMessage(''); }} />}
    <footer className="notes-status" role="status">{draftError ? 'Draft only in memory' : busy ? 'Working…' : message || (dirty ? 'Draft saved on this computer' : 'Saved')}<span>Markdown · {draft.text.length.toLocaleString()} characters</span></footer>
  </main>;
}
