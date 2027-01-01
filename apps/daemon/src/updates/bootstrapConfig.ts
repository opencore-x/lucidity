import { readFileSync, statSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { createPublicKey } from 'node:crypto';
import { z } from 'zod';
import { DaemonReleaseSchema, DaemonUpdateChannelSchema } from '@lucidity/shared';
import { releaseFeedUrl } from './feed.js';

const absolutePath = z.string().min(1).refine((value) => isAbsolute(value) && !value.includes('\0'), 'Expected an absolute path');
export const UpdateBootstrapSchema = z.object({
  schema: z.literal(1),
  directory: absolutePath,
  npmCli: absolutePath,
  bundledRuntime: z.object({ directory: absolutePath, manifestSha256: z.string().regex(/^[a-f0-9]{64}$/) }).strict().optional(),
  channel: DaemonUpdateChannelSchema,
  feedUrl: z.string().max(2000).refine((value) => { try { releaseFeedUrl(value); return true; } catch { return false; } }),
  keys: z.record(z.string().min(1).max(100), z.string().max(4096)).refine((keys) => {
    try { return Object.keys(keys).length > 0 && Object.values(keys).every((key) =>
      /^-----BEGIN PUBLIC KEY-----\s/.test(key) && createPublicKey(key).asymmetricKeyType === 'ed25519'); }
    catch { return false; }
  }, 'Expected bootstrap-trusted Ed25519 public keys'),
  release: DaemonReleaseSchema,
  pollSeconds: z.number().int().min(30).max(86400).default(3600),
}).strict();

export type UpdateBootstrap = z.infer<typeof UpdateBootstrapSchema>;

export function readUpdateBootstrapInput(path: string): unknown {
  if (!isAbsolute(path) || statSync(path).size > 64 * 1024) throw new Error('Expected a bounded absolute bootstrap configuration');
  return JSON.parse(readFileSync(path, 'utf8'));
}

export function readUpdateBootstrap(path: string): UpdateBootstrap {
  return UpdateBootstrapSchema.parse(readUpdateBootstrapInput(path));
}
