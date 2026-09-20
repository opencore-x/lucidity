import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FluidAudioEngine } from './fluidAudio.js';

const onMac = process.platform === 'darwin' && process.arch === 'arm64';
const modelId = 'parakeet-tdt-0.6b-v2';

test(
  'native bridge reuses its helper, handles split UTF-8, and recovers after cancellation/crash',
  { skip: !onMac },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'speech-helper-'));
    const helperPath = join(dir, 'helper');
    await writeFile(
      helperPath,
      `#!${process.execPath}
const readline = require('node:readline');
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const req = JSON.parse(line);
  if (req.path === 'hang') return;
  if (req.path === 'crash') process.exit(1);
  const data = Buffer.from(JSON.stringify({ id: req.id, text: process.pid + ': café', durationSeconds: 2 }) + '\\n');
  const split = data.indexOf(Buffer.from('é')) + 1;
  process.stdout.write(data.subarray(0, split));
  setTimeout(() => process.stdout.write(data.subarray(split)), 5);
});
`,
      { mode: 0o700 },
    );
    const engine = new FluidAudioEngine({
      helperPath,
      timeoutMs: 1500,
      idleMs: 1000,
    });
    t.after(async () => {
      engine.dispose();
      await rm(dir, { recursive: true, force: true });
    });
    const a = await engine.transcribe({ path: 'first', modelId });
    const b = await engine.transcribe({
      path: 'second',
      modelId: 'parakeet-tdt-0.6b-v3',
    });
    assert.equal(a.text, b.text, 'helper is kept warm');
    assert.match(a.text, /café$/);
    const controller = new AbortController();
    const pending = engine.transcribe({
      path: 'hang',
      modelId,
      signal: controller.signal,
    });
    controller.abort();
    await assert.rejects(pending, { name: 'AbortError' });
    const c = await engine.transcribe({ path: 'again', modelId });
    assert.notEqual(c.text, a.text, 'cancelled helper was replaced');
    await assert.rejects(
      engine.transcribe({ path: 'crash', modelId }),
      /stopped/,
    );
    assert.match(
      (await engine.transcribe({ path: 'recovered', modelId })).text,
      /café$/,
    );
    await assert.rejects(
      engine.transcribe({ path: 'hang', modelId }),
      /timed out/,
    );
    assert.match(
      (await engine.transcribe({ path: 'after-timeout', modelId })).text,
      /café$/,
    );
  },
);
