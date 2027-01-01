import { Buffer } from 'node:buffer';
import { timingSafeEqual } from 'node:crypto';
import { catalogPath, limit, sha256, verifyActivation } from './activate-internal-catalog.mjs';

const key = 'internal.json';
const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
const failure = status => new Response(null, { status, headers });

async function read(object) {
  if (!object || object.size > limit) throw Error('Missing or oversized catalog');
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await object.arrayBuffer());
}

export async function activate(bucket, request) {
  const current = await bucket.get(key);
  const installed = await read(current);
  verifyActivation({ ...request, installed });
  const { expected, raw } = request;
  if (installed !== raw) {
    const backup = 'backups/' + expected + '.json';
    const saved = await bucket.put(backup, installed, { onlyIf: new Headers({ 'If-None-Match': '*' }) });
    if (!saved && await read(await bucket.get(backup)) !== installed) throw Error('Backup mismatch');
    const written = await bucket.put(key, raw, { onlyIf: { etagMatches: current.etag } });
    if (!written) throw Error('Concurrent catalog update');
  }
  return sha256(raw);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.protocol !== 'https:' || url.search) return failure(400);
    if (url.pathname === catalogPath && ['GET', 'HEAD'].includes(request.method)) {
      try {
        const body = await read(await env.CATALOG.get(key));
        return new Response(request.method === 'HEAD' ? null : body, {
          headers: { ...headers, 'Content-Type': 'application/json', 'X-Lucidity-Catalog': 'r2-v1' },
        });
      } catch { return failure(503); }
    }
    if (url.pathname !== '/activate' || request.method !== 'POST') return failure(404);
    const token = env.CATALOG_WRITE_TOKEN;
    if (!/^[a-f0-9]{64}$/.test(token ?? '')) return failure(503);
    const auth = Buffer.from(request.headers.get('Authorization') ?? '');
    const expectedAuth = Buffer.from('Bearer ' + token);
    if (auth.length !== expectedAuth.length || !timingSafeEqual(auth, expectedAuth)) return failure(403);
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of request.body) {
        size += chunk.byteLength;
        if (size > limit * 2) return failure(413);
        chunks.push(chunk);
      }
      const { raw, expected } = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const digest = await activate(env.CATALOG, { raw, expected, keys: JSON.parse(env.CATALOG_PUBLIC_KEYS) });
      return new Response(digest, { headers });
    } catch { return failure(409); }
  },
};
