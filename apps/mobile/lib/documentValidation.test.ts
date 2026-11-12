import test from 'node:test';
import assert from 'node:assert/strict';
import { FILE_MAX_BYTES, FILE_UPLOAD_MAX_BYTES } from '@lucidity/shared';
import { validateDocumentInfo } from './documentValidation';

test('documents above the former cap and at the new limit can be attached or restored', () => {
  for (const size of [4_365_010, 10 * 1024 * 1024])
    assert.doesNotThrow(() => validateDocumentInfo({ exists: true, isDirectory: false, size }));
  assert.throws(() => validateDocumentInfo({ exists: true, size: FILE_MAX_BYTES + 1 }), /up to 10 MB/);
});

test('unavailable iCloud files, directories and empty files have distinct errors', () => {
  for (const info of [{ exists: false }, { exists: true }, { exists: true, size: NaN },
    { exists: true, isDirectory: true, size: 100 }])
    assert.throws(() => validateDocumentInfo(info), /unavailable.*Download it in Files/);
  assert.throws(() => validateDocumentInfo({ exists: true, size: 0 }), /file is empty/);
});

test('resumable uploads accept files up to 100 MB while legacy drafts retain their inline cap', () => {
  assert.doesNotThrow(() => validateDocumentInfo({ exists: true, size: 100 * 1024 * 1024 }, FILE_UPLOAD_MAX_BYTES));
  assert.throws(() => validateDocumentInfo({ exists: true, size: FILE_UPLOAD_MAX_BYTES + 1 }, FILE_UPLOAD_MAX_BYTES), /100 MB/);
  assert.throws(() => validateDocumentInfo({ exists: true, size: 11 * 1024 * 1024 }), /10 MB/);
});
