import { useEffect, useRef, useState } from 'react';
import { uuidv7 } from 'uuidv7';
import type { WorkspaceModelPreferences } from '@lucidity/shared';
import { applyAutomationFrame, automationAfterClosed, automationModel, automationResume, AutomationThreadSchema, type AutomationFrame, type AutomationThread } from '../src/automationChat';
import { api, errorText } from './api';

const UNDO_CLEAR_MS = 6000;

function readClosedAt(key: string): number | undefined {
  try { return Number(localStorage.getItem(`${key}:closedAt`)) || undefined; } catch { return undefined; }
}

function readThread(key: string): AutomationThread {
  try {
    const stored = AutomationThreadSchema.safeParse(JSON.parse(localStorage.getItem(key) ?? 'null'));
    const draft = localStorage.getItem(`${key}:draft`) ?? '';
    return automationAfterClosed({ ...(stored.success ? stored.data : { messages: [] }), draft, error: undefined }, readClosedAt(key));
  } catch { /* Local storage can be unavailable. */ }
  return { messages: [] };
}

function readModel(key: string) {
  try { return automationModel(JSON.parse(localStorage.getItem(`${key}:model`) ?? 'null')); } catch { return automationModel(undefined); }
}

/** `choosesModel`: the computer honours a per-request model, so the panel's choice is sent. */
export function useAutomationThread(scope: string | undefined, online: boolean, choosesModel = false) {
  const key = `desktop-automation-chat:${scope}`;
  const [model, setModelState] = useState(() => readModel(key));
  function setModel(next: WorkspaceModelPreferences) {
    setModelState(next);
    try { localStorage.setItem(`${key}:model`, JSON.stringify(next)); } catch { /* Continue in memory. */ }
  }
  const [thread, setThread] = useState(() => scope ? readThread(key) : { messages: [] } as AutomationThread);
  const [approval, setApproval] = useState<AutomationFrame>();
  const [localError, setLocalError] = useState<string>();
  const [controlling, setControlling] = useState(false);
  const current = useRef(thread);
  const active = useRef(false);

  function update(next: AutomationThread, persist = true) {
    const draftChanged = next.draft !== current.current.draft;
    current.current = next;
    setThread(next);
    if (!scope) return;
    try {
      if (persist) localStorage.setItem(key, JSON.stringify({ ...next, draft: undefined }));
      if (draftChanged) localStorage.setItem(`${key}:draft`, next.draft ?? '');
    } catch { /* Continue in memory. */ }
  }

  useEffect(() => {
    active.current = true;
    const unsubscribe = api?.subscribe(event => {
      if (event.type !== 'automationChat' || event.scope !== scope) return;
      const next = applyAutomationFrame(current.current, event.frame);
      if (next === current.current) return;
      if (event.frame.type === 'approval_request') setApproval(event.frame);
      else if (!next.pending || event.frame.type === 'approval_resolved') setApproval(undefined);
      // The saved turn ID can recover partial output. Persist finished turns, not individual tokens.
      update(next, !next.pending);
    });
    return () => { active.current = false; unsubscribe?.(); };
  }, [scope]);

  useEffect(() => {
    const turn = current.current.pending;
    if (!scope || !online || !turn) return;
    let alive = true;
    void api.request('automationChatWatch', { scope, id: turn.id, seq: turn.seq }).catch(cause => {
      if (alive && current.current.pending?.id === turn.id) setLocalError(errorText(cause));
    });
    return () => { alive = false; };
  }, [scope, online]);

  async function send() {
    const previous = current.current, text = previous.draft?.trim();
    if (!scope || !online || !text || previous.pending) return;
    const id = uuidv7();
    setLocalError(undefined);
    const chosen = choosesModel ? model : undefined;
    update({ ...previous, draft: '', messages: [...previous.messages, { id, role: 'user', text }],
      error: undefined, cleared: undefined, pending: { id, seq: 0, text: '', ...(chosen ? { provider: chosen.provider } : {}) } });
    try { await api.request('automationChatSend', { scope, id, text, resume: automationResume(previous.context, Date.now(), chosen?.provider), model: chosen }); }
    catch (cause) {
      if (active.current && current.current.pending?.id === id)
        update({ ...previous, error: errorText(cause) });
    }
  }

  async function control(allow?: boolean) {
    const id = current.current.pending?.id;
    if (!scope || !id || controlling) return;
    setControlling(true);
    setLocalError(undefined);
    try {
      if (allow === undefined) await api.request('automationChatStop', { scope, id });
      else if (approval?.id) await api.request('automationChatApprove', { scope, id, approvalId: approval.id, allow });
    } catch (cause) { if (active.current) setLocalError(errorText(cause)); }
    finally { if (active.current) setControlling(false); }
  }

  const [cleared, setCleared] = useState<AutomationThread>();
  useEffect(() => {
    if (!cleared) return;
    const timer = setTimeout(() => setCleared(undefined), UNDO_CLEAR_MS);
    return () => clearTimeout(timer);
  }, [cleared]);

  /** Empty the current chat and start a new provider session. The draft and the chat column stay. */
  function clear() {
    const previous = current.current;
    if (previous.pending || !previous.messages.length) return;
    setLocalError(undefined);
    setApproval(undefined);
    update({ messages: [], draft: previous.draft, cleared: true });
    setCleared(previous);
  }

  function undoClear() {
    const saved = cleared;
    setCleared(undefined);
    if (!saved || current.current.messages.length || current.current.pending) return;
    update({ ...saved, draft: current.current.draft, error: undefined, cleared: undefined });
  }

  /** The panel opened: clear a chat it left closed for over an hour. */
  function opened() {
    if (!scope) return;
    const next = automationAfterClosed(current.current, readClosedAt(key));
    try { localStorage.removeItem(`${key}:closedAt`); } catch { /* Continue in memory. */ }
    if (next !== current.current) { setApproval(undefined); update(next); }
  }

  function closed() {
    if (!scope) return;
    try { localStorage.setItem(`${key}:closedAt`, String(Date.now())); } catch { /* Continue in memory. */ }
  }

  return { thread, approval, opened, closed, model, setModel, controlling, error: localError ?? thread.error, send, clear, undoClear, canUndoClear: !!cleared, control, setLocalError,
    changeDraft: (draft: string) => {
      const hadError = !!current.current.error || !!localError;
      setLocalError(undefined);
      update({ ...current.current, draft, error: undefined }, hadError);
    } };
}
