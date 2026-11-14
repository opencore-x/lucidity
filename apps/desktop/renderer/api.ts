import type { DesktopBridge } from '../src/protocol';
declare global {
  interface Window {
    lucidityCode: DesktopBridge;
  }
}
export const api = window.lucidityCode;
export { errorText } from '../src/errorText';
