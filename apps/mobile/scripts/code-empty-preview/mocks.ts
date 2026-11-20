import { getSharedRoomClient as modelClient } from '../composer-model-preview/mocks';
export { useComputerStore, useComputerAvailability } from '../composer-model-preview/mocks';
export const useComputerUpdates = () => ({ connection: 'offline', remote: null, lastStatus: null });

const client = {
  ...modelClient(),
  snapshot: () => ({ yielded: false }),
  availability: (feature?: string) => ({ canSend: feature !== 'image-uploads', state: 'ready', title: 'Connected', detail: '' }),
};
export const getSharedRoomClient = () => client;
