import test from 'node:test';
import assert from 'node:assert/strict';
import type { WorkspaceCommand, WorkspaceSnapshot } from '@lucidity/shared';
import type { CheckoutContext } from './checkoutHistory';
import { readCheckoutHead } from './checkoutMigration';

const command: WorkspaceCommand = { action: 'history', checkout: true, repoId: 'repo', open: true };
const messages = [{ id: 'legacy', role: 'lucid' as const, text: 'Saved answer' }];
const empty = (): WorkspaceSnapshot => ({ workers: [], runs: [], checkout: { repoId: 'repo', conversationId: 'main', revision: '0' } });

function fixture() {
  let context: CheckoutContext | undefined, writable = false, active = true;
  let remote = empty();
  const commands: WorkspaceCommand[] = [], preserved: CheckoutContext[] = [];
  const options = {
    command, computerId: 'mac', cached: messages, resume: 'original-session',
    active: () => active, canImport: () => writable,
    fetch: async (input: WorkspaceCommand) => {
      commands.push(input);
      if (input.action === 'import') {
        assert.equal(preserved.at(-1)?.legacyImport?.attempted, true, 'intent is saved before dispatch');
        remote = { ...empty(), legacyMessages: input.legacy!.messages, checkout: { ...empty().checkout!, resume: input.legacy!.resume } };
      }
      return remote;
    },
    preserve: async (value: CheckoutContext) => { context = structuredClone(value); preserved.push(context); },
  };
  return { options, commands, preserved, context: () => context, remote: (value: WorkspaceSnapshot) => { remote = value; },
    setActive: (value: boolean) => { active = value; }, setWritable: (value: boolean) => { writable = value; },
    refresh: async () => {
      const result = await readCheckoutHead({ ...options, context, resume: context ? undefined : options.resume });
      if (result) context = structuredClone(result.context);
      return result;
    } };
}

test('observer reads preserve migration eligibility and original resume across refresh and restart', async () => {
  const f = fixture();
  await f.refresh();
  await f.refresh();
  const restored = JSON.parse(JSON.stringify(f.context())) as CheckoutContext;
  assert.equal(restored.legacyImport?.resume, 'original-session');
  assert.deepEqual(restored.legacyImport?.messages, messages);
  assert.equal(f.commands.some(input => input.action === 'import'), false);
  f.setWritable(true);
  const result = await readCheckoutHead({ ...f.options, context: restored, cached: [], resume: undefined });
  assert.deepEqual(f.commands.find(input => input.action === 'import')?.legacy, { messages, resume: 'original-session' });
  assert.equal(result?.context.legacyImport, undefined);
  assert.equal(result?.snapshot.checkout?.resume, 'original-session');
});

test('an uncertain import is not replayed after restart and is reconciled by saved history', async () => {
  const f = fixture(); f.setWritable(true);
  const fetch = f.options.fetch;
  f.options.fetch = async input => {
    const result = await fetch(input);
    if (input.action === 'import') throw new Error('Acknowledgement lost');
    return result;
  };
  await assert.rejects(f.refresh(), /Acknowledgement lost/);
  const restored = JSON.parse(JSON.stringify(f.context())) as CheckoutContext;
  const result = await readCheckoutHead({ ...f.options, context: restored, cached: [], resume: undefined });
  assert.equal(result?.context.legacyImport, undefined);
  assert.equal(f.commands.filter(input => input.action === 'import').length, 1);
  f.remote(empty());
  const uncertain = await readCheckoutHead({ ...f.options, context: restored, cached: [], resume: undefined });
  assert.equal(uncertain?.context.legacyImport?.resume, 'original-session');
  assert.equal(f.commands.filter(input => input.action === 'import').length, 1, 'absence is not permission to replay');
});

test('identity changes during the initial read or intent persistence cannot send an import', async () => {
  for (const phase of ['history', 'preserve']) {
    const f = fixture(); f.setWritable(true);
    if (phase === 'history') {
      const fetch = f.options.fetch;
      f.options.fetch = async input => { const result = await fetch(input); f.setActive(false); return result; };
    } else {
      const preserve = f.options.preserve;
      f.options.preserve = async context => { await preserve(context); f.setActive(false); };
    }
    assert.equal(await f.refresh(), undefined);
    assert.equal(f.commands.some(input => input.action === 'import'), false);
  }
});

test('read state from another computer or a cleared revision cannot import the old cache', async () => {
  const f = fixture(); f.setWritable(true);
  const legacyImport = { messages, resume: 'original-session' };
  for (const context of [
    { computerId: 'other', revision: '0', legacyImport },
    { computerId: 'mac', revision: 'cleared', legacyImport },
  ]) {
    const result = await readCheckoutHead({ ...f.options, context });
    assert.equal(result?.context.legacyImport, undefined);
  }
  assert.equal(f.commands.some(input => input.action === 'import'), false);
});

test('write control or persistence failure leaves local history available without dispatch', async () => {
  const f = fixture(); f.setWritable(true);
  const preserve = f.options.preserve;
  f.options.preserve = async context => { await preserve(context); f.setWritable(false); };
  const result = await f.refresh();
  assert.equal(result?.context.legacyImport?.attempted, false);
  assert.equal(result?.context.legacyImport?.resume, 'original-session');
  assert.equal(f.commands.some(input => input.action === 'import'), false);
  f.setWritable(true);
  f.options.preserve = async () => { throw new Error('Disk full'); };
  await assert.rejects(f.refresh(), /Disk full/);
  assert.equal(f.commands.some(input => input.action === 'import'), false);
});
