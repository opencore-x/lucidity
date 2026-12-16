import type { FileUploadCommand, FileUploadReceipt, WorkspaceCommand } from '@lucidity/shared';
import { create } from 'zustand';
import { getSharedRoomClient as modelClient, useComputerStore as modelStore } from '../composer-model-preview/mocks';
export { useComputerAvailability } from '../composer-model-preview/mocks';
export const useComputerUpdates = () => ({ connection: 'offline', remote: null, lastStatus: null });

const uploads = new Map<string, { size: number; offset: number }>();
const model = modelClient();
export const useComputerStore = create(() => ({
  ...modelStore.getState(),
  status: 'open',
  presence: {
    ...modelStore.getState().presence, daemonConnected: true, runtime: { features: ['message-replies'] },
  },
}));
export const replyFixtureMessages = [
  { id: 'preview-original-prompt', role: 'user' as const, text: 'Check the retry behavior for the build.' },
  { id: 'preview-original-reply', role: 'lucid' as const, text: 'The build retries once after the connection returns.', state: 'done' as const },
];
const client = {
  ...model,
  snapshot: () => ({ yielded: false }),
  availability: (feature?: string) => ({
    canSend: feature !== 'message-replies' || useComputerStore.getState().presence.runtime.features.includes(feature),
    state: 'ready', title: 'Connected', detail: '',
  }),
  async workspaces(command: WorkspaceCommand) {
    if (command.action !== 'message-source') return model.workspaces(command);
    const original = replyFixtureMessages.find(message => message.id === (command.source?.messageId ?? command.messageId));
    if (!original) return { workers: [], sourceResult: { status: 'unavailable', message: 'This message is no longer available.' } };
    return { workers: [], sourceResult: {
      status: 'available', role: original.role === 'user' ? 'user' : 'assistant', text: original.text,
      source: { version: 1, conversationId: 'preview-main', kind: 'legacy', messageId: original.id, revision: 'a'.repeat(64) },
    } };
  },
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
