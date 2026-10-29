import { getSharedRoomClient as base } from '../composer-model-preview/mocks';
export {
  catalogs, config, useComputerStore, useComputerAvailability, useRouter,
  MAX_IMAGES, hasClipboardImage, watchClipboardImage, pickFromLibrary,
  takePhoto, pasteImageFromClipboard,
} from '../composer-model-preview/mocks';
let listener: ((action: 'check' | 'stop') => void) | undefined;
export function listen(fn: typeof listener) { listener = fn; return () => { listener = undefined; }; }
export const getSharedRoomClient = () => ({ ...base(),
  async checkProgress() { listener?.('check'); },
  cancel() { listener?.('stop'); },
  availability() { return { canSend: true }; }, hasSubscription() { return true; },
});
