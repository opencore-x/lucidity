import { getSharedRoomClient } from '@/lib/roomClient';
import { useComputerStore } from '@/stores/computerStore';

/** True when only paired LAN reads can reach the computer. The room client updates the
 * computer store on every change that matters here. */
export function useReadsOnLanOnly() {
  return useComputerStore(() => !!getSharedRoomClient()?.readsOnLanOnly());
}
