import { execFile } from 'node:child_process';
import { JevDecisionClient, type DecisionClient } from '@lucidity/runtime';

export const GATEWAY_KEYCHAIN_SERVICE = 'Vercel AI Gateway';
export const GATEWAY_KEYCHAIN_ACCOUNT = 'vercel-ai-gateway';

function readKeychain(): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile(
      '/usr/bin/security',
      [
        'find-generic-password',
        '-s',
        GATEWAY_KEYCHAIN_SERVICE,
        '-a',
        GATEWAY_KEYCHAIN_ACCOUNT,
        '-w',
      ],
      { encoding: 'utf8', timeout: 3_000, maxBuffer: 16_384 },
      (error, stdout) => {
        // execFile errors can contain captured secrets. Do not propagate or log them.
        resolve(error ? undefined : stdout.trim() || undefined);
      },
    );
  });
}

export type LocalDecisionClient =
  | {
      ready: true;
      client: DecisionClient;
      credentialSource: 'environment' | 'keychain';
    }
  | { ready: false; reason: 'disabled' | 'missing_credential' };

/** Explicit opt-in. Never changes process.env, stored agent settings, or daemon config. */
export async function createLocalDecisionClient(options: {
  enabled: boolean;
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  readKeychain?: () => Promise<string | undefined>;
}): Promise<LocalDecisionClient> {
  if (!options.enabled) return { ready: false, reason: 'disabled' };
  const env = options.env ?? process.env;
  let key = env.AI_GATEWAY_API_KEY?.trim();
  let credentialSource: 'environment' | 'keychain' = 'environment';
  if (!key && (options.platform ?? process.platform) === 'darwin') {
    key = await (options.readKeychain ?? readKeychain)().catch(() => undefined);
    credentialSource = 'keychain';
  }
  if (!key?.trim() || /[\r\n]/.test(key.trim()))
    return { ready: false, reason: 'missing_credential' };
  return {
    ready: true,
    client: new JevDecisionClient({
      apiKey: key,
      timeoutMs: options.timeoutMs,
    }),
    credentialSource,
  };
}
