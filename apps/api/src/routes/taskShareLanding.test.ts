import assert from 'node:assert/strict';
import test from 'node:test';
import router from './taskShareLanding.js';

const taskId = '01a18632-3af2-7971-99e0-9ef5dc9a5b37';
const commentId = '01a18632-3af2-7971-99e0-9ef5dc9a5b38';

test('task and comment links open their exact app destination without fetching private content', async () => {
  for (const suffix of ['', `?commentId=${commentId}`]) {
    const response = await router.request(`/${taskId}${suffix}`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    assert.equal(response.headers.get('X-Robots-Tag'), 'noindex');
    assert.match(await response.text(), new RegExp(`href="lucidity://task/${taskId}${suffix.replace('?', '\\?')}"`));
  }
});

test('malformed destinations cannot inject markup or redirect elsewhere', async () => {
  for (const path of ['/missing', '/%22%3E%3Cscript%3E', `/${taskId}?commentId=https://example.com`, `/${taskId}?commentId=`]) {
    const response = await router.request(path);
    assert.equal(response.status, 400);
    assert.equal(await response.text(), 'This Lucidity link is invalid.');
  }
});
