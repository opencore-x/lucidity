/** A broken optional provider must not take down tasks, Watch, or the room. */
export function smartCaptureConfig(env: NodeJS.ProcessEnv = process.env) {
  if (env.JEV_CAPTURE_ENABLED !== 'true') return { enabled: false as const, reason: 'disabled' };
  const apiKey = env.AI_GATEWAY_API_KEY?.trim();
  const dailyLimit = Number(env.JEV_CAPTURE_DAILY_LIMIT);
  if (!apiKey || /[\r\n]/.test(apiKey) || !Number.isInteger(dailyLimit) || dailyLimit < 1 || dailyLimit > 1_000_000)
    return { enabled: false as const, reason: 'invalid_configuration' };
  // The developer's root .env may point at a shared Neon database. Never start a
  // second paid worker there merely because a local developer enabled the flag.
  let localDatabase = false;
  try { localDatabase = ['localhost', '127.0.0.1', '[::1]'].includes(new URL(env.DATABASE_URL ?? '').hostname); } catch { /* invalid URL */ }
  if (!localDatabase && env.RENDER !== 'true' && env.JEV_CAPTURE_ALLOW_REMOTE_DATABASE !== 'true')
    return { enabled: false as const, reason: 'remote_database_requires_opt_in' };
  return { enabled: true as const, apiKey, dailyLimit };
}
