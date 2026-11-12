import { PersonalRecall } from './personal.js';
import { recallCommand } from './command.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, symlinkSync } from 'node:fs';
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

test('note citations bind the exact returned content to its vault, account and original source', async t => {
  const root = mkdtempSync(join(tmpdir(), 'note-citations-'));
  const vault = join(root, 'notes'); mkdirSync(vault);
  const store = new RuntimeStore(join(root, 'runtime.sqlite'));
  t.after(() => { store.close(); rmSync(root, { recursive: true, force: true }); });
  let apiKey = 'fixture';
  const noApi = async <T>(): Promise<T> => { throw new Error('No API reads for notes'); };
  const service = new RecallService(new ConversationRecall(store, { recallScope: () => 'fixture', recallDocuments: () => [] },
    () => ({ apiUrl: 'https://fixture.invalid', apiKey })), new ProjectRecall(noApi), new PersonalRecall(noApi, vault), 'computer');
  service.enableMemory(store, join(root, 'memory'));
  const path = 'Choice.md', content = '# Choice\nKeep the original wording.\n' + 'Long note. '.repeat(1500);
  writeFileSync(join(vault, path), content);
  const revision = createHash('sha256').update(content).digest('hex');
  const command = { action: 'note-source', path, revision, vaultPath: vault };
  const result = await recallCommand(service, command);
  assert.ok('document' in result);
  assert.equal(result.document.text, content, 'citation lookup must validate the full note, not a paginated excerpt');
  assert.equal(result.document.revision, revision);
  assert.equal(result.document.authority, 'original');
  const href = new URL(result.document.href!);
  assert.equal(href.searchParams.get('revision'), revision);
  assert.equal(href.searchParams.get('id'), result.document.id);
  assert.equal(href.searchParams.get('computer'), 'computer');
  assert.equal(href.searchParams.get('owner'), service.binding());
  const searched = await service.personalSearch('notes', { query: 'original wording' });
  assert.equal(searched.hits[0]!.href, result.document.href);
  assert.deepEqual(await service.read(result.document.id, revision), result);
  assert.equal(service.noteSource(path, revision, root).status, 'unavailable');
  for (const excluded of ['.hidden.md', 'MEMORY.md', '../outside.md']) {
    writeFileSync(join(vault, excluded), content);
    assert.equal(service.noteSource(excluded, revision, vault).status, 'unavailable');
  }
  symlinkSync(join(root, 'outside.md'), join(vault, 'escape.md'));
  assert.equal(service.noteSource('escape.md', revision, vault).status, 'unavailable');
  writeFileSync(join(vault, path), 'New wording');
  assert.equal(service.noteSource(path, revision, vault).status, 'changed');
  assert.equal((await service.read(result.document.id, revision)).status, 'changed');
  rmSync(join(vault, path));
  assert.equal(service.noteSource(path, revision, vault).status, 'unavailable');
  writeFileSync(join(vault, path), content);
  const memory = (await service.memory({ action: 'remember', operationId: randomUUID(), key: 'Note choice',
    text: 'Keep the original wording.', certainty: 'explicit', sources: [{ id: result.document.id, revision }] })).memories[0]!;
  const memoryContext = JSON.parse((await service.memoryContext('original wording'))!);
  assert.equal(memoryContext.memories[0].sources[0].href, result.document.href);
  assert.equal(memoryContext.memories[0].sources[0].revision, revision);
  await service.memory({ action: 'forget', operationId: randomUUID(), id: memory.id, expectedVersion: memory.version });
  assert.equal(service.noteSource(path, revision, vault).status, 'unavailable');
  apiKey = 'another-account';
  assert.throws(() => service.noteSource(path, revision, vault), /another pairing/);
});
