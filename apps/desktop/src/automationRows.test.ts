import test from 'node:test';
import assert from 'node:assert/strict';
import type { AutomationJobRow, WebhookRow } from './automations.js';
import { emptyRows, finishRefresh, startRefresh } from './automationRows.js';

const job = { id: 'job', name: 'Daily brief' } as AutomationJobRow;
const rule = { id: 'rule', name: 'Signup alert' } as WebhookRow;

test('a refresh keeps cached rows and only flags loading', () => {
  const loaded = finishRefresh(emptyRows, { items: [job] }, { items: [rule] });
  assert.deepEqual(loaded, { jobs: [job], webhooks: [rule], problems: [], loading: false });
  const refreshing = startRefresh(loaded);
  assert.equal(refreshing.loading, true);
  assert.deepEqual(refreshing.jobs, [job]);
  assert.deepEqual(refreshing.webhooks, [rule]);
});

test('a fresh answer replaces cached rows', () => {
  const loaded = finishRefresh(emptyRows, { items: [job] }, { items: [rule] });
  const next = finishRefresh(startRefresh(loaded), { items: [] }, { items: [rule] });
  assert.deepEqual(next.jobs, []);
  assert.deepEqual(next.webhooks, [rule]);
});

test('a failed refresh keeps the old rows and reports the error once', () => {
  const loaded = finishRefresh(emptyRows, { items: [job] }, { items: [rule] });
  const failed = finishRefresh(startRefresh(loaded), { error: 'Computer offline' }, { error: 'Computer offline' });
  assert.deepEqual(failed.jobs, [job]);
  assert.deepEqual(failed.webhooks, [rule]);
  assert.deepEqual(failed.problems, ['Computer offline']);
  assert.equal(failed.loading, false);
});

test('a first load that fails leaves no rows, so the overlay can show the error rather than an empty list', () => {
  const failed = finishRefresh(startRefresh(emptyRows), { error: 'Offline' }, { items: [rule] });
  assert.equal(failed.jobs, undefined);
  assert.deepEqual(failed.problems, ['Offline']);
});
