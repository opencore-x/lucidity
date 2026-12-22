import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { ChevronDown, ChevronUp, Search, X } from 'lucide-react';
import { conversationSearchPattern } from '@lucidity/shared';
import { useSavedConversationFind, type SavedConversationFindScope } from './useSavedConversationFind';
import './conversation-find.css';

const messages = '.message[data-message-id], .shell-command, .chat-message';
const skip = '[hidden], [aria-hidden="true"], button, svg, .tool-summary, .chat-message-meta, .chat-message-actions';
const blocks = 'address, blockquote, br, dd, div, dl, dt, figcaption, h1, h2, h3, h4, h5, h6, li, ol, p, pre, section, td, th, tr, ul';

interface TextRun { node: Text; start: number; end: number }
interface TextBlock { text: string; runs: TextRun[] }
interface Match { message: Element; index: number; range: Range }

function indexMessage(message: Element): TextBlock[] {
  const indexed: TextBlock[] = [];
  let text = '', runs: TextRun[] = [];
  const finish = () => {
    if (text.trim()) indexed.push({ text, runs });
    text = ''; runs = [];
  };
  const visit = (node: Node) => {
    if (node instanceof Text) {
      if (node.data) {
        runs.push({ node, start: text.length, end: text.length + node.length });
        text += node.data.replaceAll('\u00a0', ' ');
      }
    } else if (node instanceof Element && !node.matches(skip)) {
      const block = node.matches(blocks);
      if (block) finish();
      node.childNodes.forEach(visit);
      if (block) finish();
    }
  };
  message.childNodes.forEach(visit);
  finish();
  return indexed;
}

function findMatches(message: Element, index: TextBlock[], pattern: RegExp): Match[] {
  const found: Match[] = [];
  for (const { text, runs } of index) {
    let run = 0;
    for (const hit of text.matchAll(pattern)) {
      const start = hit.index, end = start + hit[0].length;
      while (runs[run].end <= start) run++;
      const first = runs[run];
      while (runs[run].end < end) run++;
      const last = runs[run];
      const range = new Range();
      range.setStart(first.node, start - first.start);
      range.setEnd(last.node, end - last.start);
      found.push({ message, index: found.length, range });
    }
  }
  return found;
}

/** Return true when expanding a clipped prompt will replace its text nodes. */
function reveal(range: Range, viewport: HTMLElement, panel: HTMLElement, dock?: HTMLElement | null) {
  const rect = range.getClientRects()[0];
  if (!rect) return false;
  const parent = range.startContainer.parentElement;
  const preview = parent?.closest('.message-preview');
  if (preview && rect.bottom > preview.getBoundingClientRect().bottom) {
    const expand = preview.parentElement?.querySelector<HTMLButtonElement>('.message-expand[aria-expanded="false"]');
    if (expand) {
      expand.click();
      return true;
    }
  }
  for (let scroller = parent; scroller && scroller !== viewport; scroller = scroller.parentElement) {
    if (!scroller.matches('pre, .markdown-table')) continue;
    const bounds = scroller.getBoundingClientRect();
    const hit = range.getClientRects()[0];
    if (hit.left < bounds.left) scroller.scrollLeft += hit.left - bounds.left - 12;
    else if (hit.right > bounds.right) scroller.scrollLeft += hit.right - bounds.right + 12;
    if (hit.top < bounds.top) scroller.scrollTop += hit.top - bounds.top - 12;
    else if (hit.bottom > bounds.bottom) scroller.scrollTop += hit.bottom - bounds.bottom + 12;
  }
  const hit = range.getClientRects()[0], frame = viewport.getBoundingClientRect();
  const top = Math.max(frame.top, panel.getBoundingClientRect().bottom) + 8;
  const bottom = Math.min(frame.bottom, dock?.getBoundingClientRect().top ?? frame.bottom) - 8;
  const panelBounds = panel.getBoundingClientRect();
  const belowPanel = hit.right > panelBounds.left && hit.left < panelBounds.right ? top : frame.top + 8;
  if (hit.top < belowPanel || hit.bottom > bottom) {
    if (hit.top + viewport.scrollTop < belowPanel) {
      const inset = parseFloat(viewport.style.getPropertyValue('--conversation-find-inset')) || 0;
      viewport.style.setProperty('--conversation-find-inset', `${inset + belowPanel - hit.top - viewport.scrollTop}px`);
    }
    const visible = range.getClientRects()[0];
    viewport.scrollTop += visible.top - (bottom > belowPanel ? (belowPanel + bottom - visible.height) / 2 : belowPanel);
  }
  return false;
}

