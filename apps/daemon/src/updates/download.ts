import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, rename, rm } from 'node:fs/promises';
import { dirname } from 'node:path';
import { DaemonReleaseSchema, type DaemonRelease } from '@lucidity/shared';

/** Download only an authenticated manifest's artifact. Never touch the running installation. */
export async function downloadDaemonRelease(release: DaemonRelease, destination: string, options: {
  assembled?: boolean;
  fetch?: typeof fetch;
  signal?: AbortSignal;
} = {}): Promise<void> {
  DaemonReleaseSchema.parse(release);
  const platform = `${process.platform}-${process.arch}` as DaemonRelease['platforms'][number];
  const artifact = options.assembled ? release.runtimeArchives?.[platform] : release;
  if (!artifact) throw new Error('Release has no complete runtime archive for this platform; npm fallback is disabled');
  const signal = AbortSignal.any([AbortSignal.timeout(10 * 60_000), ...(options.signal ? [options.signal] : [])]);
  signal.throwIfAborted();
  const response = await (options.fetch ?? fetch)(artifact.archiveUrl, { credentials: 'omit', redirect: 'error', signal });
  if (response.status !== 200 || response.redirected || !response.body) {
    await response.body?.cancel();
    throw new Error('Release download did not return the expected archive');
  }
  const length = response.headers.get('content-length');
  if (length !== null && Number(length) !== artifact.bytes) {
    await response.body.cancel();
    throw new Error('Release download size differs from manifest');
  }
  const temporary = `${destination}.${randomUUID()}.partial`;
  const reader = response.body.getReader();
  let file: Awaited<ReturnType<typeof open>> | undefined;
  try {
    await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
    file = await open(temporary, 'wx', 0o600);
    const hash = createHash('sha512');
    let bytes = 0;
    while (true) {
      signal.throwIfAborted();
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > artifact.bytes) throw new Error('Release download exceeds manifest size');
      hash.update(chunk.value);
      await file.writeFile(chunk.value);
    }
    signal.throwIfAborted();
    if (bytes !== artifact.bytes || `sha512-${hash.digest('base64')}` !== artifact.integrity)
      throw new Error('Release archive integrity verification failed');
    await file.sync();
    await file.close();
    file = undefined;
    await rename(temporary, destination);
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
    await file?.close();
    await rm(temporary, { force: true });
  }
}
