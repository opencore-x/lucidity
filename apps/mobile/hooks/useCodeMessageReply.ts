import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { Alert } from 'react-native';
import type { ConversationSource } from '@lucidity/shared';
import { getSharedRoomClient } from '@/lib/roomClient';
import { codeReplyProblem, codeReplyScopeKey, readCodeMessage, replyExcerpt, sameCodeReplyScope,
  type CodeReplyScope } from '@/lib/codeMessageReply';
import { useComputerStore } from '@/stores/computerStore';
import { useComputerDraftStore } from '@/stores/computerDraftStore';
import type { AskMessage } from './useLucidAsk';

export function useCodeMessageReply(draftKey: string, scope?: CodeReplyScope) {
  const router = useRouter();
  const draft = useComputerDraftStore(state => state.drafts[draftKey]?.codeReply);
  const hydrated = useComputerDraftStore(state => state.hydrated);
  const online = useComputerStore(state => state.status === 'open' && !!state.presence?.daemonConnected);
  const supported = useComputerStore(state => !!state.presence?.runtime?.features.includes('message-replies'));
  const key = scope && codeReplyScopeKey(scope);
  const current = React.useRef<string | undefined>(undefined);
  React.useLayoutEffect(() => { current.current = key; return () => { current.current = undefined; }; }, [key]);
  const matching = !!draft && sameCodeReplyScope(draft.scope, scope);
  const sameConnection = () => {
    const store = useComputerStore.getState();
    return !!scope && current.current === key && store.account === scope.account && store.presence?.computer?.id === scope.computer;
  };
  const lookup = useQuery({
    queryKey: ['code-message-reply', key, draft?.messageId],
    enabled: matching && online && supported && !draft?.source,
    retry: false,
    gcTime: 0,
    queryFn: async () => {
      const client = getSharedRoomClient();
      if (!client || !draft || !scope) throw new Error('Reconnect to read the original message.');
      return readCodeMessage(scope, { messageId: draft.messageId },
        () => sameConnection() && getSharedRoomClient() === client, command => client.workspaces(command));
    },
  });
  const result = matching ? lookup.data : undefined;
  const reply = draft && { ...draft, source: draft.source ?? (result?.status === 'available' ? result.source : undefined) };
  const notice = !draft ? undefined
    : !matching ? 'This reference belongs to another conversation.'
    : !online ? 'Reconnect to send this reply.'
    : !supported ? 'Update Lucidity on your computer to reply.'
    : reply?.source ? undefined
    : lookup.error ? lookup.error.message
    : result && result.status !== 'available' ? result.message
    : 'Loading original message…';

  function select(message: AskMessage, messageId: string, selectedText?: string) {
    const store = useComputerDraftStore.getState();
    if (!scope || !sameConnection() || !store.hydrated || store.account !== scope.account) return false;
    store.put(draftKey, { ...store.drafts[draftKey], text: store.drafts[draftKey]?.text ?? '', codeReply: {
      scope, messageId, excerpt: replyExcerpt(selectedText ?? message.text), role: message.role === 'user' ? 'user' : 'assistant',
      ...(selectedText ? { selectedText } : {}),
    } });
    if (draft?.messageId === messageId && (lookup.isError || (result && result.status !== 'available'))) void lookup.refetch();
    return true;
  }

  function remove() {
    const store = useComputerDraftStore.getState();
    const saved = store.drafts[draftKey];
    if (saved && saved.codeReply === draft) store.put(draftKey, { ...saved, codeReply: undefined });
  }

  function prepare(text: string) {
    const active = useComputerDraftStore.getState().drafts[draftKey]?.codeReply;
    if (active !== draft) throw new Error('The message reference changed. Review the draft and send again.');
    if (!reply) return;
    const client = getSharedRoomClient();
    const error = codeReplyProblem(reply, sameConnection() ? scope : undefined, text,
      !!client?.availability('message-replies', undefined, true).canSend);
    if (error) throw new Error(notice ?? error);
    return reply;
  }

  function open(source: ConversationSource) {
    if (!scope || !sameConnection()) {
      Alert.alert('Original message unavailable', 'Reconnect to the original conversation to open this message.');
      return;
    }
    router.push({ pathname: '/(tabs)/(code)/sources', params: { repoId: scope.repoId,
      ...(scope.workerId ? { workerId: scope.workerId } : {}), computer: scope.computer, account: scope.account,
      sources: JSON.stringify([source]), messageReply: '1' } });
  }

  return { draft, scopeKey: key, matching, notice, select, remove, prepare, open, canSelect: !!scope && hydrated,
    retry: matching && online && supported && !lookup.isFetching &&
      (!!lookup.error || (!!result && result.status !== 'available')) ? () => { void lookup.refetch(); } : undefined };
}

export type CodeMessageReply = ReturnType<typeof useCodeMessageReply>;
