import type { DesktopBridge } from '../src/protocol';
declare global {
  interface Window {
    lucidityCode: DesktopBridge;
  }
}
export const api = window.lucidityCode;
export function errorText(error: unknown) {
  return (error instanceof Error ? error.message : String(error)).replace(
    /^Error invoking remote method '[^']+': Error: /,
    '',
  );
}
