import * as React from 'react';
import { Alert } from 'react-native';
import { randomUUID } from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import type { ChatAttachment } from '@lucidity/shared';
import { cachedChatAttachment } from '@/lib/chatAttachmentCache';
import { playVideo } from '@/lib/playVideo';
import { useComputerDraftStore } from '@/stores/computerDraftStore';
import { useComputerStore } from '@/stores/computerStore';

export type AttachmentScope = { account: string; computerId: string; requestId: string };
type Operation = 'preview' | 'open' | 'save' | 'share';

function currentScope(scope: AttachmentScope) {
  const pairing = useComputerStore.getState();
  return pairing.account === scope.account && useComputerDraftStore.getState().account === scope.account &&
    pairing.presence?.computer?.id === scope.computerId;
}

async function saveToFiles(uri: string, attachment: ChatAttachment, current: () => boolean) {
  let folder: Directory;
  try {
    folder = await Directory.pickDirectoryAsync();
  } catch (error) {
    const code = (error as { code?: string } | null)?.code;
    if (code === 'ERR_FILE_PICKING_CANCELLED' || code === 'ERR_PICKER_CANCELLED') return;
    throw error;
  }
  if (!current()) return;
  // Android's selected folder can be a document-provider URI. Copying into that
  // directory lets the provider resolve the file name instead of joining its URI.
  const staging = new Directory(Paths.cache, `code-export-${randomUUID()}`);
  staging.create();
  try {
    const named = new File(staging, attachment.name);
    await new File(uri).copy(named);
    if (!current()) return;
    await named.copy(folder, { overwrite: false });
    if (current()) Alert.alert('Image saved', attachment.name);
  } finally {
    try {
      if (staging.exists) staging.delete();
    } catch {
      // Cleanup of the private temporary copy must not mask the export result.
    }
  }
}

export function useAttachmentAction(attachment: ChatAttachment, scope: AttachmentScope | undefined) {
  const [busy, setBusy] = React.useState<Operation>();
  const [progress, setProgress] = React.useState(0);
  const [error, setError] = React.useState<string>();
  const mounted = React.useRef<object | undefined>(undefined);
  const pending = React.useRef<object | undefined>(undefined);
  React.useLayoutEffect(() => {
    mounted.current = {};
    return () => { mounted.current = undefined; pending.current = undefined; };
  }, []);

  const run = React.useCallback(async (operation: Operation) => {
    if (pending.current || !scope || !currentScope(scope) || attachment.deleted || !mounted.current) return;
    const owner = mounted.current;
    const task = {};
    pending.current = task;
    const current = () => mounted.current === owner && pending.current === task && currentScope(scope);
    setBusy(operation);
    setProgress(0);
    setError(undefined);
    try {
      const uri = await cachedChatAttachment(attachment, scope.requestId, scope.computerId, fraction => {
        if (current()) setProgress(fraction);
      });
      if (!current()) return;
      if (operation === 'preview') return uri;
      if (operation === 'save') await saveToFiles(uri, attachment, current);
      else if (operation === 'open' && attachment.mediaType.startsWith('video/')) playVideo(uri);
      else {
        const available = await Sharing.isAvailableAsync();
        if (!current()) return;
        if (!available) throw new Error('Sharing is unavailable on this device.');
        await Sharing.shareAsync(uri, { mimeType: attachment.mediaType });
      }
    } catch (failure) {
      if (current()) {
        const detail = failure instanceof Error ? failure.message : 'Try again when your computer is connected.';
        if (operation === 'preview') setError(detail);
        else Alert.alert(operation === 'save' ? 'Could not save image'
          : operation === 'share' ? 'Could not share attachment' : 'Attachment unavailable', detail);
      }
    } finally {
      if (pending.current === task) {
        pending.current = undefined;
        if (currentScope(scope) && mounted.current === owner) setBusy(undefined);
      }
    }
  }, [attachment, scope]);

  return { busy, progress, error, run };
}
