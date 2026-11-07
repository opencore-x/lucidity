import { contextBridge, ipcRenderer } from 'electron';
import type { DesktopBridge, HostEvent } from './protocol.js';
const bridge: DesktopBridge = {
  platform: process.platform,
  request: (method, input) => ipcRenderer.invoke('code:request', method, input),
  subscribe: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, message: HostEvent) =>
      listener(message);
    ipcRenderer.on('code:event', handler);
    return () => ipcRenderer.removeListener('code:event', handler);
  },
};
contextBridge.exposeInMainWorld('lucidityCode', bridge);
