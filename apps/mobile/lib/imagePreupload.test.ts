import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import { uuidv7 } from 'uuidv7';
import ts from 'typescript';
import { transferFiles } from './fileUpload';

function fixture() {
  let account = 'owner', computer = 'mac', supported = true;
  const bytes = 'aGVsbG8=';
  const calls: string[] = [];
  let release!: () => void;
  const client = { availability: () => ({ canSend: supported }), uploadFile: async (command: any) => {
    calls.push(command.action);
    if (command.action === 'start') await new Promise<void>(resolve => { release = resolve; });
    return { fileId: command.fileId, offset: command.action === 'start' ? 0 : 5, ready: command.action === 'finish' };
  } };
  const modules: Record<string, unknown> = {
    'expo-file-system/legacy': { EncodingType: { Base64: 'base64' },
      getInfoAsync: async () => ({ exists: true, size: 5, md5: 'a'.repeat(32) }), readAsStringAsync: async () => bytes },
    uuidv7: { uuidv7 }, './roomClient': { getSharedRoomClient: () => client }, './fileUpload': { transferFiles },
    '@/stores/computerStore': { useComputerStore: { getState: () => ({ account: 'owner', presence: { computer: { id: computer } } }) } },
    '@/stores/computerDraftStore': { useComputerDraftStore: { getState: () => ({ account }) } },
  };
  const exports = {} as typeof import('./imagePreupload');
  runInNewContext(ts.transpileModule(readFileSync(new URL('./imagePreupload.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, require: (name: string) => { assert.ok(name in modules, name); return modules[name]; } });
  const image = { uri: 'file://prepared.jpg', mediaType: 'image/jpeg' as const, dataBase64: bytes };
  return { ...exports, image, calls, release: () => release(),
    waiting: async () => { for (let i = 0; !release && i < 50; i++) await new Promise(resolve => setTimeout(resolve, 1)); assert.ok(release); },
    account: (value: string) => { account = value; }, computer: (value: string) => { computer = value; },
    supported: (value: boolean) => { supported = value; } };
}

test('phone starts uploading while composing, deduplicates preparation, and falls back until every receipt is ready', async () => {
  const f = fixture(); const images = [f.image];
  const first = f.preuploadImages(images), duplicate = f.preuploadImages(images);
  await f.waiting();
  assert.equal(f.withPreparedImages(images), images, 'Send keeps its local photo while upload is pending');
  f.release(); await Promise.all([first, duplicate]);
  assert.deepEqual(f.calls, ['start', 'chunk', 'finish']);
  assert.ok(f.withPreparedImages(images)[0].imageUpload?.fileId);
  const mixed = [f.image, { ...f.image, uri: 'file://another.jpg' }];
  assert.equal(f.withPreparedImages(mixed), mixed, 'a partially prepared set retains image order using the inline path');
  f.supported(false); assert.equal(f.withPreparedImages(images), images);
  const restored = [{ ...f.image, imageUpload: { fileId: 'stale receipt' } }];
  assert.equal(f.withPreparedImages(restored)[0].imageUpload, undefined, 'restored drafts fall back to original bytes on an older computer');
  f.supported(true); f.computer('another'); assert.equal(f.withPreparedImages(images), images);
});

test('phone ignores late receipts from the previous account and leaves the image available', async () => {
  const f = fixture(); const images = [f.image];
  const preparing = f.preuploadImages(images); await f.waiting();
  f.account('another'); f.release(); await assert.rejects(preparing, /changed/);
  assert.equal(f.withPreparedImages(images), images);
  assert.deepEqual(f.calls, ['start']);
  assert.equal(f.image.dataBase64, 'aGVsbG8=');
});

test('Send joins image preparation and mixed selections keep ready photo references', async () => {
  const f = fixture(); const photos = [f.image];
  const background = f.preuploadImages(photos); await f.waiting();
  let sent = false;
  const sending = f.prepareImagesForSend(photos).then(() => { sent = true; });
  await Promise.resolve(); assert.equal(sent, false);
  f.release(); await Promise.all([background, sending]);
  const document = { ...f.image, file: { name: 'a.txt', mediaType: 'text/plain', dataBase64: 'YQ==' } };
  const prepared = f.withPreparedImages([f.image, document]);
  assert.ok(prepared[0].imageUpload); assert.equal(prepared[1], document);
  assert.deepEqual(f.calls, ['start', 'chunk', 'finish']);
});
