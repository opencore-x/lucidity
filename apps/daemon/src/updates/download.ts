import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, rename, rm, type FileHandle } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { DaemonReleaseSchema, type DaemonRelease, type DaemonRuntimeArchive } from '@lucidity/shared';

export const RUNTIME_DOWNLOAD_TIMEOUT_MS = 30 * 60_000;
const MAX_ATTEMPTS = 4;
const active = new Set<string>();

class Interrupted extends Error {}

function networkFailure(error: unknown): never {
  // Node fetch reports a refused redirect as a network error.
  const cause = error instanceof Error ? error.cause : undefined;
  if (cause instanceof Error && /redirect/i.test(cause.message)) throw error;
  throw new Interrupted('Release download interrupted', { cause: error });
}

function validateResponse(response: Response, offset: number, total: number): number {
  if (response.redirected) throw new Error('Unexpected release download redirect');
  if ([408, 429, 500, 502, 503, 504].includes(response.status))
    throw new Interrupted(`Release download returned HTTP ${response.status}`);
  if (response.status !== 200 && response.status !== 206)
    throw new Error('Release download did not return the expected archive');
  const encoding = response.headers.get('content-encoding');
  if (encoding !== null && encoding.toLowerCase() !== 'identity')
    throw new Error('Unexpected release download encoding');

  const range = response.headers.get('content-range');
  if (response.status === 206) {
    if (!offset || range?.toLowerCase() !== `bytes ${offset}-${total - 1}/${total}`)
      throw new Error('Invalid release download range');
  } else {
    if (range !== null) throw new Error('Unexpected release download range');
    offset = 0; // A server may ignore Range and return the complete archive.
  }
  const length = response.headers.get('content-length');
  if (length !== null && (!/^\d+$/.test(length) || Number(length) !== total - offset))
    throw new Error('Release download size differs from manifest');
  return offset;
}

/** Only this invocation's private file can supply a prefix. Count completed writes,
 * never advertised bytes or a caller-supplied offset. */
async function transfer(file: FileHandle, artifact: DaemonRuntimeArchive, request: typeof fetch,
  deadline: AbortSignal, idleTimeoutMs: number) {
  const { size } = await file.stat();
  const offset = size < artifact.bytes ? size : 0;
  const headers = new Headers({ 'Accept-Encoding': 'identity' });
  if (offset) headers.set('Range', `bytes=${offset}-`);
  const stall = new AbortController();
  const signal = AbortSignal.any([deadline, stall.signal]);
  const timer = setTimeout(() => stall.abort(new Interrupted('Release download stalled')), idleTimeoutMs);
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  const cancel = () => { void reader?.cancel().catch(() => {}); };
  try {
    signal.throwIfAborted();
    const response = await request(artifact.archiveUrl, { credentials: 'omit', redirect: 'error', signal, headers })
      .catch(networkFailure);
    reader = response.body?.getReader();
    signal.throwIfAborted();
    let position = validateResponse(response, offset, artifact.bytes);
    if (!reader) throw new Error('Release download has no body');
    signal.addEventListener('abort', cancel, { once: true });
    if (!position && size) await file.truncate(0);
    while (true) {
      signal.throwIfAborted();
      const chunk = await reader.read().catch(networkFailure);
      signal.throwIfAborted();
      if (chunk.done) break;
      const data = chunk.value;
      if (position + data.byteLength > artifact.bytes) throw new Error('Release download exceeds manifest size');
      for (let start = 0; start < data.byteLength;) {
        signal.throwIfAborted();
        const { bytesWritten } = await file.write(data, start, data.byteLength - start, position);
        if (!bytesWritten) throw new Error('Could not write release download');
        position += bytesWritten;
        start += bytesWritten;
        timer.refresh();
      }
    }
    if (position !== artifact.bytes) throw new Interrupted('Release download ended before the signed size');
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', cancel);
    cancel();
    reader?.releaseLock();
  }
}

async function downloadVerified(file: FileHandle, artifact: DaemonRuntimeArchive, request: typeof fetch,
  signal: AbortSignal, idleTimeoutMs: number) {
  for (let attempt = 1; ; attempt++) {
    try {
      await transfer(file, artifact, request, signal, idleTimeoutMs);
      break;
    } catch (error) {
      signal.throwIfAborted();
      if (!(error instanceof Interrupted) || attempt >= MAX_ATTEMPTS) throw error;
      await delay(250 * 2 ** (attempt - 1), undefined, { signal });
    }
  }

  // Verify the actual joined file, including any retained prefix, before publication.
  const hash = createHash('sha512');
  let bytes = 0;
  for await (const chunk of file.createReadStream({ start: 0, autoClose: false, signal })) {
    bytes += chunk.length;
    hash.update(chunk);
  }
  signal.throwIfAborted();
  if (bytes !== artifact.bytes || `sha512-${hash.digest('base64')}` !== artifact.integrity)
    throw new Error('Release archive integrity verification failed');
  await file.sync();
}

/** Download only an authenticated manifest's artifact. Never touch the running installation. */
export async function downloadDaemonRelease(release: DaemonRelease, destination: string, options: {
  assembled?: boolean;
  fetch?: typeof fetch;
  signal?: AbortSignal;
  idleTimeoutMs?: number;
} = {}): Promise<void> {
  const parsed = DaemonReleaseSchema.parse(release);
  const platform = `${process.platform}-${process.arch}` as DaemonRelease['platforms'][number];
  const artifact = options.assembled ? parsed.runtimeArchives?.[platform] : parsed;
  if (!artifact) throw new Error('Release has no complete runtime archive for this platform; npm fallback is disabled');
  const timeout = AbortSignal.timeout(options.assembled ? RUNTIME_DOWNLOAD_TIMEOUT_MS : 10 * 60_000);
  const signal = options.signal ? AbortSignal.any([timeout, options.signal]) : timeout;
  signal.throwIfAborted();

  // InstallationStore serializes installers across processes. Reject overlapping
  // requests for the same destination in this process as well.
  const path = resolve(destination);
  const key = process.platform === 'win32' ? path.toLowerCase() : path;
  if (active.has(key)) throw new Error('Release download already in progress');
  const temporary = `${path}.${randomUUID()}.partial`;
  active.add(key);
  try {
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    const file = await open(temporary, 'wx+', 0o600);
    try {
      await downloadVerified(file, artifact, options.fetch ?? fetch, signal, options.idleTimeoutMs ?? 60_000)
        .finally(() => file.close());
      signal.throwIfAborted();
      await rename(temporary, path);
    } catch (error) {
      await rm(temporary, { force: true });
      signal.throwIfAborted();
      throw error;
    }
  } finally {
    active.delete(key);
  }
}
