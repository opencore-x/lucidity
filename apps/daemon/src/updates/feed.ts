export function releaseFeedUrl(url: string): URL {
  const target = new URL(url);
  if (target.protocol !== 'https:' || target.username || target.password || target.hash || target.search)
    throw new Error('Release feed must be a public HTTPS URL without credentials, query or fragment');
  return target;
}

/** Fetch only the bootstrap-configured public feed, without credentials or redirects. */
export async function fetchReleaseCatalog(url: string, options: {
  signal?: AbortSignal; fetch?: typeof fetch;
} = {}): Promise<string> {
  const target = releaseFeedUrl(url);
  const limit = 128 * 1024;
  const signal = options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000);
  signal.throwIfAborted();
  const response = await (options.fetch ?? fetch)(target, { signal, redirect: 'error', credentials: 'omit', headers: { Accept: 'application/json' } });
  if (!response.ok || response.redirected || !response.body || Number(response.headers.get('content-length') ?? 0) > limit) {
    await response.body?.cancel();
    throw new Error('Release feed is unavailable or exceeds the size limit');
  }
  const reader = response.body.getReader(), chunks: Buffer[] = [];
  let bytes = 0;
  try {
    while (true) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > limit) throw new Error('Release feed exceeds the size limit');
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks).toString('utf8');
  } finally { await reader.cancel(); reader.releaseLock(); }
}
