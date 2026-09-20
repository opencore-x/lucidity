import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SpeechService } from './service.js';
import type { SpeechEngine } from './types.js';

const audio = {
  format: 'wav' as const,
  base64: Buffer.from('test recording').toString('base64'),
};
function fake(overrides: Partial<SpeechEngine> = {}): SpeechEngine {
  return {
    models: [
      { id: 'first', label: 'First', description: 'Test' },
      { id: 'second', label: 'Second', description: 'Test' },
    ],
    availability: () => ({ available: true }),
    transcribe: async () => ({ text: '  Add a task.  ', durationSeconds: 2 }),
    dispose: () => {},
    ...overrides,
  };
}

test('transcription uses the selected engine, private files, and removes audio after success', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'speech-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  let selected = 'first';
  const seen: string[] = [];
  const service = new SpeechService(
    [
      fake({
        transcribe: async ({ path, modelId }) => {
          assert.equal(await readFile(path, 'utf8'), 'test recording');
          assert.equal((await stat(path)).mode & 0o777, 0o600);
          seen.push(modelId);
          return { text: '  Add a task.  ', durationSeconds: 2 };
        },
      }),
    ],
    () => selected,
    dir,
  );
  assert.deepEqual(await service.transcribe(audio), {
    text: 'Add a task.',
    durationSeconds: 2,
    modelId: 'first',
  });
  selected = 'second';
  assert.equal((await service.transcribe(audio)).modelId, 'second');
  assert.deepEqual(seen, ['first', 'second']);
  assert.deepEqual(await readdir(dir), []);
});

test('failed and cancelled inference removes audio and releases the busy slot', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'speech-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const controller = new AbortController();
  let announce!: () => void;
  const started = new Promise<void>((resolve) => {
    announce = resolve;
  });
  const service = new SpeechService(
    [
      fake({
        transcribe: async ({ signal }) => {
          announce();
          return new Promise((_, reject) =>
            signal!.addEventListener('abort', () => reject(signal!.reason), {
              once: true,
            }),
          );
        },
      }),
    ],
    () => 'first',
    dir,
  );
  const pending = service.transcribe(audio, controller.signal);
  await started;
  await assert.rejects(service.transcribe(audio), /another recording/);
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.deepEqual(await readdir(dir), []);
  const failing = new SpeechService(
    [
      fake({
        transcribe: async () => {
          throw new Error('model failed');
        },
      }),
    ],
    () => 'first',
    dir,
  );
  await assert.rejects(failing.transcribe(audio), /model failed/);
  await assert.rejects(failing.transcribe(audio), /model failed/);
  assert.deepEqual(await readdir(dir), []);
});

test('unavailable models, malformed audio, and silence fail without an actionable transcript', async () => {
  let calls = 0;
  const engine = fake({
    transcribe: async () => {
      calls++;
      return { text: '', durationSeconds: 2 };
    },
  });
  let selected = 'missing';
  const service = new SpeechService([engine], () => selected);
  assert.equal(service.view().available, false);
  await assert.rejects(service.transcribe(audio), /not available/);
  selected = 'first';
  await assert.rejects(
    service.transcribe({ ...audio, base64: 'not base64' }),
    /supported recording/,
  );
  await assert.rejects(
    service.transcribe({ ...audio, base64: 'Zh==' }),
    /incomplete/,
  );
  assert.equal(calls, 0);
  await assert.rejects(service.transcribe(audio), /No speech/);
  assert.equal(calls, 1);
  engine.availability = () => ({
    available: false,
    reason: 'Install the helper',
  });
  await assert.rejects(service.transcribe(audio), /Install the helper/);
  assert.equal(calls, 1);
});

test('a future engine participates through the catalog without changing the service', async () => {
  let disposed = false;
  const engine = fake({
    models: [
      { id: 'future-model', label: 'Future', description: 'New engine' },
    ],
    dispose: () => {
      disposed = true;
    },
  });
  const service = new SpeechService([fake(), engine], () => 'future-model');
  assert.equal(service.view().models.length, 3);
  assert.equal((await service.transcribe(audio)).modelId, 'future-model');
  service.dispose();
  assert.equal(disposed, true);
  assert.throws(
    () => new SpeechService([fake(), fake()], () => 'first'),
    /Duplicate/,
  );
});
