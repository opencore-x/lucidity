import assert from 'node:assert/strict';
import { readFile, writeFile, access } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

async function until(check, label, timeout = 15_000) {
  const deadline = Date.now() + timeout;
  do {
    const value = await check();
    if (value) return value;
    await delay(25);
  } while (Date.now() < deadline);
  throw new Error(`Timed out waiting for ${label}`);
}

/** Exercise packaged workspace dispatch and durable receipts through the local relay. */
export async function activeShellAcceptance({ workspace, uuidv7, replies, socket }) {
  const trace = join(workspace, 'work.log'), releasePath = join(workspace, 'release');
  const script = join(workspace, 'work.cjs');
  await writeFile(script, `const fs = require('node:fs');
fs.appendFileSync('work.log', 'started\\n');
const deadline = Date.now() + 60000;
const timer = setInterval(() => {
  if (fs.existsSync('release')) {
    fs.appendFileSync('work.log', 'finished\\n');
    clearInterval(timer);
  } else if (Date.now() > deadline) process.exit(2);
}, 25);
`);
  const quote = value => process.platform === 'win32'
    ? `'${value.replaceAll("'", "''")}'` : `'${value.replaceAll("'", "'\\''")}'`;
  const command = `${process.platform === 'win32' ? '& ' : ''}${quote(process.execPath)} ${quote(script)}`;
  const id = uuidv7();
  const request = async operation => {
    const requestId = uuidv7();
    socket().send(JSON.stringify({ id: requestId, kind: 'workspace-io',
      command: { repoId: 'acceptance', checkout: true, operation } }));
    const reply = await until(() => replies.get(requestId), `workspace response ${operation.action}`);
    replies.delete(requestId);
    return reply;
  };
  const release = () => writeFile(releasePath, 'finish');
  const start = { action: 'shellStart', id, command, expectedRevision: '0' };
  try {
    const reply = await request(start);
    assert.equal(reply.result?.state, 'running', JSON.stringify(reply));
    await until(async () => { try { await access(trace); return true; } catch { return false; } }, 'shell start');
  } catch (error) {
    await release();
    throw error;
  }
  return {
    release,
    async reconnect(disconnect) {
      assert.equal(await readFile(trace, 'utf8'), 'started\n');
      await disconnect();
      const receipt = await request({ ...start, action: 'shellReceipt' });
      assert.equal(receipt.result?.state, 'recorded', JSON.stringify(receipt));
      assert.equal(receipt.result.command.state, 'running');
      const duplicate = await request(start);
      assert.equal(duplicate.result?.state, 'running', JSON.stringify(duplicate));
      assert.equal(await readFile(trace, 'utf8'), 'started\n', 'relay reconnect must neither cancel nor repeat active work');
    },
    async duringUpdate(activation, phases) {
      let settled = false;
      void activation.then(() => { settled = true; }, () => { settled = true; });
      await until(async () => (await request({ action: 'info' })).code === 'daemon_updating', 'closed admission');
      assert.equal(settled, false, 'replacement must wait for the shell');
      assert.equal(phases.at(-1), 'waiting_for_work');
      assert.equal(await readFile(trace, 'utf8'), 'started\n');
      const blocked = await request({ ...start, id: uuidv7() });
      assert.equal(blocked.code, 'daemon_updating', JSON.stringify(blocked));
      // Losing the client-side acknowledgement must not cause the command to run twice.
      await release();
    },
    async afterUpdate() {
      assert.equal(await readFile(trace, 'utf8'), 'started\nfinished\n');
      const receipt = await request({ ...start, action: 'shellReceipt' });
      assert.equal(receipt.result?.state, 'recorded', JSON.stringify(receipt));
      assert.equal(receipt.result.command.state, 'done');
      assert.equal(receipt.result.command.exitCode, 0);
      const duplicate = await request(start);
      assert.equal(duplicate.result?.state, 'done', JSON.stringify(duplicate));
      assert.equal(await readFile(trace, 'utf8'), 'started\nfinished\n', 'a repeated ID must return the saved receipt');
    },
  };
}
