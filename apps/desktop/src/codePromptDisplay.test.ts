import assert from 'node:assert/strict';
import test from 'node:test';
import { codePromptDisplay } from './codePromptDisplay.js';

test('recovers a long first line of conversational prose without editing the rest', () => {
  const line = 'the sidebar shows some messages in a code block when their first paragraph starts with spaces';
  const rest = '\n\nPlease check [the issue](https://example.test) and `Code`.\n\n    git status\n\n- Keep this list';
  const prompt = `    ${line}${rest}`;
  assert.deepEqual(codePromptDisplay(prompt), { text: line + rest, offset: 0, indent: '    ' });
});

test('recognizes sentences without an English opening word and preserves exact whitespace for copying', () => {
  for (const sentence of [
    'Some messages are turning out like this',
    'Veuillez vérifier les messages dans le panneau.',
    'この画面でメッセージの表示を確認してください。',
    'Can you check `value={id}` and [this link](https://example.test/?id=2)?',
  ]) {
    const prefix = '\r\n  \r\n';
    const indent = ' \t ';
    assert.deepEqual(codePromptDisplay(prefix + indent + sentence), {
      text: prefix + sentence, offset: prefix.length, indent,
    });
  }
});

test('leaves intentional Markdown, code, and ambiguous short lines untouched', () => {
  for (const source of [
    'Some messages are turning out like this',
    '   Some messages are turning out like this',
    '    Status: OK',
    '    make build test clean',
    '    git log --oneline --all --graph',
    '    SELECT name FROM projects WHERE archived IS FALSE;',
    '    const visible = `Check the sidebar again.`;',
    '    Some lines of example output look like prose\n    Keep them in the code block.',
    '    - A list item',
    '    1. A numbered entry',
    '    ```js\nconst answer = 42;\n```',
    '```\n    Some messages are turning out like this\n```',
    '`Some messages are turning out like this`',
    ' '.repeat(100_000),
    `    ${' '.repeat(100_000)}\n    make test clean`,
  ]) assert.equal(codePromptDisplay(source), undefined, source.slice(0, 80));
});