type ScrollRef = RefObject<HTMLDivElement | null>;
export function useConversationFind(scope: string | undefined) {
  const [openScope, setOpenScope] = useState<string>();
  const input = useRef<HTMLInputElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const fieldSelection = useRef<{ start: number; end: number; direction: 'forward' | 'backward' | 'none' } | undefined>(undefined);
  const selection = useRef<{ anchor: Node; anchorOffset: number; focus: Node; focusOffset: number } | undefined>(undefined);
  const open = !!scope && scope === openScope;
  useLayoutEffect(() => {
    setOpenScope(undefined);
    opener.current = null;
    fieldSelection.current = undefined;
    selection.current = undefined;
  }, [scope]);
  const show = () => {
    if (!scope) return false;
    if (open) {
      input.current?.focus({ preventScroll: true });
      input.current?.select();
    } else {
      opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const field = opener.current;
      if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) {
        const { selectionStart: start, selectionEnd: end, selectionDirection: direction } = field;
        fieldSelection.current = start !== null && end !== null ? { start, end, direction: direction ?? 'none' } : undefined;
      } else fieldSelection.current = undefined;
      const current = getSelection();
      const anchor = current?.anchorNode;
      const selectionEditor = (anchor instanceof Element ? anchor : anchor?.parentElement)?.closest('[contenteditable]:not([contenteditable="false"])');
      selection.current = current?.anchorNode && current.focusNode &&
        (!selectionEditor || selectionEditor.contains(opener.current)) ? {
        anchor: current.anchorNode, anchorOffset: current.anchorOffset,
        focus: current.focusNode, focusOffset: current.focusOffset,
      } : undefined;
      setOpenScope(scope);
    }
    return true;
  };
  const close = () => {
    const field = opener.current;
    // Commit the preview removal before focusing its inert background viewport.
    if (field?.closest('.messages') && document.querySelector('.conversation-find-preview'))
      flushSync(() => setOpenScope(undefined));
    else setOpenScope(undefined);
    if (field?.isConnected) field.focus({ preventScroll: true });
    const savedField = fieldSelection.current;
    if (savedField && field?.isConnected && (field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement) && field.selectionStart !== null) {
      field.setSelectionRange(savedField.start, savedField.end, savedField.direction);
      return;
    }
    const saved = selection.current;
    const current = getSelection();
    if (saved?.anchor.isConnected && saved.focus.isConnected && current?.isCollapsed &&
      saved.anchorOffset <= (saved.anchor instanceof Text ? saved.anchor.length : saved.anchor.childNodes.length) &&
      saved.focusOffset <= (saved.focus instanceof Text ? saved.focus.length : saved.focus.childNodes.length)) {
      current.setBaseAndExtent(saved.anchor, saved.anchorOffset, saved.focus, saved.focusOffset);
    }
  };
  return { open, show, close, input };
}

