import { validateLocalVideo, validateLocalDocument } from '@/lib/videoDraft';
import * as React from 'react';
import * as FileSystem from 'expo-file-system/legacy';
import type { AskMessage } from './useLucidAsk';
import { takeQueuedDraft } from '@/lib/queued-message-edit';
import { useComputerDraftStore } from '@/stores/computerDraftStore';

/** Temporarily lock the composer while withdrawing a queued prompt for editing. */
export function useQueuedMessageEditing({
  messages,
  draftKey,
  cancel,
  focus,
  voiceOpen,
}: {
  messages: AskMessage[];
  draftKey: string;
  cancel?: (id: string) => Promise<void>;
  focus: () => void;
  voiceOpen?: boolean;
}) {
  const [editing, setEditing] = React.useState(false);
  const busy = React.useRef(false);
  const edit = async (id: string) => {
    if (!cancel || busy.current) return;
    const account = useComputerDraftStore.getState().account;
    const assertDraftAvailable = () => {
      const store = useComputerDraftStore.getState();
      if (!account || store.account !== account || !store.hydrated)
        throw new Error('Wait for your drafts to load, then try again.');
      const current = store.drafts[draftKey];
      if (voiceOpen || current?.text || current?.images?.length || current?.codeReply)
        throw new Error('Send or clear your current draft before editing a queued message.');
    };
    assertDraftAvailable();
    busy.current = true;
    setEditing(true);
    try {
      const draft = await takeQueuedDraft({
        id,
        messages,
        assertDraftAvailable,
        validateVideo: validateLocalVideo,
        validateFile: validateLocalDocument,
        readImage: (uri) =>
          FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.Base64 }),
        cancel,
      });
      const store = useComputerDraftStore.getState();
      if (store.account !== account) return;
      store.put(draftKey, { ...draft, restoredAt: Date.now() });
      requestAnimationFrame(focus);
    } finally {
      busy.current = false;
      setEditing(false);
    }
  };
  return { editing, edit };
}
