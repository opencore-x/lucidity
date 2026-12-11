import { useEffect, useRef, useState } from 'react';
import { uuidv7 } from 'uuidv7';
import { applyAutomationFrame, automationResume, AutomationThreadSchema, type AutomationFrame, type AutomationThread } from '../src/automationChat';
import { api, errorText } from './api';

function readThread(key: string): AutomationThread {
  try {
    const stored = AutomationThreadSchema.safeParse(JSON.parse(localStorage.getItem(key) ?? 'null'));
    const draft = localStorage.getItem(`${key}:draft`) ?? '';
    return { ...(stored.success ? stored.data : { messages: [] }), draft, error: undefined };
  } catch { /* Local storage can be unavailable. */ }
  return { messages: [] };
}

export function useAutomationThread(scope: string | undefined, online: boolean) {
  const key = `desktop-automation-chat:${scope}`;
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
    update({ ...previous, draft: '', messages: [...previous.messages, { id, role: 'user', text }],
      error: undefined, pending: { id, seq: 0, text: '' } });
    try { await api.request('automationChatSend', { scope, id, text, resume: automationResume(previous.context) }); }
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

  function newChat() {
    const previous = current.current;
    if (previous.pending) return;
    setLocalError(undefined);
    update({ messages: [], archive: [...(previous.archive ?? []), ...(previous.messages.length ? [previous.messages] : [])] });
  }

  return { thread, approval, controlling, error: localError ?? thread.error, send, newChat, control, setLocalError,
    changeDraft: (draft: string) => {
      const hadError = !!current.current.error || !!localError;
      setLocalError(undefined);
      update({ ...current.current, draft, error: undefined }, hadError);
    } };
}