export function ConversationFind({ input, viewport, content, dock, dockHeight, onClose, onFindMatch, earlier, loading, onLoad, saved }: {
  input: RefObject<HTMLInputElement | null>; viewport: ScrollRef; content: ScrollRef; dock?: ScrollRef;
  saved?: SavedConversationFindScope; dockHeight?: number;
  onClose: () => void; onFindMatch: (hold: boolean, restore?: boolean) => void; earlier: boolean; loading: boolean; onLoad: () => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const archive = useSavedConversationFind(saved, query.trim(), earlier);
  const preview = useRef<HTMLElement>(null);
  const showingPreview = !!archive.preview;
  const archivedPosition = archive.preview ? archive.page.hits.indexOf(archive.preview.turnId) : -1;
  useLayoutEffect(() => {
    if (!archive.preview) return;
    hold.current(true);
    const scroller = preview.current;
    const match = scroller?.querySelector('mark');
    if (scroller && match) {
      scroller.scrollTop = 0;
      const offset = match.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
      scroller.scrollTop = Math.max(0, offset - (scroller.clientHeight - (dockHeight ?? 0)) / 2);
    }
  }, [archive.preview]);
  const [result, setResult] = useState({ position: 0, total: 0, query: '' });
  const matches = useRef<Match[]>([]);
  const active = useRef(0);
  const cached = useRef(new WeakMap<Element, { index: TextBlock[]; query?: string; matches?: Match[] }>());
  const flush = useRef<() => void>(() => {});
  const update = useRef<() => void>(() => {});
  const expanding = useRef(false);
  const dismissed = useRef(false);
  const close = useRef(onClose); close.current = onClose;
  const hold = useRef(onFindMatch); hold.current = onFindMatch;
  const dismiss = () => {
    dismissed.current = true;
    close.current();
  };

  const select = (index: number, scroll: boolean) => {
    active.current = index;
    const hit = matches.current[index];
    if (hit) {
      if (scroll && !showingPreview) {
        hold.current(true);
        if (viewport.current && panel.current) {
          expanding.current = reveal(hit.range, viewport.current, panel.current, dock?.current);
          if (expanding.current) return;
        }
      }
      const current = new Highlight(hit.range);
      current.priority = 1;
      CSS.highlights.set('lucidity-find-current', current);
    } else {
      CSS.highlights.delete('lucidity-find-current');
    }
  };
  const step = (direction: number) => {
    const total = matches.current.length;
    if (archive.opening || (archive.searching && showingPreview)) return;
    if (archive.preview) {
      const occurrence = archive.preview.index + direction;
      const next = archive.page.hits[archivedPosition + direction];
      if (occurrence >= 0 && occurrence < archive.preview.total) archive.show(archive.preview.turnId, occurrence);
      else if (next) archive.show(next, direction > 0 ? 0 : 'last');
      else if (direction > 0 && archive.page.next) archive.nextPage();
      else if (direction < 0 && archive.page.previous.length) archive.previousPage();
      else archive.leavePreview();
      return;
    }
    if (archive.page.hits.length && (!total || active.current + direction < 0 || active.current + direction >= total)) {
      archive.show(archive.page.hits[direction > 0 ? 0 : archive.page.hits.length - 1], direction > 0 ? 0 : 'last');
      return;
    }
    if (!total) return;
    select((active.current + direction + total) % total, true);
    setResult(current => ({ ...current, position: active.current + 1 }));
  };
  useLayoutEffect(() => {
    input.current?.focus({ preventScroll: true });
    const scroller = viewport.current;
    const startTop = scroller?.scrollTop ?? 0;
    const startOffset = scroller?.getBoundingClientRect().top ?? 0;
    const savedAnchor = saved && Array.from(content.current?.querySelectorAll(messages) ?? [])
      .find(node => node.getBoundingClientRect().bottom > startOffset);
    const anchorTop = savedAnchor?.getBoundingClientRect().top ?? 0;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || document.querySelector('dialog[open]') ||
          !(event.target instanceof HTMLElement) || event.target.closest('.xterm, .monaco-editor')) return;
      event.preventDefault();
      event.stopPropagation();
      dismiss();
    };
    window.addEventListener('keydown', escape, true);
    return () => {
      window.removeEventListener('keydown', escape, true);
      CSS.highlights.delete('lucidity-find-match');
      CSS.highlights.delete('lucidity-find-current');
      const inset = parseFloat(scroller?.style.getPropertyValue('--conversation-find-inset') ?? '');
      if (scroller && inset) {
        const position = scroller.scrollTop;
        scroller.style.removeProperty('--conversation-find-inset');
        scroller.scrollTop = Math.max(0, position - inset);
      }
      if (saved && scroller && dismissed.current) {
        scroller.scrollTop = savedAnchor?.isConnected
          ? scroller.scrollTop + savedAnchor.getBoundingClientRect().top - anchorTop : startTop;
      }
      hold.current(false, dismissed.current);
    };
  }, [input, viewport]);

  update.current = () => {
    const root = content.current;
    if (!root) return;
    const term = query.trim();
    if (!term) {
      matches.current = [];
      CSS.highlights.delete('lucidity-find-match');
      select(0, false);
      setResult(current => current.query === query ? current : { position: 0, total: 0, query });
      return;
    }
    const pattern = conversationSearchPattern(term);
    expanding.current = false;
    const previous = matches.current[active.current];
    const found = [...root.querySelectorAll(messages)].flatMap(message => {
      const entry = cached.current.get(message) ?? { index: indexMessage(message) };
      if (entry.query !== term) {
        entry.query = term;
        entry.matches = findMatches(message, entry.index, pattern);
      }
      cached.current.set(message, entry);
      return entry.matches ?? [];
    });
    const kept = previous ? found.findIndex(hit => hit.message === previous.message && hit.index === previous.index) : -1;
    const unchanged = found.length === matches.current.length && found.every((hit, i) => hit === matches.current[i]);
    matches.current = found;
    // Build the Highlight incrementally to avoid a variadic call for very common terms.
    if (!unchanged) {
      const highlights = new Highlight();
      for (const hit of found) highlights.add(hit.range);
      CSS.highlights.set('lucidity-find-match', highlights);
    }
    const index = kept < 0 ? 0 : kept;
    if (!unchanged) select(index, found[index]?.range !== previous?.range);
    const position = found.length ? index + 1 : 0;
    setResult(current => current.position === position && current.total === found.length && current.query === query
      ? current : { position, total: found.length, query });
  };
  useLayoutEffect(() => {
    const root = content.current;
    if (!root) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const invalidate = (changes: MutationRecord[]) => {
      for (const change of changes) {
        const element = change.target instanceof Element ? change.target : change.target.parentElement;
        const message = element?.closest(messages);
        if (message) cached.current.delete(message);
      }
    };
    const scan = () => { clearTimeout(timer); timer = undefined; invalidate(observer.takeRecords()); update.current(); };
    const observer = new MutationObserver(changes => {
      invalidate(changes);
      if (expanding.current) scan();
      else timer ??= setTimeout(scan, 16);
    });
    flush.current = scan;
    observer.observe(root, { subtree: true, childList: true, characterData: true });
    return () => { observer.disconnect(); clearTimeout(timer); };
  }, [content]);
  useLayoutEffect(() => { flush.current(); }, [query]);

  const matching = Boolean(query.trim());
  const ready = result.query === query;
  const count = archive.preview ? `${archive.preview.index + 1} of ${archive.preview.total}`
    : matching && ready ? result.total ? `${result.position} of ${result.total}`
      : earlier && archive.eligible ? 'No loaded matches' : 'No matches' : '';
  const archiveStatus = archive.opening ? 'Opening saved match…'
    : archive.searching ? 'Searching saved messages…'
    : archive.failed ? 'Saved search unavailable · Loaded messages'
    : saved?.availability === 'offline' ? 'Offline · Loaded messages'
    : saved?.availability === 'unavailable' ? 'Full search unavailable · Loaded messages'
    : saved?.availability === 'loading' ? 'Loading conversation…'
    : matching && !archive.eligible ? 'Loaded messages'
    : archive.page.partial ? 'Partial coverage · Some saved text is too long'
    : archive.page.hits.length ? showingPreview ? 'Matches in this saved turn' : 'Earlier matches in saved messages'
    : matching ? 'No earlier matches in saved prompts or replies'
    : 'Loaded messages and saved prompts and replies';
  const canNavigate = ready && !archive.opening && !!(result.total || archive.page.hits.length || showingPreview);
  const leavePreview = () => {
    archive.leavePreview();
    input.current?.focus({ preventScroll: true });
  };
  return <><div className="conversation-find" ref={panel} role="search" aria-label="Find in conversation">
    <div className="conversation-find-controls">
      <Search size={15} aria-hidden="true" />
      <input ref={input} type="text" aria-label="Find in conversation" placeholder="Find in conversation" value={query}
        onChange={event => setQuery(event.target.value)}
        onKeyDown={event => {
          if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
          event.preventDefault();
          if (!ready) flush.current();
          step(event.shiftKey ? -1 : 1);
        }} />
      <span className="conversation-find-count" role="status">{count}</span>
      <button type="button" aria-label="Previous match" title="Previous match (Shift+Enter)" disabled={!canNavigate} onClick={() => step(-1)}><ChevronUp size={16} aria-hidden="true" /></button>
      <button type="button" aria-label="Next match" title="Next match (Enter)" disabled={!canNavigate} onClick={() => step(1)}><ChevronDown size={16} aria-hidden="true" /></button>
      <button type="button" aria-label="Close Find" title="Close Find (Esc)" onClick={dismiss}><X size={16} aria-hidden="true" /></button>
    </div>
    {saved && (earlier || saved.availability !== 'ready') ? <div className="conversation-find-scope">
      <span role="status">{archiveStatus}</span>
      {showingPreview ? <button type="button" onClick={leavePreview}>Back to loaded messages</button>
        : archive.page.hits.length > 0 && <button type="button" disabled={archive.opening} onClick={() => { archive.show(archive.page.hits[0]); input.current?.focus({ preventScroll: true }); }}>Show earlier match</button>}
      {archive.failed && <button type="button" onClick={() => { archive.scan(); input.current?.focus({ preventScroll: true }); }}>Retry saved search</button>}
      {earlier && saved.availability === 'unavailable' && <button type="button" disabled={loading}
        onClick={() => { onLoad(); input.current?.focus({ preventScroll: true }); }}>{loading ? 'Loading…' : 'Load earlier'}</button>}
    </div> : earlier && !saved && <div className="conversation-find-scope">
      <span>Loaded messages</span>
      <button type="button" disabled={loading} onClick={() => { onLoad(); input.current?.focus({ preventScroll: true }); }}>{loading ? 'Loading…' : 'Load earlier'}</button>
    </div>}
  </div>
    {archive.preview && <section className="conversation-find-preview" style={{ paddingBottom: (dockHeight ?? 0) + 24 }} ref={preview}
      tabIndex={0} aria-label="Saved conversation context">
      {archive.preview.messages.map(({ text, role, match }, index) => <article className={`message ${role}`} key={index}>
        <p className="conversation-find-preview-role">{role === 'user' ? 'Prompt' : 'Agent reply'}</p>
        <p className="conversation-find-preview-text">{match
          ? <>{text.slice(0, match[0])}<mark>{text.slice(...match)}</mark>{text.slice(match[1])}</>
          : text}</p>
      </article>)}
    </section>}
  </>;
}
