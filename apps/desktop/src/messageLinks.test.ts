import assert from 'node:assert/strict';
import { test } from 'node:test';
import { browserLink, resolveMessageLink } from './messageLinks.js';
import { errorText } from './errorText.js';

test('chat file citations resolve within the paired checkout and retain line positions', () => {
  const root = '/Users/developer/project';
  for (const link of ['src/main.ts:12:3', './src/main.ts#L12C3', `${root}/src/main.ts:12:3`, `file://${root}/src/main.ts#L12C3`])
    assert.deepEqual(resolveMessageLink(link, root), { kind: 'file', path: 'src/main.ts', line: 12, column: 3 });
  assert.equal(resolveMessageLink('docs/My%20Report.md', root).kind, 'file');
  assert.deepEqual(resolveMessageLink('C:\\Repo\\src\\main.ts:8', 'c:\\repo'), { kind: 'file', path: 'src/main.ts', line: 8, column: 1 });
  assert.deepEqual(resolveMessageLink('file:///C:/Repo/src/main.ts#L8', 'c:\\repo'), { kind: 'file', path: 'src/main.ts', line: 8, column: 1 });
});

test('file links cannot escape or confuse the active checkout', () => {
  for (const link of ['/etc/passwd', '/repo-other/file.ts', '../secret', '%2e%2e/secret', 'file://other/repo/file.ts'])
    assert.throws(() => resolveMessageLink(link, '/repo'), /outside the current worktree/);
  assert.throws(() => resolveMessageLink('src/main.ts', ''), /connect/);
  assert.throws(() => resolveMessageLink('bad%zz', '/repo'), /not valid/);
  assert.throws(() => resolveMessageLink('src/%00file.ts', '/repo'), /not valid/);
  assert.throws(() => resolveMessageLink('src/main.ts:0', '/repo'), /not valid/);
  assert.throws(() => resolveMessageLink('javascript:alert(1)', '/repo'), /not supported/);
});

test('only credential-free web URLs reach the system browser', () => {
  assert.deepEqual(resolveMessageLink('https://example.com/docs?q=one#two', ''), { kind: 'web', url: 'https://example.com/docs?q=one#two' });
  for (const url of ['/repo/src/main.ts:12', 'https://', undefined]) assert.throws(() => browserLink(url), /not valid/);
  for (const url of ['file:///etc/passwd', 'javascript:alert(1)', 'https://user:pass@example.com'])
    assert.throws(() => browserLink(url), /Only web links/);
});

test('IPC error names do not leak into user notices', () => {
  for (const name of ['Error', 'TypeError', 'RoomRequestTimeoutError'])
    assert.equal(errorText(new Error(`Error invoking remote method 'code:request': ${name}: Helpful message.`)), 'Helpful message.');
  assert.equal(errorText('Keep this message unchanged.'), 'Keep this message unchanged.');
});
