import { Directory, File, Paths } from 'expo-file-system';
import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils';
import { ChatAttachmentSchema, type ChatAttachment } from '@lucidity/shared';
import { getSharedRoomClient } from './roomClient';
import { downloadAttachment } from './attachmentDownload';
import { useComputerDraftStore } from '@/stores/computerDraftStore';
import { useComputerStore } from '@/stores/computerStore';
import { ROOM_API_URL } from '@/stores/envStore';

const revoked = new Set<string>();
const pending = new Map<string, Promise<string>>();
const digestText = (text: string) => bytesToHex(sha256(utf8ToBytes(text)));

const accessed = new Map<string, number>();
const CACHE_LIMIT = 512 * 1024 * 1024;
function trimCache() {
  const root = new Directory(Paths.cache, 'chat-attachments');
  if (!root.exists) return;
  const files: File[] = [];
  for (const scope of root.list())
    if (scope instanceof Directory) {
      for (const folder of scope.list())
        if (folder instanceof Directory) {
          for (const file of folder.list())
            if (file instanceof File && file.name !== 'download.part') files.push(file);
        }
    }
  let total = files.reduce((sum, file) => sum + (file.size ?? 0), 0);
  const lastUsed = (file: File) => accessed.get(file.uri) ?? file.modificationTime ?? 0;
  for (const file of files.sort((a, b) => lastUsed(a) - lastUsed(b))) {
    if (total <= CACHE_LIMIT) break;
    if (pending.has(file.uri)) continue;
    total -= file.size ?? 0;
    file.delete();
    accessed.delete(file.uri);
  }
}

/** Private cache, separate from personal Notes. The daemon remains the durable owner. */
export async function cachedChatAttachment(
  attachment: ChatAttachment,
  requestId: string,
  computerId: string,
  progress: (fraction: number) => void
): Promise<string> {
  attachment = ChatAttachmentSchema.parse(attachment);
  const account = useComputerDraftStore.getState().account;
  if (!account || !computerId || !requestId)
    throw new Error('Open this attachment from its original conversation.');

  const directory = new Directory(
    Paths.cache,
    'chat-attachments',
    digestText(JSON.stringify([ROOM_API_URL, account, computerId, requestId])),
    attachment.id
  );
  directory.create({ intermediates: true, idempotent: true });
  const file = new File(directory, attachment.sha256 + '-' + attachment.name);
  const key = file.uri;
  const assertAccount = () => {
    if (account !== useComputerDraftStore.getState().account)
      throw new Error('The signed-in account changed.');
    if (revoked.has(key)) throw new Error('This attachment was deleted.');
  };
  if (attachment.deleted) {
    revoked.add(key);
    if (directory.exists) directory.delete();
    throw new Error('This attachment was deleted.');
  }
  assertAccount();
  const previous = pending.get(key);
  if (previous) {
    const uri = await previous;
    assertAccount();
    return uri;
  }
  const task = (async () => {
    assertAccount();
    if (file.exists && file.size === attachment.size) return file.uri;
    if (file.exists) file.delete();
    const client = getSharedRoomClient();
    const assertActive = () => {
      assertAccount();
      if (
        !client ||
        client !== getSharedRoomClient() ||
        useComputerStore.getState().account !== account ||
        useComputerStore.getState().presence?.computer?.id !== computerId
      )
        throw new Error('Reconnect to the computer that owns this attachment.');
    };
    assertActive();
    const partial = new File(directory, 'download.part');
    partial.create({ overwrite: true });
    const handle = partial.open();
    const hash = sha256.create();
    try {
      await downloadAttachment(attachment, requestId, {
        read: (command) => client!.readAttachment(command),
        write: (bytes) => handle.writeBytes(bytes),
        updateHash: (bytes) => {
          hash.update(bytes);
        },
        digest: () => bytesToHex(hash.digest()),
        assertActive,
        progress,
      });
      handle.close();
      await partial.move(file);
      assertAccount();
      return file.uri;
    } catch (error) {
      try {
        handle.close();
      } catch {
        /* Already closed before a failed move. */
      }
      if (partial.exists) partial.delete();
      if (revoked.has(key) && file.exists) file.delete();
      throw error;
    }
  })();
  pending.set(key, task);
  try {
    const uri = await task;
    accessed.set(uri, Date.now());
    // Cache maintenance must not turn a verified download into a failed attachment.
    try {
      trimCache();
    } catch {
      /* A later open retries cache maintenance. */
    }
    return uri;
  } finally {
    if (pending.get(key) === task) pending.delete(key);
  }
}
