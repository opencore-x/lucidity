import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  readdirSync,
  statSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { VoiceCaptureService } from './captures.js';
import { WorkAdmission } from '../updates/admission.js';

const transcript = {
  text: 'Add a task to buy milk',
  modelId: 'test',
  durationSeconds: 2,
};
const recording = () => ({
  captureId: randomUUID(),
  audio: {
    format: 'm4a' as const,
    base64: Buffer.from('recording').toString('base64'),
  },
});
const directory = () => mkdtempSync(join(tmpdir(), 'watch-captures-'));
async function settled(
  service: VoiceCaptureService,
  credential: string,
  id: string,
) {
  for (let i = 0; i < 100; i++) {
    const result = service.status(credential, id)!;
    if (['done', 'failed', 'uncertain'].includes(result.state)) return result;
    await delay(5);
  }
  throw new Error('Capture did not settle');
}

test('durable acceptance, concurrent delivery retries and restart return one action receipt', async () => {
  const dir = directory(),
    credential = randomUUID(),
    input = recording();
  let actions = 0;
  const opts = {
    directory: dir,
    transcribe: async () => transcript,
    act: async () => {
      actions++;
      return 'Added: Buy milk';
    },
  };
  const service = new VoiceCaptureService(opts);
  try {
    assert.equal(service.submit(credential, input).state, 'queued');
    assert.equal(readdirSync(dir).filter((f) => f.endsWith('.json')).length, 1);
    assert.equal(
      statSync(join(dir, `${credential}_${input.captureId}.m4a`)).mode & 0o777,
      0o600,
    );
    for (let i = 0; i < 5; i++) service.submit(credential, input);
    const done = await settled(service, credential, input.captureId);
    assert.equal(done.state, 'done');
    assert.equal(done.result, 'Added: Buy milk');
    assert.equal(actions, 1);
    assert.equal(readdirSync(dir).filter((f) => f.endsWith('.m4a')).length, 0);
    service.stop();
    const restored = new VoiceCaptureService(opts);
    assert.deepEqual(restored.submit(credential, input), done);
    assert.equal(restored.status(randomUUID(), input.captureId), null);
    assert.throws(
      () =>
        restored.submit(credential, {
          ...input,
          audio: {
            ...input.audio,
            base64: Buffer.from('different').toString('base64'),
          },
        }),
      /another recording/,
    );
    restored.stop();
  } finally {
    service.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('queued captures resume after restart; interrupted actions never execute again', async () => {
  const dir = directory(),
    credential = randomUUID(),
    input = recording();
  let actions = 0;
  const opts = {
    directory: dir,
    transcribe: async () => transcript,
    act: async () => {
      actions++;
      return 'done';
    },
  };
  const initial = new VoiceCaptureService(opts);
  initial.submit(credential, input);
  initial.stop();
  await delay(0);
  const path = join(dir, `${credential}_${input.captureId}.json`);
  const stored = JSON.parse(readFileSync(path, 'utf8'));
  stored.receipt.state = 'acting';
  writeFileSync(path, JSON.stringify(stored));
  try {
    const restored = new VoiceCaptureService(opts);
    restored.wake();
    assert.equal(restored.submit(credential, input).state, 'uncertain');
    await delay(10);
    assert.equal(actions, 0);
    restored.stop();
    stored.receipt.state = 'transcribing';
    writeFileSync(path, JSON.stringify(stored));
    writeFileSync(
      join(dir, `${credential}_${input.captureId}.m4a`),
      Buffer.from(input.audio.base64, 'base64'),
    );
    const resumable = new VoiceCaptureService(opts);
    resumable.wake();
    assert.equal(
      (await settled(resumable, credential, input.captureId)).state,
      'done',
    );
    assert.equal(actions, 1);
    resumable.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('provider failures after action start are uncertain, while transcription failure never calls the agent', async () => {
  for (const failSpeech of [false, true]) {
    const dir = directory(),
      credential = randomUUID(),
      input = recording();
    let actions = 0;
    const service = new VoiceCaptureService({
      directory: dir,
      transcribe: async () => {
        if (failSpeech) throw new Error('bad audio');
        return transcript;
      },
      act: async () => {
        actions++;
        throw new Error('provider lost reply after tool ran');
      },
    });
    try {
      service.submit(credential, input);
      assert.equal(
        (await settled(service, credential, input.captureId)).state,
        failSpeech ? 'failed' : 'uncertain',
      );
      service.submit(credential, input);
      await delay(0);
      assert.equal(actions, failSpeech ? 0 : 1);
    } finally {
      service.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('invalid bytes, paths, overlong speech and corrupt receipts fail closed', async () => {
  const dir = directory(),
    credential = randomUUID(),
    input = recording();
  let actions = 0;
  const service = new VoiceCaptureService({
    directory: dir,
    transcribe: async () => ({ ...transcript, durationSeconds: 121 }),
    act: async () => {
      actions++;
      return '';
    },
  });
  try {
    assert.throws(() => service.submit('../escape', input));
    assert.throws(() =>
      service.submit(credential, {
        ...input,
        audio: { format: 'm4a', base64: 'AB==' },
      }),
    );
    service.submit(credential, input);
    assert.equal(
      (await settled(service, credential, input.captureId)).state,
      'failed',
    );
    assert.equal(actions, 0);
    service.stop();
    writeFileSync(
      join(dir, `${credential}_${input.captureId}.json`),
      'corrupt',
    );
    assert.throws(
      () =>
        new VoiceCaptureService({
          directory: dir,
          transcribe: async () => transcript,
          act: async () => '',
        }),
    );
  } finally {
    service.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('shutdown during transcription preserves the recording for the next daemon', async () => {
  const dir = directory(),
    credential = randomUUID(),
    input = recording();
  let began!: () => void;
  const started = new Promise<void>((resolve) => {
    began = resolve;
  });
  let actions = 0;
  const service = new VoiceCaptureService({
    directory: dir,
    transcribe: async (_, signal) => {
      began();
      await delay(10_000, undefined, { signal });
      return transcript;
    },
    act: async () => {
      actions++;
      return 'done';
    },
  });
  try {
    service.submit(credential, input);
    await started;
    service.stop();
    await delay(0);
    assert.equal(service.status(credential, input.captureId)?.state, 'queued');
    assert.equal(
      readdirSync(dir).filter((name) => name.endsWith('.m4a')).length,
      1,
    );
    const restored = new VoiceCaptureService({
      directory: dir,
      transcribe: async () => transcript,
      act: async () => {
        actions++;
        return 'done';
      },
    });
    restored.wake();
    assert.equal(
      (await settled(restored, credential, input.captureId)).state,
      'done',
    );
    assert.equal(actions, 1);
    restored.stop();
  } finally {
    service.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a receipt write failure stops new acceptance before any action runs', async () => {
  const dir = directory(),
    credential = randomUUID(),
    input = recording();
  let actions = 0;
  const service = new VoiceCaptureService({
    directory: dir,
    transcribe: async () => transcript,
    act: async () => {
      actions++;
      return 'done';
    },
  });
  try {
    service.submit(credential, input);
    // Block atomic receipt replacement after durable acceptance, before processing.
    mkdirSync(join(dir, `${credential}_${input.captureId}.json.tmp`));
    await delay(0);
    assert.equal(actions, 0);
    assert.throws(
      () => service.submit(credential, recording()),
      /storage needs attention/,
    );
    assert.equal(service.status(credential, input.captureId)?.state, 'queued');
  } finally {
    service.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});


test('update drain finishes transcription and its nested action, retaining later recordings for restart', async () => {
  const dir = directory(), credential = randomUUID(), first = recording(), second = recording();
  const admission = new WorkAdmission();
  admission.resume();
  let finishSpeech!: () => void;
  const speech = new Promise<void>((resolve) => { finishSpeech = resolve; });
  let startedSpeech!: () => void;
  const started = new Promise<void>((resolve) => { startedSpeech = resolve; });
  let actions = 0;
  const options = {
    directory: dir, admission,
    transcribe: async () => { startedSpeech(); await speech; return transcript; },
    act: async () => admission.run(async () => { actions++; return 'saved'; }),
  };
  const service = new VoiceCaptureService(options);
  let restored: VoiceCaptureService | undefined;
  try {
    service.submit(credential, first);
    service.submit(credential, second);
    await started;
    let drained = false;
    const pause = admission.pause().then(() => { drained = true; });
    await delay(0);
    assert.equal(drained, false);
    finishSpeech();
    await pause;
    assert.equal(service.status(credential, first.captureId)?.state, 'done');
    assert.equal(service.status(credential, second.captureId)?.state, 'queued');
    assert.equal(actions, 1);
    assert.equal(readdirSync(dir).filter((name) => name.endsWith('.m4a')).length, 1);
    assert.throws(() => service.submit(credential, recording()), /update in progress/);
    assert.equal(service.submit(credential, first).state, 'done');
    service.stop();
    restored = new VoiceCaptureService(options);
    restored.wake();
    await delay(0);
    assert.equal(actions, 1);
    admission.resume();
    assert.equal((await settled(restored, credential, second.captureId)).state, 'done');
    assert.equal(actions, 2);
    assert.equal(readdirSync(dir).filter((name) => name.endsWith('.m4a')).length, 0);
  } finally {
    finishSpeech();
    service.stop();
    restored?.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('pausing between voice acceptance and its deferred wake does not start transcription', async () => {
  const dir = directory(), credential = randomUUID(), input = recording();
  const admission = new WorkAdmission();
  admission.resume();
  let transcriptions = 0;
  const service = new VoiceCaptureService({
    directory: dir, admission,
    transcribe: async () => { transcriptions++; return transcript; },
    act: async () => 'done',
  });
  try {
    service.submit(credential, input);
    await admission.pause();
    await delay(0);
    assert.equal(transcriptions, 0);
    assert.equal(service.status(credential, input.captureId)?.state, 'queued');
    admission.resume();
    assert.equal((await settled(service, credential, input.captureId)).state, 'done');
    assert.equal(transcriptions, 1);
  } finally { service.stop(); rmSync(dir, { recursive: true, force: true }); }
});
