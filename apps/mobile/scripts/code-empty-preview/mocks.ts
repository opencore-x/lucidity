import type { FileUploadCommand, FileUploadReceipt } from '@lucidity/shared';
import { getSharedRoomClient as modelClient } from '../composer-model-preview/mocks';
export { useComputerStore, useComputerAvailability } from '../composer-model-preview/mocks';
export const useComputerUpdates = () => ({ connection: 'offline', remote: null, lastStatus: null });

const uploads = new Map<string, { size: number; offset: number }>();
const client = {
  ...modelClient(),
  snapshot: () => ({ yielded: false }),
  availability: () => ({ canSend: true, state: 'ready', title: 'Connected', detail: '' }),
  async uploadFile(command: FileUploadCommand): Promise<FileUploadReceipt> {
    const { action, fileId } = command;
    if (action === 'start') {
      uploads.set(fileId, { size: command.size, offset: 0 });
      return { fileId, offset: 0, ready: false };
    }
    if (action === 'cancel') {
      uploads.delete(fileId);
      return { fileId, offset: 0, ready: false };
    }
    const upload = uploads.get(fileId);
    if (!upload) throw new Error('Preview upload did not start.');
    if (action === 'chunk') {
      if (command.offset !== upload.offset) throw new Error('Preview upload offset changed.');
      const padding = command.base64.endsWith('==') ? 2 : command.base64.endsWith('=') ? 1 : 0;
      upload.offset += command.base64.length * 3 / 4 - padding;
      if (upload.offset > upload.size) throw new Error('Preview upload exceeded its declared size.');
      return { fileId, offset: upload.offset, ready: false };
    }
    if (upload.offset !== upload.size) throw new Error('Preview upload did not receive every byte.');
    uploads.delete(fileId);
    return { fileId, offset: upload.offset, ready: true };
  },
};
export const getSharedRoomClient = () => client;
