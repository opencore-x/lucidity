import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const stable = /^\d+\.\d+\.\d+$/;
const compare = (a, b) => {
  const left = a.split('.').map(Number), right = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (left[i] !== right[i]) return left[i] - right[i];
  return 0;
};

export function providerDrift(pin, registry) {
  const latest = registry['dist-tags']?.latest;
  if (!stable.test(pin) || !stable.test(latest ?? '') || !registry.versions?.[pin] || !registry.versions?.[latest])
    throw new Error('Registry must contain the exact pin and a stable latest release.');
  const newer = Object.keys(registry.versions).filter(version => stable.test(version)
    && compare(version, pin) > 0 && compare(version, latest) <= 0).sort(compare);
  return { pin, latest, releasesBehind: newer.length, needsReview: newer.length > 2 };
}

export async function checkProviderUpdates() {
  const { dependencies } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  let failed = false;
  const lines = ['Provider SDK freshness (reviewed upgrades only)', ''];
  for (const name of ['@openai/codex', '@anthropic-ai/claude-agent-sdk']) {
    try {
      const response = await fetch(`https://registry.npmjs.org/${encodeURIComponent(name)}`, {
        headers: { Accept: 'application/vnd.npm.install-v1+json' }, signal: AbortSignal.timeout(30_000),
      });
      if (!response.ok) throw new Error(`Registry HTTP ${response.status}`);
      const result = providerDrift(dependencies[name], await response.json());
      const line = `${name}: pinned ${result.pin}, latest ${result.latest}, ${result.releasesBehind} stable releases behind${result.needsReview ? '; upgrade review needed' : ''}.`;
      lines.push(line);
      failed ||= result.needsReview;
    } catch (error) {
      lines.push(`${name}: freshness unknown (${error.message}).`);
      failed = true;
    }
  }
  console.log(lines.join('\n'));
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n\n') + '\n');
  return failed ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  process.exitCode = await checkProviderUpdates();
