import type { DesktopBridge } from '../src/protocol';
import { sharedSubscription } from '../src/sharedSubscription';
import { wholeSnapshots } from '../src/snapshotPush';
declare global {
  interface Window {
    lucidityCode: DesktopBridge;
  }
}
const bridge = window.lucidityCode;
// contextBridge copies each callback's arguments. Keep one bridge subscription
// so preloaded histories are copied once per event, not once per UI consumer.
export const api: DesktopBridge = bridge && {
  platform: bridge.platform,
  request: bridge.request,
  subscribe: sharedSubscription(wholeSnapshots(bridge.subscribe, () => bridge.request('resendSnapshot', undefined)),
    error => window.reportError(error)),
};
export { errorText } from '../src/errorText';
