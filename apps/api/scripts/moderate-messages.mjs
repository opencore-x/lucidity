#!/usr/bin/env node
// Explicit operator actions only. Private evidence is printed locally, never logged
// by a scheduled worker or sent to another service.
const [action = 'help', id, ...words] = process.argv.slice(2);
const usage = `Messaging moderation (an allowlisted Lucidity account is required):
  list [open|dismissed|removed|restricted] [before-report-uuid]
  dismiss|remove|restrict REPORT_UUID "review note"
  restore USER_UUID
Set LUCIDITY_API_URL and LUCIDITY_API_TOKEN in the environment.
List prints private report evidence. Do not paste it into public issues or logs.`;
if (action === 'help' || action === '--help') {
  console.log(usage);
} else {
  try {
    if (!process.env.LUCIDITY_API_URL) throw new Error('LUCIDITY_API_URL is required.');
    const base = new URL(process.env.LUCIDITY_API_URL);
    if (base.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(base.hostname))
      throw new Error('Use HTTPS for remote servers.');
    const token = process.env.LUCIDITY_API_TOKEN;
    if (!token) throw new Error('LUCIDITY_API_TOKEN is required.');
    const uuid = value => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value ?? '');
    const root = '/api/messaging-safety/moderation';
    let path; let method = 'GET'; let body;
    if (action === 'list') {
      const status = id ?? 'open';
      if (!['open', 'dismissed', 'removed', 'restricted'].includes(status)) throw new Error('Invalid status.');
      if (words.length > 1 || (words[0] && !uuid(words[0]))) throw new Error('Invalid pagination cursor.');
      path = `${root}/reports?${new URLSearchParams({ status, ...(words[0] ? { before: words[0] } : {}) })}`;
    } else if (['dismiss', 'remove', 'restrict'].includes(action)) {
      const note = words.join(' ').trim();
      if (!uuid(id) || !note || note.length > 2000) throw new Error('Provide a report UUID and a review note (1–2,000 characters).');
      path = `${root}/reports/${id}`; method = 'POST'; body = JSON.stringify({ action, note });
    } else if (action === 'restore' && uuid(id) && words.length === 0) {
      path = `${root}/restrictions/${id}`; method = 'DELETE';
    } else throw new Error(usage);
    const result = await fetch(new URL(path, base), {
      method, body, redirect: 'error', signal: AbortSignal.timeout(15_000),
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    });
    if (!result.ok) throw new Error(`Request failed (${result.status}): ${await result.text()}`);
    console.log(result.status === 204 ? 'Messaging restriction removed.' : JSON.stringify(await result.json(), null, 2));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
