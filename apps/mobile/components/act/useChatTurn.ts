import * as React from 'react';
import { uuidv7 } from 'uuidv7';
import { commandEventsApi } from '@/api/commandEvents';
import { useLucid } from '@/hooks/useLucidAsk';
import { useOrganizations } from '@/hooks/useOrganizations';
import { useProjects } from '@/hooks/useProjects';
import { useSpeakReply } from '@/hooks/useSpeakReply';
import { agentOutcome, handoffContext, type FastHandoff } from '@/lib/fastHandoff';
import { PROVIDER_NAMES, otherProvider } from '@/lib/providerHandoff';
import { detectRequestIntent } from '@/lib/procurement/detectRequestIntent';
import { parseRequest } from '@/lib/procurement/parseRequest';
import { stopAloud } from '@/lib/voice/tts/speaker';
import { useComputerAvailability, useComputerStore } from '@/stores/computerStore';
import { useRequestSheetStore } from '@/stores/requestSheetStore';

const EMPTY: never[] = [];
type SendOptions = { handoff?: FastHandoff; automatic?: boolean };
type Receipt = { eventId: string; startedAt: number; outcome?: string };

/** The pill uses the same durable computer conversation as the full transcript. */
export function useChatTurn() {
  const { sessions, ask, stop, dropQueued, providerOf, continueWith } = useLucid();
  const defaultProvider = useComputerStore((s) => s.presence?.runtime?.defaults.chat ?? 'claude');
  const provider = providerOf('') ?? defaultProvider;
  const primary = useComputerAvailability('ask', provider);
  const other = otherProvider(provider);
  const alternative = useComputerAvailability('ask', other);
  const stuck = primary.state === 'provider' && alternative.canSend;
  const availability = stuck ? alternative : primary;
  const messages = sessions[''] ?? EMPTY;
  const speakNextRef = React.useRef(false);
  const speak = useSpeakReply({ messages, shouldSpeakRef: speakNextRef });
  const receipts = React.useRef(new Map<string, Receipt>());
  const previousEvent = React.useRef<string | undefined>(undefined);
  const [requestId, setRequestId] = React.useState<string | null>(null);
  const [blocked, setBlocked] = React.useState(false);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [cancelRequest, setCancelRequest] = React.useState<string | null>(null);
  const handledCancellation = React.useRef<string | null>(null);
  const retryRef = React.useRef<{ text: string; options?: SendOptions } | null>(null);
  const { data: orgs = [] } = useOrganizations();
  const { data: projects = [] } = useProjects();
  const openRequest = useRequestSheetStore((s) => s.openNew);

  const send = React.useCallback((text: string, options?: SendOptions) => {
    const handoff = options?.handoff;
    const org = orgs[0];
    const intent = !handoff && org ? detectRequestIntent(text) : null;
    if (org && intent) {
      const parsed = parseRequest(intent.remainder, projects.filter((p) => p.organizationId === org.id && !p.isArchived).map((p) => ({ id: p.id, name: p.name, key: p.key })));
      openRequest(org.id, { title: parsed.title, quantity: parsed.quantity, forProjectId: parsed.forProjectId, neededBy: parsed.neededBy });
      return false;
    }
    // A new request must not also replay a failed request from an earlier interaction.
    if (stuck && providerOf('') !== other) continueWith('', other, { retry: false });
    const selected = stuck ? other : provider;
    const eventId = uuidv7();
    const startedAt = handoff?.startedAt ?? Date.now();
    const accepted = ask(text, { spoken: true, ...(handoff ? { context: handoffContext(handoff) } : {}) });
    setBlocked(!accepted);
    retryRef.current = accepted ? null : { text, options };
    setNotice(handoff && accepted ? `Continuing with ${PROVIDER_NAMES[selected]}…` : null);
    void commandEventsApi.record({
      id: eventId, mode: 'chat', heard: text.slice(0, 500), handledBy: 'lucid', did: 'ask',
      outcome: accepted ? 'sent' : 'blocked',
      rule: handoff ? `handoff:${options?.automatic ? 'auto' : 'manual'}:v1` : previousEvent.current ? 'chat:followup:v1' : 'chat:direct:v1',
      turnId: handoff?.turnId ?? uuidv7(), replyTo: handoff?.eventId ?? previousEvent.current,
      context: handoff?.context, screen: handoff?.screen, target: { kind: 'agent', id: selected },
      ...(!accepted ? { detail: `${availability.title}. ${availability.detail}`, ms: Math.min(86_400_000, Date.now() - startedAt) } : {}),
    });
    if (!accepted) return false;
    if (handoff) void commandEventsApi.update(handoff.eventId, { outcome: 'handed_to_chat' });
    receipts.current.set(accepted, { eventId, startedAt });
    previousEvent.current = eventId;
    setRequestId(accepted);
    speakNextRef.current = true;
    return true;
  }, [orgs, projects, openRequest, ask, stuck, providerOf, other, continueWith, provider, availability]);

  const reply = requestId ? messages.find((m) => m.role === 'lucid' && m.requestId === requestId) : undefined;
  const outcome = agentOutcome(reply?.state);
  const sending = requestId !== null && !blocked && !outcome;
  const finished = outcome !== undefined;
  const failed = outcome === 'failed' || outcome === 'incomplete';
  const replyText = reply?.text || reply?.note || (outcome === 'cancelled'
    ? 'Stopped.'
    : failed ? 'The reply could not be completed.'
      : outcome === 'answered' ? 'No text reply was returned.' : '');

  // Keep watching settled receipts: recovery can replace an incomplete reply with a complete one.
  React.useEffect(() => {
    for (const message of messages) {
      const receipt = message.requestId ? receipts.current.get(message.requestId) : undefined;
      const next = agentOutcome(message.state);
      if (!receipt || !next || receipt.outcome === next) continue;
      receipt.outcome = next;
      void commandEventsApi.update(receipt.eventId, {
        outcome: next, detail: (message.note || message.text).slice(0, next === 'answered' ? 300 : 2000),
        ms: Math.min(86_400_000, Math.max(0, Date.now() - receipt.startedAt)),
      });
    }
    if (receipts.current.size > 100) {
      for (const [id, receipt] of receipts.current) {
        if (receipt.outcome && id !== requestId) receipts.current.delete(id);
        if (receipts.current.size <= 100) break;
      }
    }
  }, [messages, requestId]);

  const { stop: stopSpeech } = speak;
  const cancelReceived = React.useEffectEvent(() => {
    if (!cancelRequest || handledCancellation.current === cancelRequest) return;
    const message = messages.find((m) => m.requestId === cancelRequest && m.role === 'lucid');
    // Wait for the dispatch receipt before deciding whether to remove queued work or stop a run.
    if (!message || message.state === 'sending') return;
    handledCancellation.current = cancelRequest;
    if (agentOutcome(message.state)) return;
    if (message.state === 'queued') {
      void dropQueued('', message.id).then(() => {
        const receipt = receipts.current.get(cancelRequest);
        if (!receipt) return;
        receipt.outcome = 'cancelled';
        void commandEventsApi.update(receipt.eventId, { outcome: 'cancelled', ms: Math.min(86_400_000, Date.now() - receipt.startedAt) });
        setRequestId((current) => current === cancelRequest ? null : current);
        setNotice('Stopped.');
      }).catch(() => {
        // It may have started while the cancellation was in flight.
        stop('', cancelRequest);
      });
    } else stop('', cancelRequest);
  });
  React.useEffect(() => {
    cancelReceived();
  }, [cancelRequest, messages]);
  const halt = React.useCallback(() => {
    stopSpeech();
    void stopAloud();
    if (sending && requestId) setCancelRequest(requestId);
  }, [stopSpeech, sending, requestId]);

  const forget = React.useCallback(() => {
    setRequestId(null);
    setBlocked(false);
    setNotice(null);
    previousEvent.current = undefined;
    retryRef.current = null;
  }, []);
  const retry = () => {
    const pending = retryRef.current;
    if (pending) send(pending.text, pending.options);
  };
  const last = messages.at(-1);
  const movedFrom = last?.role === 'notice' && last.handoff
    ? `${PROVIDER_NAMES[last.handoff.from]} wasn’t available, so this chat moved to ${PROVIDER_NAMES[last.handoff.to]}.`
    : null;
  const switchProvider = React.useCallback(() => {
    const next = continueWith('', other);
    if (!next) return;
    const eventId = uuidv7();
    const prompt = messages.findLast((m) => m.role === 'user')?.text ?? 'Continue the request';
    void commandEventsApi.record({
      id: eventId, mode: 'chat', heard: prompt.slice(0, 500), handledBy: 'lucid', did: 'ask',
      outcome: 'sent', rule: 'chat:retry:v1', replyTo: previousEvent.current,
      target: { kind: 'agent', id: other },
    });
    receipts.current.set(next, { eventId, startedAt: Date.now() });
    previousEvent.current = eventId;
    setRequestId(next);
    speakNextRef.current = true;
    setNotice(`Continuing with ${PROVIDER_NAMES[other]}…`);
  }, [continueWith, other, messages]);

  return {
    send, halt, forget, retry, blocked, notice,
    reply: replyText, replyId: reply?.id, asked: requestId !== null,
    sending, finished, failed,
    switchLabel: `Continue with ${PROVIDER_NAMES[other]}`, switchProvider,
    speaking: speak.speaking || speak.preparing, stopSpeaking: speak.stop,
    availability, movedFrom,
  };
}
