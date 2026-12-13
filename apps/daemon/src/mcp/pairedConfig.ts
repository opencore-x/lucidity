import { readFileSync } from 'node:fs';
import { HOSTED_API_URL } from '@lucidity/shared';

/** Read at server startup so client settings never contain a credential. */
export function pairedMcpEnvironment(
  configPath: string,
): Record<string, string> {
  let config;
  try {
    config = JSON.parse(readFileSync(configPath, 'utf8'));
  } catch {
    throw new Error('Run lucidity setup to connect your account first.');
  }
  if (
    typeof config?.apiKey !== 'string' ||
    !/^luc_[a-zA-Z0-9_]+$/.test(config.apiKey)
  ) {
    throw new Error('Your Lucidity connection is missing. Run lucidity setup.');
  }
  let url: URL;
  try {
    url = new URL(config.apiUrl ?? HOSTED_API_URL);
  } catch {
    throw new Error(
      'Your Lucidity API address is invalid. Check its settings.',
    );
  }
  if (
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash ||
    (url.protocol !== 'https:' &&
      !(
        url.protocol === 'http:' &&
        ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
      ))
  ) {
    throw new Error(
      'Lucidity requires an HTTPS API address or a local development server.',
    );
  }
  return { LUCIDITY_API_KEY: config.apiKey, LUCIDITY_API_URL: url.origin };
}
