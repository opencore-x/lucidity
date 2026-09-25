import * as React from 'react';
import { uuidv7 } from 'uuidv7';
import { commandEventsApi } from '@/api/commandEvents';
import { useLucid } from '@/hooks/useLucidAsk';
import { useOrganizations } from '@/hooks/useOrganizations';
import { useProjects } from '@/hooks/useProjects';
import { useSpeakReply } from '@/hooks/useSpeakReply';
import { stoppableTurn } from '@/lib/chat-transcript';
import { PROVIDER_NAMES, otherProvider } from '@/lib/providerHandoff';
import { detectRequestIntent } from '@/lib/procurement/detectRequestIntent';
import { parseRequest } from '@/lib/procurement/parseRequest';
import { stopAloud } from '@/lib/voice/tts/speaker';
import { useComputerAvailability } from '@/stores/computerStore';
import { useRequestSheetStore } from '@/stores/requestSheetStore';

const EMPTY: never[] = [];

/**
 * Chat mode in the pill: what is said goes to Lucid on your computer, the same conversation the
 * voice overlay used, and the reply streams in and is read out. Only the reply to something asked
 * from the pill is shown, never older history.
 */
export function useChatTurn({ enabled }: { enabled: boolean }) {
  const { sessions, ask, stop, providerOf, continueWith } = useLucid();
  const availability = useComputerAvailability('ask', providerOf(''));
  // A conversation keeps the provider it started with. The computer already reports whether the
  // other one is healthy, so when this one has a provider problem and the other is ready, the
  // conversation moves there by itself instead of sitting on "Codex needs a check".
  const provider = providerOf('') ?? 'claude';
  const other = otherProvider(provider);
  const alternative = useComputerAvailability('ask', other);
  const stuck = availability.state === 'provider' && alternative.canSend;
  React.useEffect(() => {
    if (enabled && stuck) continueWith('', other);
  }, [enabled, stuck, other, continueWith]);
  const messages = sessions[''] ?? EMPTY;
  const speakNextRef = React.useRef(false);
  const speak = useSpeakReply({ messages, shouldSpeakRef: speakNextRef });
  const sending = !!stoppableTurn(messages);
  /** The recorded question awaiting its answer, for the Fast mode review. */
  const eventId = React.useRef<string | null>(null);
  /** Messages before this index were there before the pill asked anything. */
  const [from, setFrom] = React.useState<number | null>(null);

  const { data: orgs = [] } = useOrganizations();
  const { data: projects = [] } = useProjects();
  const openRequest = useRequestSheetStore((s) => s.openNew);

  const send = React.useCallback(
    (text: string) => {
      // "Raise a ticket for 4 LED bulbs" opens the procurement card, as the overlay did.
      const org = orgs[0];
      const intent = org ? detectRequestIntent(text) : null;
      if (org && intent) {
        const parsed = parseRequest(
          intent.remainder,
          projects.filter((p) => p.organizationId === org.id && !p.isArchived).map((p) => ({ id: p.id, name: p.name, key: p.key }))
        );
        openRequest(org.id, { title: parsed.title, quantity: parsed.quantity, forProjectId: parsed.forProjectId, neededBy: parsed.neededBy });
        return;
      }
      setFrom(messages.length);
      speakNextRef.current = true;
      const id = uuidv7();
      eventId.current = id;
      commandEventsApi.record({ id, mode: 'chat', heard: text.slice(0, 500), handledBy: 'lucid', did: 'ask', outcome: 'sent' });
      ask(text, { spoken: true });
    },
    [orgs, projects, openRequest, messages.length, ask]
  );

  const reply = from === null ? undefined : messages.slice(from).findLast((m) => m.role === 'lucid');
  const finished = !!reply && !sending && reply.state !== 'streaming' && reply.state !== 'sending' && reply.state !== 'queued';
  const failed = reply?.state === 'error' || reply?.state === 'incomplete';

  // Whether the question got an answer, for the review.
  React.useEffect(() => {
    const id = eventId.current;
    if (!id || !reply || (!finished && !failed)) return;
    eventId.current = null;
    commandEventsApi.update(id, { outcome: failed ? 'failed' : 'answered', detail: reply.text.slice(0, failed ? 2000 : 300) });
  }, [reply, finished, failed]);

  /** Quiet: stop reading out, and stop a reply still being written. */
  const { stop: stopSpeech } = speak;
  const halt = React.useCallback(() => {
    stopSpeech();
    void stopAloud();
    if (sending) stop('');
  }, [stopSpeech, sending, stop]);

  const forget = React.useCallback(() => setFrom(null), []);

  // The move leaves a notice as the conversation's last message; said above the pill until the
  // next question.
  const last = messages.at(-1);
  const movedFrom = last?.role === 'notice' && last.handoff
    ? `${PROVIDER_NAMES[last.handoff.from]} wasn’t available, so this chat moved to ${PROVIDER_NAMES[last.handoff.to]}.`
    : null;

  // After a reply fails on one provider, the other: ends the session, carries the conversation
  // over, and resends.
  const switchProvider = React.useCallback(() => continueWith('', other), [continueWith, other]);

  return {
    send,
    halt,
    forget,
    /** The reply so far, while it streams and after. */
    reply: reply?.text ?? '',
    replyId: reply?.id,
    asked: from !== null,
    sending,
    finished,
    failed,
    /** "Continue with Claude" when a reply failed on Codex, and the other way round. */
    switchLabel: `Continue with ${PROVIDER_NAMES[other]}`,
    switchProvider,
    speaking: speak.speaking || speak.preparing,
    stopSpeaking: speak.stop,
    availability,
    /** Said once after the conversation moved provider by itself, until the next question. */
    movedFrom,
  };
}
