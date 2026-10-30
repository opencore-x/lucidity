import { getSharedRoomClient as modelClient } from '../composer-model-preview/mocks';
export { useComputerStore, useComputerAvailability } from '../composer-model-preview/mocks';

export const getSharedRoomClient = () => ({
  ...modelClient(),
  availability: () => ({ canSend: true, state: 'ready', title: 'Connected', detail: '' }),
});
