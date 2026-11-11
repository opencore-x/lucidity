/** Development assets retain the app origin used by saved drafts and IPC. */
export function developmentOrigin(packaged: boolean, value?: string): string | undefined {
  if (packaged || !value) return undefined;
  const url = new URL(value);
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port ||
      url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Desktop development server must use a loopback HTTP origin.');
  }
  return url.origin;
}
