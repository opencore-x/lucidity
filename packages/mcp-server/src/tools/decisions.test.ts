import test from 'node:test';
import assert from 'node:assert/strict';
import { decisionSetFromToolResult } from '@lucidity/shared';
import { decisionReceipt } from './decisions.js';

const input = {
  title: 'Task cleanup',
  groups: [{
    id: 'built', title: 'Already built',
    choices: [{ id: 'keep', label: 'Keep' }, { id: 'close', label: 'Close task', effect: 'complete_task' }],
    items: [{ id: 't1', title: 'Scroll-edge fade', taskId: '019fb4bc-0a65-78e6-87fa-095989da3078', suggested: 'close' }],
  }],
};

test('present_decisions returns a set the chat can read back', () => {
  const receipt = decisionReceipt(input, () => '01900000-0000-4000-8000-000000000001');
  assert.equal(receipt.set.groups[0]!.choices[0]!.effect, 'none');
  assert.deepEqual(decisionSetFromToolResult([{ type: 'text', text: JSON.stringify(receipt) }]), receipt.set);
});

test('an unanswerable set is refused with the reason', () => {
  const broken = structuredClone(input) as any;
  delete broken.groups[0].items[0].taskId;
  assert.throws(() => decisionReceipt(broken), /needs a taskId/);
});
