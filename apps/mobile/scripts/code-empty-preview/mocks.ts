import { getSharedRoomClient as modelClient } from '../composer-model-preview/mocks';
export { useComputerStore, useComputerAvailability } from '../composer-model-preview/mocks';
export const useComputerUpdates = () => ({ connection: 'offline', remote: null, lastStatus: null });

const client = {
  ...modelClient(),
  snapshot: () => ({ yielded: false }),
  availability: () => ({ canSend: true, state: 'ready', title: 'Connected', detail: '' }),
};
export const getSharedRoomClient = () => client;
