import type { AccountDevice, AccountDeviceGroup } from '@lucidity/shared';
export function deviceStatus(device: AccountDevice) {
  return [device.current && 'This device', device.inControl && 'In control', device.connected ? 'Connected' : 'Offline'].filter(Boolean).join(' · ');
}
export function groupStatus(group: AccountDeviceGroup) {
  const { devices } = group;
  return [`${devices.length} sign-ins`, devices.some(device => device.current) && 'This device',
    devices.some(device => device.inControl) && 'In control', devices.some(device => device.connected) ? 'Connected' : 'Offline',
    group.pending && 'New sign-in', group.sharedInstallationId && 'Shared installation ID'].filter(Boolean).join(' · ');
}
export function removalMessage(device: AccountDevice) {
  return 'This revokes the selected sign-in and disconnects its session. Other sign-ins keep their access. Saved conversations and notes are kept.'
    + (device.current ? ' This is the device you are using now.' : '')
    + (device.sharedCredential ? ' This older computer shares an API key. Other integrations using that key will also disconnect.' : '');
}
