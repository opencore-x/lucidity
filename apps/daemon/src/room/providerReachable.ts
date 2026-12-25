import type { ComputerProvider } from '@lucidity/shared';

/** Any HTTP answer counts. This asks the provider itself, never the Lucidity relay. */
export async function providerReachable(provider: ComputerProvider, url?: string): Promise<boolean> {
  const host = url ?? (provider === 'codex' ? 'https://chatgpt.com' : process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com');
  try {
    await fetch(host, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(5_000) });
    return true;
  } catch {
    return false;
  }
}
