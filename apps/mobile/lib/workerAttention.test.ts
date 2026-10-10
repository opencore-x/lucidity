import test from 'node:test';
import assert from 'node:assert/strict';
import type { WorkerLane } from '@/hooks/useWorktrees';
import { workerNeedsAttention, workerReceipt } from './workerAttention';

const lane = (): WorkerLane => ({workerId:'worker', repoId:'repo', title:'Delhi', brief:'', status:'review', messages:[]});
test('new and read workers do not advertise completed work', () => {
  const worker = lane();
  assert.equal(workerNeedsAttention(worker), false);
  worker.messages.push({id:'local',requestId:'run',role:'lucid',text:'Done',state:'done'});
  assert.equal(workerNeedsAttention(worker), true);
  assert.equal(workerNeedsAttention(worker,'worker'), false);
  worker.readThrough = workerReceipt(worker.messages[0]);
  worker.messages[0].id = 'run:reply';
  assert.equal(workerNeedsAttention(worker), false, 'history reconstruction preserves read state');
  worker.messages.push({id:'second',requestId:'run2',role:'lucid',text:'',state:'error'});
  assert.equal(workerNeedsAttention(worker), true);
  worker.archived=true;
  assert.equal(workerNeedsAttention(worker), false);
});
test('permissions require attention while active; cancelled work does not', () => {
  const worker=lane();
  worker.messages.push({id:'reply',requestId:'run',role:'lucid',text:'',state:'streaming',approvals:[{id:'approval',requestId:'run',toolName:'Shell'}]});
  assert.equal(workerNeedsAttention(worker),true);
  worker.messages[0]={...worker.messages[0],approvals:undefined,state:'cancelled'};
  assert.equal(workerNeedsAttention(worker),false);
});
