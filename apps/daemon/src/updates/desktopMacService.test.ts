import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { desktopMacStandalone } from './desktopMacService.js';

async function fixture(t: test.TestContext) {
  const directory = await mkdtemp(join(tmpdir(), 'lucidity-standalone-drain-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, 'standalone.plist');
  const entry = join(directory, 'node_modules/@opencorelabs/lucidity/dist/index.js');
  const args = ['/opt/homebrew/bin/node', entry];
  await mkdir(dirname(entry), { recursive: true });
  await writeFile(path, 'fixture plist');
  await writeFile(join(dirname(entry), '../package.json'), '{"name":"@opencorelabs/lucidity"}');
  await writeFile(join(directory, 'config.json'), '{"chatPort":5555}');
  await writeFile(join(directory, 'chat-token'), 'fixture-token');
  const events: string[] = [];
  const state = { active: 0, replyPid: 741, actualPid: 741, loaded: true, alternatePath: '', changesAfterAcquire: false,
    status: 200 };
  const control = desktopMacStandalone({
    directory, path, uid: 501, wait: async () => {},
    run: async (command, input) => {
      if (command === '/usr/bin/plutil') return JSON.stringify({ Label: 'my.lucidity.daemon', ProgramArguments: args });
      assert.equal(command, '/bin/launchctl');
      if (input[0] === 'bootout') {
        assert.deepEqual(input, ['bootout', 'gui/501/my.lucidity.daemon']);
        events.push('bootout');
        state.loaded = false;
        return '';
      }
      assert.deepEqual(input, ['print', 'gui/501/my.lucidity.daemon']);
      if (!state.loaded) throw Object.assign(Error('Fixture absent'), { code: 113,
        stderr: 'Could not find service "my.lucidity.daemon" in domain for user gui: 501' });
      return `gui/501/my.lucidity.daemon = {
        path = ${state.alternatePath || path}
        arguments = {
          ${args[0]}
          ${args[1]}
        }
        pid = ${state.actualPid}
      }`;
    },
    fetch: async (url, init) => {
      assert.equal(url, 'http://127.0.0.1:5555/maintenance');
      assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer fixture-token');
      const body = JSON.parse(String(init?.body));
      events.push(body.action);
      if (body.action === 'acquire' && state.changesAfterAcquire) state.actualPid++;
      return Response.json({ protocol: 1, pid: state.replyPid, active: state.active, owned: true, accepting: false },
        { status: state.status });
    },
  });
  return { control, state, events };
}

test('desktop unloads only the drained standalone launchd job', async t => {
  const { control, state, events } = await fixture(t);
  await control.drainLegacy();
  assert.equal(state.loaded, false);
  assert.deepEqual(events, ['acquire', 'bootout']);
  await control.drainLegacy();
  assert.deepEqual(events, ['acquire', 'bootout']);
});

test('desktop releases admission if work is active or the drained process has changed', async t => {
  const { control, state, events } = await fixture(t);
  state.active = 1;
  await assert.rejects(control.drainLegacy(), /active work/);
  state.active = 0;
  state.replyPid++;
  await assert.rejects(control.drainLegacy(), /different daemon/);
  state.replyPid = state.actualPid;
  state.changesAfterAcquire = true;
  await assert.rejects(control.drainLegacy(), /changed during drain/);
  assert.equal(state.loaded, true);
  assert.deepEqual(events, ['acquire', 'release', 'acquire', 'release', 'acquire', 'release']);
});

test('desktop refuses a conflicting launchd job or a daemon without drain support', async t => {
  const { control, state, events } = await fixture(t);
  state.alternatePath = '/unrelated/service.plist';
  await assert.rejects(control.drainLegacy(), /does not match/);
  state.alternatePath = '';
  state.status = 404;
  await assert.rejects(control.drainLegacy(), /could not confirm a safe drain/);
  assert.equal(state.loaded, true);
  assert.deepEqual(events, ['acquire', 'release']);
});
