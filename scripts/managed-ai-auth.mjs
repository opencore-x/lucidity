/** Prepare only the authentication needed by an explicitly opted-in fixture. */
export function acceptanceCredentials(provider, raw, now = Date.now()) {
  if (provider === 'codex') return raw;
  if (provider !== 'claude') throw Error('Unsupported acceptance provider');
  let source;
  try { source = JSON.parse(raw); }
  catch { throw Error('Claude acceptance credentials are not valid JSON'); }
  const oauth = source?.claudeAiOauth;
  if (!oauth || typeof oauth.accessToken !== 'string' || !oauth.accessToken
    || !Number.isFinite(oauth.expiresAt) || oauth.expiresAt <= now + 30 * 60_000)
    throw Error('Claude acceptance needs a subscription access token valid for at least 30 more minutes. Refresh the original Claude login before retrying; no fixture was created.');
  // Never rotate a copied refresh token and leave the original login stale.
  // Retain the subscription metadata the SDK uses, without other credentials.
  const isolated = { ...oauth };
  delete isolated.refreshToken;
  return JSON.stringify({ claudeAiOauth: isolated });
}
