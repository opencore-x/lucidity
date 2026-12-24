import assert from 'node:assert/strict';
import test from 'node:test';
import MarkdownIt from 'markdown-it';
import { codeTaskLink } from './codeTaskLinks';
import { linkInlineReferences, linkTokenReferences, type CodeReferenceOptions } from './codeReferences';

const repository = { owner: 'acme', repo: 'widgets' };
const all: CodeReferenceOptions = { repository, tasks: true };
const link = (text: string, options = all) => linkInlineReferences(text, options);
const issue = (n: number, owner = 'acme', repo = 'widgets') => `https://github.com/${owner}/${repo}/issues/${n}`;

test('issue and task references become links the transcript already knows how to open', () => {
  assert.equal(link('see issue #232 and LUCI-638'), `see issue [#232](${issue(232)}) and [LUCI-638](/task/LUCI-638)`);
  assert.equal(link('Fixed in other-org/tools#7.'), `Fixed in [other-org/tools#7](${issue(7, 'other-org', 'tools')}).`);
  assert.equal(link('**LUCI-1** and _#2_ and ~~#3~~'),
    `**[LUCI-1](/task/LUCI-1)** and _[#2](${issue(2)})_ and ~~[#3](${issue(3)})~~`);
  assert.equal(link('acme/my_repo#4'), `[acme/my\\_repo#4](${issue(4, 'acme', 'my_repo')})`);
  assert.ok(codeTaskLink.test('/task/LUCI-638'));
});

test('missing metadata keeps the reference as text', () => {
  assert.equal(link('see #232 and LUCI-638', { tasks: true }), 'see #232 and [LUCI-638](/task/LUCI-638)');
  assert.equal(link('see #232 and LUCI-638', { repository, tasks: false }), `see [#232](${issue(232)}) and LUCI-638`);
  assert.equal(link('see #232 and LUCI-638', { tasks: false }), 'see #232 and LUCI-638');
});

test('code, links, URLs, HTML, paths and escapes keep their literal text', () => {
  for (const text of [
    '`#232` and ``LUCI-1 ` #3``', '[#232](https://example.com/x) [LUCI-1][ref] ![#4](a.png)',
    '<https://example.com/#5> <span title="#6">', 'https://example.com/page#7 www.example.com/#8',
    'mailto:a@b.test#9', 'src/app.ts#L12 page.html#3 C#1 &#232; snake_case#1 foo_LUCI-1',
    'UTF-8 SHA-256 GPT-5.5 LUCI-1.ts docs/LUCI-2', '\\#232', 'v1.2#3', 'acme/widgets.git#1',
  ]) assert.equal(link(text), text, text);
  assert.equal(link('[see LUCI-1] then `x` LUCI-2'), '[see [LUCI-1](/task/LUCI-1)] then `x` [LUCI-2](/task/LUCI-2)');
  assert.equal(link('unclosed `LUCI-1'), 'unclosed `[LUCI-1](/task/LUCI-1)');
});

test('parsed blocks change only their inline spans, for both native renderers', () => {
  const md = new MarkdownIt({ linkify: true });
  const source = '# Heading #2\n\nsee #232 and LUCI-638\n\n```\n#233 LUCI-1\n```\n\n    LUCI-9\n\n| Task |\n| --- |\n| LUCI-3 |';
  const tokens = linkTokenReferences(md.parse(source, {}), all, content => md.parseInline(content, {}));
  const inline = tokens.filter(token => token.type === 'inline').map(token => token.content);
  assert.deepEqual(inline, [`Heading [#2](${issue(2)})`, `see [#232](${issue(232)}) and [LUCI-638](/task/LUCI-638)`,
    'Task', '[LUCI-3](/task/LUCI-3)']);
  assert.deepEqual(tokens.filter(token => token.type === 'fence' || token.type === 'code_block').map(token => token.content),
    ['#233 LUCI-1\n', 'LUCI-9\n']);
  const hrefs = tokens.flatMap(token => token.children ?? []).filter(child => child.type === 'link_open')
    .map(child => child.attrs?.find(([name]) => name === 'href')?.[1]);
  assert.deepEqual(hrefs, [issue(2), issue(232), '/task/LUCI-638', '/task/LUCI-3']);
});
