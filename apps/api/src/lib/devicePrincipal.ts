import { createHash } from 'node:crypto';
import type { Context } from 'hono';
import { getAuth } from '@hono/clerk-auth';

export type DevicePrincipal = { principal: string; authKind: 'credential' | 'api-key' | 'clerk'; sessionId?: string; legacy: boolean };
export function devicePrincipal(c: Context): DevicePrincipal | undefined {
  const key = c.req.header('Authorization')?.replace(/^Bearer /, '');
  const hash = (text: string) => createHash('sha256').update(text).digest('hex');
  if (key?.startsWith('luc_') && !key.startsWith('luc_qc_') && !key.startsWith('luc_wc_'))
    return { principal: hash(key), authKind: key.startsWith('luc_pc_') ? 'credential' : 'api-key', legacy: false };
  const auth = getAuth(c);
  if (!auth?.userId || !auth.sessionId || !auth.sessionClaims?.iss) return;
  return { principal: hash(`${auth.sessionClaims.iss}:${auth.sessionId}`), authKind: 'clerk', sessionId: auth.sessionId, legacy: !!c.get('legacyClerkAuth') };
}
