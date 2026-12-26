import assert from 'node:assert/strict';
import test from 'node:test';
import { githubRepository, splitCodeReferences, splitTaskReferences, type GitHubRepository } from './codeReferences.js';

const repository: GitHubRepository = { owner: 'acme', repo: 'widgets' };
const found = (text: string, repo: GitHubRepository | null = repository) =>
  splitCodeReferences(text, repo ?? undefined).flatMap(segment => segment.reference ? [segment.reference.kind === 'task'
    ? segment.reference.identifier : segment.reference.url] : []);

test('only a plain github.com repository URL is trusted', () => {
  assert.deepEqual(githubRepository('https://github.com/acme/widgets'), repository);
  assert.deepEqual(githubRepository('https://github.com/acme/widgets/'), repository);
  assert.deepEqual(githubRepository('https://github.com/acme/widgets.git'), repository);
  assert.deepEqual(githubRepository('https://github.com/a-b/next.js'), { owner: 'a-b', repo: 'next.js' });
  for (const url of [undefined, '', 'acme/widgets', 'http://github.com/acme/widgets', 'https://gitlab.com/acme/widgets',
    'https://github.com.evil.test/acme/widgets', 'https://evil.test/github.com/acme/widgets', 'https://user@github.com/acme/widgets',
    'https://github.com:444/acme/widgets', 'https://github.com/acme', 'https://github.com/acme/widgets/issues',
    'https://github.com/acme/widgets?x=1', 'https://github.com/acme/widgets#readme', 'https://github.com/-acme/widgets',
    'https://github.com/acme/..', 'https://github.com/acme/w idgets', 42]) assert.equal(githubRepository(url), undefined, String(url));
});

test('bare and explicit issue references link to GitHub issues, tasks keep their identifiers', () => {
  assert.deepEqual(found('see issue #232 and LUCI-638'), ['https://github.com/acme/widgets/issues/232', 'LUCI-638']);
  assert.deepEqual(found('Fixed in (#12), #13. Also other/tool#7 and #14!'), ['https://github.com/acme/widgets/issues/12',
    'https://github.com/acme/widgets/issues/13', 'https://github.com/other/tool/issues/7', 'https://github.com/acme/widgets/issues/14']);
  const text = 'see issue #232 and LUCI-638';
  assert.equal(splitCodeReferences(text, repository).map(segment => segment.text).join(''), text);
  assert.deepEqual(splitCodeReferences('#232', repository)[0]!.reference,
    { kind: 'issue', owner: 'acme', repo: 'widgets', number: 232, url: 'https://github.com/acme/widgets/issues/232' });
});

test('without a trusted repository only tasks are found', () => {
  assert.deepEqual(found('see issue #232, acme/widgets#3 and LUCI-638', null), ['LUCI-638']);
  assert.deepEqual(splitTaskReferences('#232 LUCI-638').filter(segment => segment.reference).map(segment => segment.text), ['LUCI-638']);
});

test('numbers that are part of something else stay plain', () => {
  for (const text of ['&#232;', 'C#1', 'a#1', '##2', '#0', '#012', '#12a', '#12_b', '#12-3', 'page.html#12', 'https://x.test/#12',
    'path/to/file#L12', 'docs/a/b#3', '@#4', ':#5', 'x:#6', '#12/fix', '#12.5', '#12:3', '#12;x', '#12#3', '#12345678',
    'acme/widgets.git#1', 'acme/..#1', '-acme/widgets#2']) assert.deepEqual(found(text), [], text);
});

test('task standards and paths stay plain', () => {
  for (const text of ['UTF-8', 'SHA-256', 'docs/LUCI-638', 'LUCI-638.ts', '#LUCI-1', 'LUCI-0']) assert.deepEqual(found(text), [], text);
});
