import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HarnessRequestSchema,
  HarnessResponseSchema,
  DaemonConfigPatchSchema,
} from './schemas/harness.js';
import { MAX_SPEECH_BYTES } from './speech.js';

const id = '0190bd5e-6c3f-7abc-8def-000000000001';
test('audio wire contract accepts complete files and rejects URLs, paths, invalid and oversized payloads', () => {
  const request = {
    id,
    kind: 'transcribe',
    audio: { format: 'm4a', base64: 'YWJj' },
  };
  assert.equal(HarnessRequestSchema.safeParse(request).success, true);
  for (const audio of [
    { url: 'https://example.com/audio' },
    { path: '/etc/passwd' },
    { format: 'exe', base64: 'YWJj' },
    { format: 'm4a', base64: 'bad input' },
    {
      format: 'wav',
      base64: 'A'.repeat(4 * Math.ceil(MAX_SPEECH_BYTES / 3) + 4),
    },
  ])
    assert.equal(
      HarnessRequestSchema.safeParse({ ...request, audio }).success,
      false,
    );
});
test('speech models are independent from chat and transcript responses are bounded', () => {
  assert.deepEqual(
    DaemonConfigPatchSchema.parse({ sttModel: 'future-engine-v1' }),
    { sttModel: 'future-engine-v1' },
  );
  const response = {
    requestId: id,
    kind: 'transcription',
    transcript: {
      modelId: 'future-engine-v1',
      text: 'Add a task.',
      durationSeconds: 3,
    },
  };
  assert.equal(HarnessResponseSchema.safeParse(response).success, true);
  assert.equal(
    HarnessResponseSchema.safeParse({
      ...response,
      transcript: { ...response.transcript, durationSeconds: 301 },
    }).success,
    false,
  );
});
