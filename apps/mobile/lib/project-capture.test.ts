import test from 'node:test';
import assert from 'node:assert/strict';
import { ProjectCaptureQueue, RetryProjectCapture, type ProjectCapture } from './project-capture';
import { projectCaptureStatus } from './project-capture-status';
import type { Availability, ProjectPlanningResult } from '@lucidity/shared';

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const plan = {
  name: 'vacation',
  description: 'Goa on 1 December',
  organizationId: null,
  tasks: [
    {
      title: 'Pack clothes',
      description: null,
      dueDate: null,
      subtasks: [{ title: 'Swimwear', description: null, dueDate: null }],
    },
  ],
};
function fixture(saved: ProjectCapture[] = []) {
  const box = {
    disk: structuredClone(saved),
    online: false,
    plans: [] as ProjectCapture[],
    saves: [] as ProjectCapture[],
    failDisk: false,
    failCreate: false,
    created: 0,
  };
  let number = 0;
  let planner: () => Promise<ProjectPlanningResult> = async () => ({ status: 'ready', plan });
  const queue = new ProjectCaptureQueue({
    storage: {
      async load() {
        return structuredClone(box.disk);
      },
      async save(requests) {
        if (box.failDisk) throw new Error('disk full');
        box.disk = structuredClone([...requests]);
      },
    },
    id: () => `01900000-0000-7000-8000-${String(++number).padStart(12, '0')}`,
    canPlan: () => box.online,
    canSave: () => box.online,
    context: async (request) => ({
      capturedAt: request.capturedAt,
      timeZone: request.timeZone,
      organizationId: null,
      organizations: [],
    }),
    plan: async (request) => {
      box.plans.push(request);
      assert.ok(box.disk.some((row) => row.planId === request.planId && row.context));
      return planner();
    },
    create: async (request) => {
      box.saves.push(request);
      assert.ok(box.disk.find((row) => row.id === request.id)?.plan);
      if (box.failCreate) throw new RetryProjectCapture();
      return { name: plan.name };
    },
    onCreated: () => {
      box.created++;
    },
  });
  return {
    queue,
    box,
    setPlanner: (next: typeof planner) => {
      planner = next;
    },
  };
}

