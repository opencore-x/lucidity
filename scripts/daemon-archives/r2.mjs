// The few R2 S3 API calls release tooling needs. Wrangler stops at 315 MB and runtime
// archives are larger. Errors carry only the status and S3 code, never request headers.
import { createHash, createHmac } from 'node:crypto';
import { open } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';

const ATTEMPTS = 5;
const RETRY = new Set([408, 429, 500, 502, 503, 504]);
export const PART_BYTES = 16 * 1024 * 1024;

const sha256 = data => createHash('sha256').update(data).digest('hex');
const md5 = data => createHash('md5').update(data).digest('base64');
const hmac = (key, data) => createHmac('sha256', key).update(data).digest();
const encode = value => encodeURIComponent(value).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
const queryString = query => Object.entries(query).map(([key, value]) => `${encode(key)}=${encode(value)}`).sort().join('&');

/** AWS Signature Version 4 for one S3 request. Returns the headers to send. */
export function signRequest({ method, url, headers = {}, payload = '', accessKeyId, secretAccessKey, region = 'auto', now = new Date() }) {
  const stamp = now.toISOString().replace(/[-:]|\.\d{3}/g, ''), day = stamp.slice(0, 8);
  const all = Object.fromEntries(Object.entries({ ...headers, host: url.host, 'x-amz-content-sha256': sha256(payload), 'x-amz-date': stamp })
    .map(([key, value]) => [key.toLowerCase(), String(value).trim()]));
  const names = Object.keys(all).sort();
  const canonical = [method, url.pathname, url.search.slice(1), names.map(name => `${name}:${all[name]}\n`).join(''),
    names.join(';'), all['x-amz-content-sha256']].join('\n');
  const scope = `${day}/${region}/s3/aws4_request`;
  const key = ['aws4_request', 's3', region, day].reduceRight((secret, part) => hmac(secret, part), 'AWS4' + secretAccessKey);
  const signature = hmac(key, ['AWS4-HMAC-SHA256', stamp, scope, sha256(canonical)].join('\n')).toString('hex');
  delete all.host; // fetch sets it from the URL
  return { ...all, authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope},SignedHeaders=${names.join(';')},Signature=${signature}` };
}

const xmlText = (xml, tag) => new RegExp(`<${tag}>([^<]*)</${tag}>`).exec(xml)?.[1]
  .replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

export function r2Client({ accountId, bucket, accessKeyId, secretAccessKey,
  endpoint = `https://${accountId}.r2.cloudflarestorage.com`, fetch = globalThis.fetch, wait = sleep, partBytes = PART_BYTES }) {
  async function send(method, key, { query = {}, body = Buffer.alloc(0), headers = {} } = {}) {
    const url = new URL(`${endpoint}/${bucket}${key ? '/' + key.split('/').map(encode).join('/') : ''}`);
    url.search = queryString(query);
    for (let attempt = 1; ; attempt++) {
      try {
        const response = await fetch(url, { method, redirect: 'error', signal: AbortSignal.timeout(10 * 60_000),
          headers: signRequest({ method, url, headers, payload: body, accessKeyId, secretAccessKey }),
          ...(body.length ? { body } : {}) });
        const text = method === 'HEAD' ? '' : await response.text();
        if (!RETRY.has(response.status) || attempt >= ATTEMPTS) return { status: response.status, headers: response.headers, text };
      } catch (error) {
        if (attempt >= ATTEMPTS) throw Error(`R2 ${method} ${key ?? 'bucket'} failed: ${error.cause?.code ?? error.name}`);
      }
      await wait(2000 * attempt);
    }
  }

  const failure = (method, key, response) =>
    Error(`R2 ${method} ${key ?? 'bucket'}: HTTP ${response.status} ${xmlText(response.text, 'Code') ?? ''}`.trim());

  return {
    async head(key) {
      const response = await send('HEAD', key);
      if (response.status === 404) return null;
      if (response.status !== 200) throw failure('HEAD', key, response);
      return { bytes: Number(response.headers.get('content-length')),
        sha512: response.headers.get('x-amz-meta-sha512') ?? undefined };
    },

    async list() {
      const objects = [];
      let token;
      do {
        const response = await send('GET', null, { query: { 'list-type': '2', ...(token ? { 'continuation-token': token } : {}) } });
        if (response.status !== 200) throw failure('LIST', null, response);
        for (const [, item] of response.text.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g))
          objects.push({ key: xmlText(item, 'Key'), bytes: Number(xmlText(item, 'Size')) });
        token = xmlText(response.text, 'IsTruncated') === 'true' ? xmlText(response.text, 'NextContinuationToken') : undefined;
      } while (token);
      return objects;
    },

    /** Multipart, so a dropped connection costs one part. R2 rejects a part whose
     * Content-MD5 differs, and If-None-Match makes completion fail instead of replacing
     * an object. R2 cannot check SHA-512, so the declared one is only recorded. */
    async upload(key, path, bytes, sha512) {
      const created = await send('POST', key, { query: { uploads: '' },
        headers: { 'content-type': 'application/gzip', 'cache-control': 'public, max-age=31536000, immutable',
          'x-amz-meta-sha512': sha512 } });
      const uploadId = created.status === 200 && xmlText(created.text, 'UploadId');
      if (!uploadId) throw failure('POST', key, created);
      let completed = false;
      const file = await open(path, 'r');
      try {
        const parts = [];
        for (let offset = 0, number = 1; offset < bytes; offset += partBytes, number++) {
          const body = Buffer.alloc(Math.min(partBytes, bytes - offset));
          const { bytesRead } = await file.read(body, 0, body.length, offset);
          if (bytesRead !== body.length) throw Error(`Could not read ${path}`);
          const sent = await send('PUT', key, { query: { partNumber: String(number), uploadId }, body,
            headers: { 'content-md5': md5(body) } });
          const etag = sent.headers.get('etag');
          if (sent.status !== 200 || !etag) throw failure('PUT', key, sent);
          parts.push(`<Part><PartNumber>${number}</PartNumber><ETag>${etag}</ETag></Part>`);
        }
        const done = await send('POST', key, { query: { uploadId }, headers: { 'if-none-match': '*' },
          body: Buffer.from(`<CompleteMultipartUpload>${parts.join('')}</CompleteMultipartUpload>`) });
        if (done.status !== 200 || done.text.includes('<Error>')) throw failure('POST', key, done);
        completed = true;
      } finally {
        await file.close();
        // Discards only this run's unfinished parts.
        if (!completed) await send('DELETE', key, { query: { uploadId } }).catch(() => {});
      }
    },

    async remove(key) {
      const response = await send('DELETE', key);
      if (response.status !== 204 && response.status !== 200) throw failure('DELETE', key, response);
    },
  };
}

/** Null when no R2 setting is present, so a dry run works without a key. */
export function r2FromEnv(env = process.env) {
  const names = ['R2_ACCOUNT_ID', 'R2_BUCKET', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY'];
  const missing = names.filter(name => !env[name]);
  if (missing.length === names.length) return null;
  if (missing.length) throw Error(`Missing ${missing.join(', ')}`);
  if (!/^[0-9a-f]{32}$/.test(env.R2_ACCOUNT_ID) || !/^[a-z0-9-]{3,63}$/.test(env.R2_BUCKET))
    throw Error('R2_ACCOUNT_ID or R2_BUCKET is malformed');
  return r2Client({ accountId: env.R2_ACCOUNT_ID, bucket: env.R2_BUCKET,
    accessKeyId: env.R2_ACCESS_KEY_ID, secretAccessKey: env.R2_SECRET_ACCESS_KEY });
}
