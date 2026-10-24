import test from 'node:test';
import assert from 'node:assert/strict';
import { usageRows, type UsageSection } from './aiUsage';
const now = Date.parse('2026-10-23T12:00:00Z');
const data = { provider: 'codex' as const, status: 'available' as const, sampledAt: new Date(now).toISOString(), windows: [
  { id: 'primary', label: '5 hours', usedPercent: 2, windowMinutes: 300, resetsAt: new Date(now + 10000).toISOString() },
  { id: 'secondary', label: 'Weekly', usedPercent: 45, windowMinutes: 10080, resetsAt: new Date(now + 20000).toISOString() },
] };
const section: UsageSection = { provider: 'codex', data, loading: false, stale: false };
test('weekly windows lead without relabelling other periods', () => {
  const rows = usageRows(section, now);
  assert.deepEqual(rows.map(r => [r.period, r.progress]), [['Weekly', 0.45], ['5 hours', 0.02]]);
});
test('unknown usage is not an empty bar and reset expiration is not zero', () => {
  assert.equal(usageRows({ ...section, data: undefined }, now)[0].progress, null);
  assert.equal(usageRows({ ...section, data: undefined }, now)[0].percentage, '—');
  const expired = usageRows(section, now + 30000)[0];
  assert.equal(expired.progress, null); assert.equal(expired.detail, 'Waiting for the new period');
});
test('cached readings retain their percentage with an explicit timestamp and offline notice', () => {
  const row = usageRows({ ...section, stale: true, notice: 'Computer offline' }, now)[0];
  assert.equal(row.percentage, '45% used');
  assert.match(row.detail, /Computer offline · Updated/);
});
test('partial readings preserve unknown model limits and clamp visual overflow', () => {
  const rows = usageRows({ ...section, data: { ...data, windows: data.windows.map((w, i) => ({ ...w, usedPercent: i ? null : 130 })) } }, now);
  assert.equal(rows[0].progress, null); assert.equal(rows[1].progress, 1);
});
test('small real usage is distinguished from a zero reading', () => {
  const rows = usageRows({ ...section, data: { ...data, windows: data.windows.map(w => ({ ...w, usedPercent: 0.02 })) } }, now);
  assert.equal(rows[0].percentage, '<1% used'); assert.equal(rows[0].progress, 0.0002);
});
