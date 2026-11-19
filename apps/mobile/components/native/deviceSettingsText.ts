import type { AccountDevice } from '@lucidity/shared';
export function deviceStatus(device: AccountDevice) {
  return [device.current && 'This device', device.inControl && 'In control', device.connected ? 'Connected' : 'Offline'].filter(Boolean).join(' · ');
}
export function removalMessage(device: AccountDevice) {
  return 'This disconnects the device and revokes its sign-in. It must sign in again to access Lucidity. Saved conversations and notes are kept.'
    + (device.current ? ' This is the device you are using now.' : '')
    + (device.sharedCredential ? ' This older computer shares an API key. Other integrations using that key will also disconnect.' : '');
}