test('offline instructions persist without a raw project, then plan and save on reconnect', async () => {
  const f = fixture();
  const text = 'Create vacation in opencore with packing tasks for Goa. We leave December 1st.';
  const id = await f.queue.enqueue(text, null, 'Asia/Kolkata');
  assert.equal(f.box.disk[0]?.text, text);
  assert.equal(f.box.disk[0]?.state, 'queued');
  assert.equal(f.box.saves.length, 0);
  assert.equal(await f.queue.enqueue(text, null, 'Asia/Kolkata'), id);
  assert.equal(f.box.disk.length, 1);
  const restarted = fixture(f.box.disk);
  restarted.box.online = true;
  await restarted.queue.flush();
  assert.equal(restarted.box.plans.length, 1);
  assert.equal(restarted.box.saves[0]?.id, id);
  assert.equal(restarted.box.saves[0]?.plan?.name, 'vacation');
  assert.equal(restarted.box.disk[0]?.state, 'done');
  assert.equal(restarted.box.created, 1);
});
test('a lost save response retries the same operation and never reruns the planner', async () => {
  const f = fixture();
  await f.queue.enqueue('Create a project for my Goa vacation', null, 'Asia/Kolkata');
  f.box.online = true;
  f.box.failCreate = true;
  await f.queue.flush();
  assert.equal(f.box.disk[0]?.state, 'queued');
  const restarted = fixture(f.box.disk);
  restarted.box.online = true;
  await restarted.queue.flush();
  assert.equal(restarted.box.plans.length, 0);
  assert.equal(restarted.box.saves[0]?.id, f.box.saves[0]?.id);
});
test('clarification and planner errors retain editable input without saving anything', async () => {
  const f = fixture();
  const id = await f.queue.enqueue(
    'Create a project in an unknown organization',
    null,
    'Asia/Kolkata'
  );
  f.setPlanner(async () => ({ status: 'clarify', question: 'Which organization?' }));
  f.box.online = true;
  await f.queue.flush();
  assert.equal(f.box.disk[0]?.state, 'needs_input');
  assert.equal(f.box.saves.length, 0);
  const oldPlanId = f.box.disk[0]?.planId;
  f.box.online = false;
  await f.queue.retry(id, 'Create a personal vacation project');
  assert.notEqual(f.box.disk[0]?.planId, oldPlanId);
  f.setPlanner(async () => {
    throw new Error('Could not interpret');
  });
  f.box.online = true;
  await f.queue.flush();
  assert.equal(f.box.disk[0]?.state, 'failed');
  assert.equal(f.box.saves.length, 0);
});
test('disk failure never claims offline persistence or dispatches the request', async () => {
  const f = fixture();
  f.box.failDisk = true;
  f.box.online = true;
  await assert.rejects(f.queue.enqueue('vacation', null, 'Asia/Kolkata'));
  assert.equal(f.box.saves.length, 0);
  assert.equal(f.queue.getSnapshot().requests.length, 0);
});
test('removing or signing out during planning prevents a later result from creating a project', async () => {
  for (const dispose of [false, true]) {
    const f = fixture();
    let finish!: (value: ProjectPlanningResult) => void;
    f.setPlanner(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    const id = await f.queue.enqueue('Create a Goa vacation project', null, 'Asia/Kolkata');
    f.box.online = true;
    const flushing = f.queue.flush();
    await tick();
    if (dispose) f.queue.dispose();
    else await f.queue.remove(id);
    finish({ status: 'ready', plan });
    await flushing;
    assert.equal(f.box.saves.length, 0);
  }
});
test('simple labels stay available without AI, and progress distinguishes offline from processing', async () => {
  const f = fixture();
  await f.queue.enqueue('vacation', null, 'Asia/Kolkata');
  f.box.online = true;
  await f.queue.flush();
  assert.equal(f.box.plans.length, 0);
  const request = { ...f.box.disk[0]!, state: 'planning' as const, plan: undefined };
  const ready: Availability = { state: 'ready', title: 'ready', detail: '', canSend: true };
  assert.equal(projectCaptureStatus(request, 'online', ready).spinning, true);
  const offline = projectCaptureStatus(request, 'offline', ready);
  assert.equal(offline.spinning, false);
  assert.match(offline.detail!, /sync/);
  assert.doesNotMatch(JSON.stringify(offline), /jev|codex|claude/i);
});

test('an echoed instruction is retained for editing and concurrent retries only use the first edit', async () => {
  const f = fixture();
  const text = 'Create vacation in opencore';
  const id = await f.queue.enqueue(text, null, 'Asia/Kolkata');
  f.setPlanner(async () => ({ status: 'ready', plan: { ...plan, name: text } }));
  f.box.online = true;
  await f.queue.flush();
  assert.equal(f.box.saves.length, 0);
  assert.equal(f.box.disk[0]?.state, 'failed');
  f.box.online = false;
  await Promise.all([f.queue.retry(id, 'Goa packing'), f.queue.retry(id, 'Unwanted second edit')]);
  assert.equal(f.box.disk[0]?.text, 'Goa packing');
});

test('online submission waits for the actual project instead of closing when input is queued', async () => {
  const f = fixture();
  f.box.online = true;
  let finish!: (value: ProjectPlanningResult) => void;
  f.setPlanner(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      })
  );
  let closed = false;
  const submitting = f.queue
    .submit('Create a Goa vacation project', null, 'Asia/Kolkata')
    .then((result) => {
      closed = true;
      return result;
    });
  await tick();
  assert.equal(closed, false);
  assert.equal(f.box.saves.length, 0);
  finish({ status: 'ready', plan });
  assert.equal((await submitting).state, 'done');
  assert.equal(f.box.created, 1);
});

test('a second request submitted during planning is processed without waiting for the next timer', async () => {
  const f = fixture();
  f.box.online = true;
  let finish!: (value: ProjectPlanningResult) => void;
  f.setPlanner(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      })
  );
  const first = f.queue.submit('Create a Goa vacation project', null, 'Asia/Kolkata');
  await tick();
  const second = f.queue.submit('Work', null, 'Asia/Kolkata');
  await tick();
  finish({ status: 'ready', plan });
  const result = await Promise.all([first, second]);
  assert.deepEqual(
    result.map((request) => request.state),
    ['done', 'done']
  );
  assert.equal(f.box.saves.length, 2);
});

test('offline submission stays durable and a failed request can be revised in the composer', async () => {
  const f = fixture();
  const saved = await f.queue.submit('Create a Goa vacation project', null, 'Asia/Kolkata');
  assert.equal(saved.state, 'queued');
  assert.equal(f.box.saves.length, 0);
  f.box.online = true;
  f.setPlanner(async () => {
    throw new Error('Try a clearer project name');
  });
  await assert.rejects(
    f.queue.submit(saved.text, null, 'Asia/Kolkata', saved.id),
    /clearer project name/
  );
  assert.equal(f.box.disk[0]?.state, 'failed');
  const result = await f.queue.submit('vacation', null, 'Asia/Kolkata', saved.id);
  assert.equal(result.id, saved.id);
  assert.equal(result.text, 'vacation');
  assert.equal(result.state, 'done');
  assert.equal(f.box.disk.length, 1);
});
