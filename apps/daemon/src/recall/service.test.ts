import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RuntimeStore } from '../runtimeStore.js';
import { ConversationRecall } from './conversations.js';
import { ProjectRecall } from './projects.js';
import { RecallService } from './service.js';

test('forget suppresses supporting project search hits as well as source reads', async t => {
  const root = mkdtempSync(join(tmpdir(), 'recall-service-')), store = new RuntimeStore(join(root, 'runtime.sqlite'));
  t.after(() => { store.close(); rmSync(root, { recursive: true, force: true }); });
  const project = { id: 'project', name: 'Architecture', description: 'Preserve the existing integration.' };
  const service = new RecallService(new ConversationRecall(store, { recallScope: () => 'fixture', recallDocuments: () => [] },
    () => ({ apiUrl: 'https://fixture.invalid', apiKey: 'fixture' })), new ProjectRecall(async <T>(path: string): Promise<T> => {
      if (path === '/api/projects/project') return project as T;
      if (path.startsWith('/api/tasks?')) return { tasks: [], total: 0, hasMore: false } as T;
      if (path.startsWith('/api/milestones?')) return [] as T;
      throw new Error('Unexpected fixture path');
    }));
  service.enableMemory(store, root);
  const query = { query: 'Architecture', projectId: project.id };
  const source = (await service.project(query)).hits[0]!;
  const saved = (await service.memory({ action: 'remember', operationId: randomUUID(), projectId: project.id,
    key: 'Architecture', text: project.description, certainty: 'explicit', sources: [{ id: source.id, revision: source.revision }] })).memories[0]!;
  await service.memory({ action: 'forget', operationId: randomUUID(), projectId: project.id, id: saved.id, expectedVersion: saved.version });
  assert.deepEqual((await service.project(query)).hits, []);
  assert.equal((await service.read(source.id, source.revision)).status, 'unavailable');
  assert.equal(project.description, 'Preserve the existing integration.', 'forgetting does not delete the live original');
});
