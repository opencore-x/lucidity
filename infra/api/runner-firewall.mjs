import { isIP } from 'node:net';
import { existsSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export function sshRule(ip) {
  if (isIP(ip) !== 4) throw new Error('Expected the runner IPv4 address');
  return { protocol: 'tcp', ports: '22', sources: { addresses: [`${ip}/32`] } };
}

export async function runnerFirewall(action, { token, firewallId, stateFile, fetchImpl = fetch }) {
  if (action === 'close' && !existsSync(stateFile)) return;
  if (!token || !/^[a-f0-9-]{36}$/.test(firewallId)) throw new Error('Missing DigitalOcean firewall configuration');
  const request = async (method, suffix = '', body) => {
    const response = await fetchImpl(`https://api.digitalocean.com/v2/firewalls/${firewallId}${suffix}`, {
      method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error(`DigitalOcean firewall ${method} failed (${response.status})`);
    return method === 'GET' ? response.json() : undefined;
  };
  const contains = async rule => (await request('GET')).firewall.inbound_rules.some(existing =>
    existing.protocol === 'tcp' && existing.ports === '22' && existing.sources.addresses?.includes(rule.sources.addresses[0]));
  if (action === 'open') {
    if (existsSync(stateFile)) throw new Error('Firewall state already exists; clean it up first');
    const response = await fetchImpl('https://api.ipify.org', { signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new Error('Could not determine runner IP');
    const rule = sshRule((await response.text()).trim());
    const owned = !(await contains(rule));
    // Save before POST so cleanup can handle a response lost after a successful mutation.
    writeFileSync(stateFile, JSON.stringify({ firewallId, rule, owned }), { mode: 0o600 });
    if (owned) await request('POST', '/rules', { inbound_rules: [rule] });
    console.log(`Runner SSH access: ${rule.sources.addresses[0]} (${owned ? 'temporary' : 'existing'})`);
  } else if (action === 'close') {
    const state = JSON.parse(readFileSync(stateFile, 'utf8'));
    if (state.firewallId !== firewallId) throw new Error('Firewall cleanup target changed');
    const rule = sshRule(state.rule.sources.addresses[0].replace(/\/32$/, ''));
    if (state.owned && await contains(rule)) await request('DELETE', '/rules', { inbound_rules: [rule] });
    unlinkSync(stateFile);
  } else throw new Error('Use open or close');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await runnerFirewall(process.argv[2], {
    token: process.env.DIGITALOCEAN_API_TOKEN, firewallId: process.env.API_FIREWALL_ID,
    stateFile: `${process.env.RUNNER_TEMP}/lucidity-api-firewall.json`,
  });
}
