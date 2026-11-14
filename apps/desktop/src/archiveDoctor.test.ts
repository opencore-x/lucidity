import test from 'node:test';
import assert from 'node:assert/strict';
import { ArchiveDoctor } from './archiveDoctor.js';

test('Doctor bounds failed archive reads, pauses offline and resumes on reconnect', async () => {
  let reads = 0, online = true;
  const doctor = new ArchiveDoctor(async () => { reads++; throw Error('Transport unavailable'); }, () => online, () => {}, 1);
  try {
    for (let n = 0; n < 8; n++) await doctor.check();
    assert.equal(reads, 5);
    assert.equal(doctor.phase, 'waiting');
    online = false; doctor.resume();
    assert.equal(reads, 5);
    online = true; doctor.resume();
    assert.equal(reads, 6);
  } finally { doctor.close(); }
});

test('Doctor cannot continue after completion or cancellation, including an in-flight read', async () => {
  let finish!: () => void, reads = 0;
  const doctor = new ArchiveDoctor(async () => { reads++; await new Promise<void>(resolve => { finish = resolve; }); }, () => true, () => {}, 1);
  const pending = doctor.check();
  await doctor.check();
  assert.equal(reads, 1);
  doctor.close(); finish(); await pending;
  doctor.resume(); await doctor.check();
  assert.equal(reads, 1);
});
