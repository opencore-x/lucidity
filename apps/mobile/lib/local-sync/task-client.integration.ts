import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { PowerSyncDatabase } from '@powersync/node';
import { taskSyncSchema } from './task-schema';
import { registerTaskRuntime } from './task-runtime';
import { localTasksApi, localProjectsApi, localMilestonesApi, trashLocalTask, restoreLocalDeletion } from './task-client';
import { readTaskProfile, writeTaskProfile } from './task-profile';

test('app task facade reads and saves offline context across an account database restart', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'lucidity-task-client-'));
  const open = async (file: string) => {
    const database = new PowerSyncDatabase({ schema: taskSyncSchema, database: { dbFilename: join(directory, file) } });
    await database.init();
    return database;
  };
  const profile = { id: '01900000-0000-7000-8000-0000000000a1', name: 'Alice', email: 'alice@example.test', handle: 'alice', avatarUrl: null, bio: 'Saved profile' };
  let database = await open('alice.sqlite');
  let release = registerTaskRuntime({ database, userId: profile.id, assertActive() {} });
  t.after(async () => { release(); await database.close(); await rm(directory, {recursive: true, force: true}); });
  assert.equal(await readTaskProfile(database), null);
  await writeTaskProfile(database, profile);
  assert.equal((await database.getUploadQueueStats()).count, 0, 'profile storage never uploads');
  const project = await localProjectsApi.create({name: 'Offline project'});
  const milestone = await localMilestonesApi.create({projectId: project.id, name: 'Offline milestone'});
  const parent = await localTasksApi.create({title: 'Offline parent', projectId: project.id, milestoneId: milestone.id});
  const child = await localTasksApi.create({title: 'Offline child', parentTaskId: parent.id});
  assert.equal(child.projectId, project.id);
  assert.equal((await localTasksApi.get(parent.id)).subtaskTotal, 1);
  await localTasksApi.update(parent.id, {title: 'Saved edit'});
  await localTasksApi.complete(parent.id, 'completed');
  const deleted = await trashLocalTask(parent.id);
  assert.deepEqual(new Set(deleted.deletedIds), new Set([parent.id, child.id]));
  assert.equal(await localTasksApi.find(child.id), null);
  release(); await database.close(); database = await open('alice.sqlite');
  release = registerTaskRuntime({ database, userId: profile.id, assertActive() {} });
  assert.deepEqual(await readTaskProfile(database), profile);
  assert.equal((await localTasksApi.trash()).tasks.length, 2);
  assert.equal((await restoreLocalDeletion(parent.id, deleted.operationId)).tasks.length, 2);
  assert.equal((await localTasksApi.get(parent.id)).title, 'Saved edit');
  assert.equal((await localTasksApi.get(parent.id)).status, 'completed');
  assert.equal((await localTasksApi.search('Saved')).tasks[0].id, parent.id);
  assert.deepEqual(await localTasksApi.countsByProject(), [{projectId: project.id, total: 1, completed: 1}]);
  assert.equal((await localMilestonesApi.progress(milestone.id)).percent, 100);
  assert.equal((await localProjectsApi.list())[0].id, project.id);
  assert.ok((await database.getUploadQueueStats()).count > 0);
  const bob = await open('bob.sqlite');
  try {
    const removeBob = registerTaskRuntime({database: bob, userId: '01900000-0000-7000-8000-0000000000b1', assertActive() {}});
    release();
    assert.deepEqual(await localTasksApi.list({}), []);
    assert.equal(await localTasksApi.find(parent.id), null);
    assert.equal(await readTaskProfile(bob), null);
    removeBob();
  } finally { await bob.close(); }
});
