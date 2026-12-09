import { eq, organizations } from '@lucidity/db';
import { db } from './db.js';

/**
 * What an organization's reusable join link points at, or null once it has been
 * reset. `mode` is what following it does: join outright, or queue for an admin.
 */
export async function findOrgByJoinToken(token: string) {
  const [org] = await db
    .select()
    .from(organizations)
    .where(eq(organizations.inviteToken, token));
  if (!org) return null;

  const settings = (org.settings ?? {}) as Record<string, unknown>;
  const mode: 'auto_join' | 'request' =
    settings.linkJoinMode === 'auto_join' ? 'auto_join' : 'request';
  return { org, mode };
}
