import assert from 'node:assert/strict';
import test from 'node:test';
import { publicHandoffPage } from './publicHandoff.js';

test('invitation names are escaped in the themed body and document title', () => {
  const html = publicHandoffPage({ heading: '<script>alert(1)</script>', detail: 'A & B "Studio"' });
  assert.doesNotMatch(html, /<script>alert/);
  assert.match(html, /<title>&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /A &amp; B &quot;Studio&quot;/);
  assert.doesNotMatch(html, /http-equiv="refresh"/);
});

test('only invitations auto-open; task links retain their explicit app action', () => {
  const data = { heading: 'Continue', detail: 'Opening Lucidity…', deepLink: 'lucidity://invite/example' };
  const invite = publicHandoffPage({ ...data, autoOpen: true });
  assert.match(invite, /http-equiv="refresh" content="0; url=lucidity:\/\/invite\/example"/);
  const task = publicHandoffPage({ ...data, deepLink: 'lucidity://task/example' });
  assert.doesNotMatch(task, /http-equiv="refresh"/);
  assert.match(task, /href="lucidity:\/\/task\/example"/);
});
