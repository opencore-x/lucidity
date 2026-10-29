import { createPrivateKey, sign } from 'node:crypto';
import { connect } from 'node:http2';

export type ActivityDestination = { appId: string; environment: string; pushToken: string };
export type PushResult = 'sent' | 'expired' | 'retry';
type Config = { keyId: string; teamId: string; privateKey: string };
export function apnsConfig(): Config | null {
  const { LIVE_ACTIVITY_APNS_KEY_ID: keyId, LIVE_ACTIVITY_APNS_TEAM_ID: teamId,
    LIVE_ACTIVITY_APNS_PRIVATE_KEY: privateKey } = process.env;
  return keyId && teamId && privateKey && process.env.LIVE_ACTIVITIES_ENABLED === 'true'
    ? { keyId, teamId, privateKey: privateKey.replaceAll('\\n', '\n') } : null;
}

export function apnsAuthorization(config: Config, now = Date.now()): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const body = `${encode({ alg: 'ES256', kid: config.keyId })}.${encode({ iss: config.teamId, iat: Math.floor(now / 1000) })}`;
  return `${body}.${sign('sha256', Buffer.from(body), { key: createPrivateKey(config.privateKey),
    dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
}

let cached: { config: Config; token: string; issuedAt: number } | undefined;
function providerToken(config: Config) {
  const now = Date.now();
  if (!cached || now - cached.issuedAt >= 50 * 60_000 || now < cached.issuedAt
    || cached.config.keyId !== config.keyId || cached.config.teamId !== config.teamId || cached.config.privateKey !== config.privateKey)
    cached = { config, token: apnsAuthorization(config, now), issuedAt: now };
  return cached.token;
}

export function activityPushHeaders(destination: ActivityDestination, authorization: string, timestamp: number) {
  return { ':method': 'POST', ':path': `/3/device/${destination.pushToken}`, authorization: `bearer ${authorization}`,
    'apns-push-type': 'liveactivity', 'apns-topic': `${destination.appId}.push-type.liveactivity`,
    'apns-priority': '5', 'apns-expiration': String(timestamp + 180), 'content-type': 'application/json' };
}

/** HTTP/2 is required by APNs; ordinary Expo notification tokens cannot be used here. */
export async function sendActivityPush(destination: ActivityDestination, payload: unknown): Promise<PushResult> {
  const config = apnsConfig();
  if (!config) return 'retry';
  const data = JSON.stringify(payload);
  if (Buffer.byteLength(data) > 4096) throw new Error('Live Activity payload exceeds its budget');
  const authorization = providerToken(config);
  const origin = destination.environment === 'sandbox' ? 'https://api.sandbox.push.apple.com' : 'https://api.push.apple.com';
  return new Promise((resolve) => {
    const client = connect(origin);
    let settled = false;
    const finish = (result: PushResult) => {
      if (settled) return; settled = true; clearTimeout(timer); client.destroy(); resolve(result);
    };
    const timer = setTimeout(() => finish('retry'), 8000);
    client.on('error', () => finish('retry'));
    const request = client.request(activityPushHeaders(destination, authorization, Math.floor(Date.now() / 1000)));
    let status = 0, body = '';
    request.on('response', headers => { status = Number(headers[':status']); });
    request.on('data', chunk => { if (body.length < 1024) body += chunk.toString(); });
    request.on('error', () => finish('retry'));
    request.on('end', () => {
      let reason = ''; try { reason = JSON.parse(body).reason; } catch { /* Empty response. */ }
      finish(status === 200 ? 'sent' : status === 410 || (status === 400 && ['BadDeviceToken', 'DeviceTokenNotForTopic'].includes(reason)) ? 'expired' : 'retry');
    });
    request.end(data);
  });
}
