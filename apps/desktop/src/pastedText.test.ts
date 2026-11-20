import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FILE_MAX_BYTES, HarnessFileSchema } from '@lucidity/shared';
import { pastedTextFile, readPastedText } from '../renderer/pastedText';

test('large pasted text travels as an exact UTF-8 document, including whitespace and emoji', () => {
  const text = '  नमस्ते 🌿\r\n'.repeat(2000) + '\nLast line  ';
  const file = pastedTextFile(text);
  assert.ok(HarnessFileSchema.safeParse(file).success);
  assert.equal(Buffer.from(file.dataBase64, 'base64').toString('utf8'), text);
  assert.equal(readPastedText(file), text);
  assert.equal(readPastedText({ ...file, name: 'ordinary.txt' }), undefined);
});

test('paste attachment size is bounded in bytes without truncating content', () => {
  assert.throws(() => pastedTextFile('🌿'.repeat(Math.floor(FILE_MAX_BYTES / 4) + 1)), /10 MB/);
});
