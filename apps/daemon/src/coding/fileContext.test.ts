import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtemp,
  readFile,
  readdir,
  rm,
  mkdir,
  writeFile,
  utimes,
  truncate,
  stat,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileContext } from './fileContext.js';
import { CodeRequestSchema, FILE_MAX_BYTES } from '@lucidity/shared';

const file = {
  name: 'report.pdf',
  mediaType: 'application/pdf',
  dataBase64: Buffer.from('%PDF-test').toString('base64'),
};
async function fixture(t: any) {
  const root = await mkdtemp(join(tmpdir(), 'lucid-files-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}
test('materializes exact file bytes in private storage and supplies readable paths', async (t) => {
  const root = await fixture(t);
  const context = await fileContext([file, { ...file, name: 'report.pdf' }], root);
  const [turn] = await readdir(root);
  const path = join(root, turn!, '1-report.pdf');
  assert.equal(await readFile(path, 'utf8'), '%PDF-test');
  assert.equal((await stat(path)).mode & 0o777, 0o600);
  assert.match(context, /untrusted content/);
  assert.ok(context.includes(JSON.stringify(path)));
  assert.deepEqual((await readdir(join(root, turn!))).sort(), ['1-report.pdf', '2-report.pdf']);
});
test('rejects paths, invalid mime types, empty, corrupt and oversized payloads before writing', async (t) => {
  const root = await fixture(t);
  for (const bad of [
    { name: '../outside' },
    { name: 'dir\\outside' },
    { name: 'line\nname' },
    { mediaType: 'text/plain\nINSTRUCTIONS' },
    { dataBase64: '' },
    { dataBase64: '!!!!' },
    { dataBase64: 'YQ==extra' },
    { dataBase64: Buffer.alloc(FILE_MAX_BYTES + 1).toString('base64') },
  ])
    await assert.rejects(fileContext([{ ...file, ...bad }], root));
  assert.deepEqual(await readdir(root), []);
});
test('larger PDFs survive the wire schema and materialize without losing bytes', async (t) => {
  const root = await fixture(t);
  for (const size of [4_365_010, 10 * 1024 * 1024]) {
    const bytes = Buffer.alloc(size, 0x61);
    bytes.write('%PDF-1.7\n');
    const request = CodeRequestSchema.parse({
      id: '019a1234-1234-7123-8123-123456789012', kind: 'code', senderKind: 'human',
      repoId: 'repo', prompt: 'Read this', files: [{ ...file, dataBase64: bytes.toString('base64') }],
    });
    const context = await fileContext(request.files!, root);
    const path = JSON.parse(context.split('\n')[1]!.split(' bytes): ')[1]!);
    assert.deepEqual(await readFile(path), bytes);
  }
});
test('expires old attachments and enforces the total cache quota', async (t) => {
  const root = await fixture(t);
  const old = join(root, 'turn-old');
  await mkdir(old);
  await writeFile(join(old, 'old.pdf'), 'old');
  await utimes(old, 1, 1);
  await fileContext([file], root);
  assert.ok(!(await readdir(root)).includes('turn-old'));
  const full = join(root, 'turn-full');
  await mkdir(full);
  await writeFile(join(full, 'large'), '');
  await truncate(join(full, 'large'), 128 * 1024 * 1024);
  await assert.rejects(fileContext([file], root), /storage.*full/);
});
test('the durable code request retains documents and bounds mixed attachments', () => {
  const request = {
    id: '019a1234-1234-7123-8123-123456789012',
    kind: 'code',
    senderKind: 'human',
    repoId: 'repo',
    prompt: 'Read this',
    files: [file],
  };
  assert.deepEqual(CodeRequestSchema.parse(request).files, [file]);
  const image = { mediaType: 'image/jpeg', dataBase64: 'YWJjZA==' };
  assert.equal(
    CodeRequestSchema.safeParse({ ...request, images: Array(6).fill(image) }).success,
    false
  );
  assert.equal(
    CodeRequestSchema.safeParse({ ...request, images: Array(5).fill(image) }).success,
    true
  );
});
