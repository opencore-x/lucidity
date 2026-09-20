import type { ExecutorImage } from '@lucidity/runtime';
import { createHash } from 'node:crypto';

export interface VisualReference {
  source: string;
  title: string;
  hash: string;
  image: ExecutorImage;
}
export interface PinterestReferences {
  pins: ReturnType<typeof parsePinterestFeed>;
  images: ExecutorImage[];
  visualReferences?: VisualReference[];
}

const decode = (text: string) =>
  text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#39;/g, "'");
async function bounded(response: Response, max: number): Promise<Buffer> {
  if (!response.ok || !response.body)
    throw new Error(`Pinterest returned HTTP ${response.status}`);
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = response.body.getReader();
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.length;
      if (size > max) throw new Error('Pinterest response is too large');
      chunks.push(part.value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return Buffer.concat(chunks);
}
export function pinterestFeedUrl(board: string): string {
  const url = new URL(board);
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    !/^((www|[a-z]{2})\.)?pinterest\.com$/.test(url.hostname) ||
    !/^\/[\w-]+\/[\w-]+\/?$/.test(url.pathname) ||
    ['search', 'pin', 'ideas', 'today', 'login', 'business'].includes(
      url.pathname.split('/')[1]!,
    )
  )
    throw new Error(
      'Use a full Pinterest board link, such as https://www.pinterest.com/you/your-board/',
    );
  return `https://www.pinterest.com${url.pathname.replace(/\/$/, '')}.rss`;
}
export function parsePinterestFeed(xml: string) {
  return [...xml.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/g)]
    .slice(0, 25)
    .map((match) => {
      const item = match[1]!;
      const title = decode(item.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? '')
        .replace(/<[^>]+>/g, '')
        .slice(0, 500);
      const link = decode(
        item.match(/<link>([\s\S]*?)<\/link>/)?.[1] ?? '',
      ).trim();
      const description = decode(
        item.match(/<description>([\s\S]*?)<\/description>/)?.[1] ?? '',
      );
      const image = description.match(/<img[^>]+src=["']([^"']+)["']/)?.[1];
      return { title, link, image };
    });
}
/** Public-board fallback: a bounded recent sample, never an assertion about the whole board. */
export async function readPinterest(
  board: string,
  signal: AbortSignal,
  request = fetch,
): Promise<PinterestReferences> {
  const feed = await request(pinterestFeedUrl(board), {
    signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
    redirect: 'error',
  });
  const pins = parsePinterestFeed(
    (await bounded(feed, 2_000_000)).toString('utf8'),
  );
  if (!pins.length)
    throw new Error(
      'No public Pinterest references were returned. For a private board, configure a Pinterest connection on your computer.',
    );
  const visualReferences: VisualReference[] = [];
  const seen = new Set<string>();
  let bytes = 0;
  for (const pin of pins) {
    if (
      !/^https:\/\/(?:[a-z]{2}\.|www\.)?pinterest\.com\/pin\/\d+\/?$/.test(
        pin.link,
      )
    )
      continue;
    if (seen.has(pin.link)) continue;
    seen.add(pin.link);
    if (!pin.image) continue;
    try {
      const url = new URL(pin.image);
      if (
        url.protocol !== 'https:' ||
        url.port ||
        !/(^|\.)pinimg\.com$/.test(url.hostname) ||
        url.username ||
        url.password
      )
        continue;
      const response = await request(url, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
        redirect: 'error',
      });
      const mediaType = response.headers.get('content-type')?.split(';')[0];
      if (
        !mediaType ||
        !['image/jpeg', 'image/png', 'image/webp'].includes(mediaType)
      )
        continue;
      const data = await bounded(response, 2_000_000);
      if (bytes + data.length > 24_000_000) continue;
      bytes += data.length;
      visualReferences.push({
        source: pin.link,
        title: pin.title,
        hash: createHash('sha256').update(data).digest('hex'),
        image: { mediaType, dataBase64: data.toString('base64') },
      });
    } catch {
      if (signal.aborted) throw new Error('Reference lookup cancelled');
    }
  }
  return {
    pins,
    images: visualReferences.slice(0, 6).map((ref) => ref.image),
    visualReferences,
  };
}
