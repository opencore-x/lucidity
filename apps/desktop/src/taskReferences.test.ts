import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { remarkCodeReferences, remarkTaskReferences, splitTaskReferences, taskReferenceProps } from './taskReferences.js';

const references = (text: string) => splitTaskReferences(text).filter(segment => segment.reference).map(segment => segment.text);

test('task identifiers are found as standalone words', () => {
  assert.deepEqual(references('Own LUCI-638 for Desktop. LUCI-629 combined (OPEN-11), PROC-142.'), ['LUCI-638', 'LUCI-629', 'OPEN-11', 'PROC-142']);
  assert.deepEqual(references('LUCI-638'), ['LUCI-638']);
  assert.deepEqual(references('A2B-7 and AB-1'), ['A2B-7', 'AB-1']);
  assert.deepEqual(references('Done with LUCI-638. Next LUCI-639: ready; LUCI-640! "LUCI-641" LUCI-642?'), ['LUCI-638', 'LUCI-639', 'LUCI-640', 'LUCI-641', 'LUCI-642']);
  assert.deepEqual(references('(LUCI-638), [LUCI-639] and LUCI-640…'), ['LUCI-638', 'LUCI-639', 'LUCI-640']);
  assert.deepEqual(references('Ends with LUCI-638.'), ['LUCI-638']);
  const text = 'See LUCI-1, then LUCI-2.';
  assert.equal(splitTaskReferences(text).map(segment => segment.text).join(''), text);
});

test('standards, versions, paths and other hyphenated codes stay plain', () => {
  for (const text of [
    'UTF-8', 'SHA-256', 'ISO-8601', 'RFC-3339', 'AES-256', 'CVE-2024-1234', 'GPT-5', 'GPT-5.5', 'UTC-5',
    'LUCI-0', 'LUCI-007', 'luci-638', 'Luci-638', 'TOOLONGKEY-1', 'A-1', '1AB-2', 'LUCI-12a', 'LUCI-12_x',
    'docs/LUCI-638', 'feat-LUCI-638', 'v.LUCI-1', '#LUCI-1', '@LUCI-1', 'LUCI-1.2', 'LUCI-1-2',
    'LUCI-638.ts', 'LUCI-638/fix', 'LUCI-638-fix', 'LUCI-638.test.ts', 'LUCI-638:12', 'LUCI-638\\notes', 'C:\\LUCI-638',
    'open LUCI-638.md now', 'branch LUCI-638/fix-find.',
  ]) assert.deepEqual(references(text), [], text);
});

const render = (text: string) => renderToStaticMarkup(createElement(Markdown, { remarkPlugins: [remarkGfm, remarkTaskReferences] }, text));

test('Markdown keeps its structure and only text gains the treatment', () => {
  assert.equal(render('Own **LUCI-638** and LUCI-629.'),
    '<p>Own <strong><span class="task-reference" data-task-identifier="LUCI-638"><span class="task-reference-key">LUCI-</span>638</span></strong> and <span class="task-reference" data-task-identifier="LUCI-629"><span class="task-reference-key">LUCI-</span>629</span>.</p>');
  assert.equal(render('- LUCI-1 first\n- second'),
    '<ul>\n<li><span class="task-reference" data-task-identifier="LUCI-1"><span class="task-reference-key">LUCI-</span>1</span> first</li>\n<li>second</li>\n</ul>');
  assert.equal(render('| Task |\n| --- |\n| LUCI-9 |'),
    '<table><thead><tr><th>Task</th></tr></thead><tbody><tr><td><span class="task-reference" data-task-identifier="LUCI-9"><span class="task-reference-key">LUCI-</span>9</span></td></tr></tbody></table>');
});

test('links, code and autolinks keep their own rendering', () => {
  assert.equal(render('[LUCI-638](https://example.com/LUCI-638) and `LUCI-1`'),
    '<p><a href="https://example.com/LUCI-638">LUCI-638</a> and <code>LUCI-1</code></p>');
  assert.equal(render('```\nLUCI-2\n```'), '<pre><code>LUCI-2\n</code></pre>');
  assert.equal(render('https://github.com/x/LUCI-3'), '<p><a href="https://github.com/x/LUCI-3">https://github.com/x/LUCI-3</a></p>');
  assert.equal(render('UTF-8 and SHA-256'), '<p>UTF-8 and SHA-256</p>');
});

const repository = { owner: 'acme', repo: 'widgets' };
const renderIn = (text: string, repo = repository) =>
  renderToStaticMarkup(createElement(Markdown, { remarkPlugins: [remarkGfm, [remarkCodeReferences, { repository: repo }]] }, text));

test('issue references link to the trusted workspace repository', () => {
  assert.equal(renderIn('see issue #232 and LUCI-638'),
    '<p>see issue <a href="https://github.com/acme/widgets/issues/232">#232</a> and <span class="task-reference" data-task-identifier="LUCI-638"><span class="task-reference-key">LUCI-</span>638</span></p>');
  assert.equal(renderIn('Fixed in other-org/tools#7.'),
    '<p>Fixed in <a href="https://github.com/other-org/tools/issues/7">other-org/tools#7</a>.</p>');
  assert.equal(renderIn('**#3** in a list'), '<p><strong><a href="https://github.com/acme/widgets/issues/3">#3</a></strong> in a list</p>');
});

test('issue references stay text without trusted repository metadata', () => {
  assert.equal(render('see issue #232 and acme/widgets#4'), '<p>see issue #232 and acme/widgets#4</p>');
  assert.equal(renderToStaticMarkup(createElement(Markdown, { remarkPlugins: [remarkGfm, [remarkCodeReferences, {}]] }, 'see #232')), '<p>see #232</p>');
});

test('code, links, URLs, paths and headings keep issue numbers literal', () => {
  assert.equal(renderIn('`#232` and\n\n```\n#233 LUCI-1\n```'), '<p><code>#232</code> and</p>\n<pre><code>#233 LUCI-1\n</code></pre>');
  assert.equal(renderIn('[#232](https://example.com/elsewhere)'), '<p><a href="https://example.com/elsewhere">#232</a></p>');
  assert.equal(renderIn('https://example.com/page#232'), '<p><a href="https://example.com/page#232">https://example.com/page#232</a></p>');
  assert.equal(renderIn('src/app.ts#L12 and page.html#3'), '<p>src/app.ts#L12 and page.html#3</p>');
  assert.equal(renderIn('# Heading'), '<h1>Heading</h1>');
});

test('a task chip opens its own identifier on click, Enter and Space only', () => {
  const opened: string[] = [];
  const props = taskReferenceProps('LUCI-638', identifier => opened.push(identifier));
  assert.equal(props.role, 'link');
  assert.equal(props.tabIndex, 0);
  props.onClick();
  let prevented = 0;
  for (const key of ['Enter', ' ', 'Tab', 'a', 'Escape']) props.onKeyDown({ key, preventDefault: () => { prevented++; } });
  assert.deepEqual(opened, ['LUCI-638', 'LUCI-638', 'LUCI-638']);
  assert.equal(prevented, 2);
});
