import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { URL } from 'node:url';
import ts from 'typescript';

type State = { state: string; canSend: boolean; title: string; detail: string };

function check(states: State[], takeOver: () => Promise<void> = async () => {}) {
  let taken = 0;
  const mocks: Record<string, unknown> = {
    '@/hooks/useOutbox': { queuesFor: (available: State) => available.state === 'offline' },
    '@/lib/roomClient': { getSharedRoomClient: () => ({
      availability: () => states.length > 1 ? states.shift() : states[0],
      snapshot: () => ({ yielded: false }),
      useHereForSend: async () => { taken++; await takeOver(); },
    }) },
    '@/stores/computerStore': { useComputerStore: { getState: () => ({ presence: { computer: { id: 'mac' } } }) } },
  };
  const output = ts.transpileModule(readFileSync(new URL('./readyToSend.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports = {} as { readyToSend: (feature: 'code') => Promise<string | undefined> };
  new Function('exports', 'require', output)(exports, (name: string) => {
    assert.ok(name in mocks, `Unexpected dependency: ${name}`);
    return mocks[name];
  });
  return exports.readyToSend('code').then(problem => ({ problem, taken }));
}

const ready: State = { state: 'ready', canSend: true, title: '', detail: '' };
const elsewhere: State = { state: 'other_device', canSend: false, title: 'In use', detail: 'On another device.' };

test('takes control from another device before sending', async () => {
  assert.deepEqual(await check([ready]), { problem: undefined, taken: 0 });
  assert.deepEqual(await check([elsewhere, ready]), { problem: undefined, taken: 1 });
  assert.deepEqual(await check([elsewhere], async () => { throw new Error('Could not take control.'); }),
    { problem: 'Could not take control.', taken: 1 });
});

test('allows the offline queue and explains any other refusal', async () => {
  assert.deepEqual(await check([{ state: 'offline', canSend: false, title: 'Offline', detail: 'Asleep.' }]), { problem: undefined, taken: 0 });
  assert.deepEqual(await check([{ state: 'provider', canSend: false, title: 'Sign in needed', detail: 'Open Claude.' }]),
    { problem: 'Sign in needed. Open Claude.', taken: 0 });
});
