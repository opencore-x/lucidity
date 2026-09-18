import * as React from 'react';
import { Alert } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { notesBackend, type NotesBackend, type VaultFile } from '@/lib/notes';

/** Read before confirmation so a delayed confirmation cannot delete a newer
 * revision or a file in a different iCloud session. Never delete optimistically. */
export function useNoteDeletion(
  onDeleted?: (file: VaultFile) => void,
  backend: Pick<NotesBackend, 'read' | 'remove' | 'storage'> = notesBackend
) {
  const queryClient = useQueryClient();
  const [deletingPath, setDeletingPath] = React.useState<string>();
  const pending = React.useRef(false);
  const mounted = React.useRef(true);
  React.useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  function finish() {
    pending.current = false;
    if (mounted.current) setDeletingPath(undefined);
  }

  function fail(error: unknown) {
    if (!mounted.current) return;
    const code = (error as { code?: string })?.code;
    const message =
      code === 'ERR_VAULT_CHANGED' || code === 'ERR_VAULT_CONFLICT'
        ? 'The note or your iCloud account changed. Reopen the note before deleting it.'
        : error instanceof Error
          ? error.message
          : 'Please try again.';
    Alert.alert('Could not delete note', message);
  }

  async function requestDelete(file: VaultFile) {
    if (pending.current || file.kind !== 'note') return;
    pending.current = true;
    setDeletingPath(file.path);
    try {
      const note = await backend.read(file.path);
      if (!note.revision) throw new Error('Reopen this note before deleting it.');
      if (!mounted.current) {
        finish();
        return;
      }
      const revision = note.revision;
      Alert.alert(
        'Delete note?',
        backend.storage === 'icloud'
          ? `“${file.path}” will be deleted from your iCloud vault and other synced devices. Its folder and attachments will stay.`
          : `“${file.path}” will be deleted from this device. This cannot be undone.`,
        [
          { text: 'Cancel', style: 'cancel', onPress: finish },
          {
            text: 'Delete',
            style: 'destructive',
            onPress: () => {
              if (!mounted.current) {
                finish();
                return;
              }
              void backend
                .remove(file.path, revision)
                .then(() => {
                  if (mounted.current) onDeleted?.(file);
                  return queryClient.invalidateQueries({ queryKey: ['notes'] });
                })
                .catch(fail)
                .finally(finish);
            },
          },
        ],
        { cancelable: false }
      );
    } catch (error) {
      fail(error);
      finish();
    }
  }

  return { deletingPath, requestDelete };
}
