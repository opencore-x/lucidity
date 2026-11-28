import test, { beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { uuidv7 } from 'uuidv7';
import { hasDb, setTestEnv, resetDatabase, ALICE, BOB, CAROL } from '../test/harness.js';

describe('repository requests', { skip: !hasDb && 'set TEST_DATABASE_URL' }, () => {
  let app: ReturnType<(typeof import('../app.js'))['createApp']>['app'];
  let projectId: string, destinationId: string;
  const keys = ['luc_pc_request_alice', 'luc_pc_request_bob', 'luc_pc_request_carol'];
  const call = async (key: string, method: string, path = '', body?: unknown) => {
    const response = await app.request(`/api/agent-requests${path}`, { method, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, body: response.status === 204 ? null : await response.json() as any };
  };
  const target = () => ({ workerId: uuidv7(), mode: 'worktree', expectedBranch: 'feature/test', conversationRevision: 'revision-1' });
  const send = async (prompt = 'Review the project plan') => {
    const id = uuidv7();
    assert.equal((await call(keys[1]!, 'POST', '', { id, destinationId, prompt })).status, 201);
    return (await call(keys[0]!, 'GET')).body.requests.find((row: any) => row.id === id);
  };
  beforeEach(async () => {
    setTestEnv();
    const { db } = await import('../lib/db.js');
    await resetDatabase(db as unknown as { execute: (sql: string) => Promise<unknown> });
    const { computerCredentials, projects, projectMembers, computers } = await import('@lucidity/db');
    await db.insert(computerCredentials).values(keys.map((key, i) => ({ id: uuidv7(), userId: [ALICE.id, BOB.id, CAROL.id][i]!, name: 'App', keyHash: createHash('sha256').update(key).digest('hex') })));
    projectId = uuidv7(); destinationId = uuidv7();
    await db.insert(projects).values({ id: projectId, name: 'Shared project', userId: ALICE.id });
    await db.insert(projectMembers).values({ id: uuidv7(), projectId, userId: BOB.id, access: 'edit' });
    await db.insert(computers).values({ userId: ALICE.id, id: 'alice-mac', name: 'Mac mini' });
    app = (await import('../app.js')).createApp().app;
    assert.equal((await call(keys[0]!, 'PUT', '/destinations', { id: destinationId, projectId, computerId: 'alice-mac', repoId: 'opencore/lucidity', enabled: true })).status, 201);
  });
  test('only shared project members discover and submit; identity is server derived', async () => {
    assert.equal((await call(keys[1]!, 'GET')).body.destinations.length, 1);
    assert.equal((await call(keys[2]!, 'GET')).body.destinations.length, 0);
    assert.equal((await call(keys[2]!, 'POST', '', { id: uuidv7(), destinationId, prompt: 'Uninvited' })).status, 403);
    const row = await send('A long prompt\n'.repeat(1000));
    assert.equal(row.sender.id, BOB.id); assert.equal(row.recipient.id, ALICE.id);
    assert.deepEqual((await call(keys[0]!, 'GET', '/pending')).body, { pending: 1, repositories: [{ repoId: 'opencore/lucidity', pending: 1 }] });
    assert.deepEqual((await call(keys[1]!, 'GET', '/pending')).body, { pending: 0, repositories: [] });
    assert.deepEqual((await call(keys[2]!, 'GET', '/pending')).body, { pending: 0, repositories: [] });
    assert.equal(row.prompt, 'A long prompt\n'.repeat(1000));
    assert.equal('email' in row.sender, false);
    assert.equal((await call(keys[2]!, 'GET')).body.requests.length, 0);
    assert.equal((await call(keys[1]!, 'POST', '', { id: uuidv7(), destinationId, prompt: 'Forged', senderId: ALICE.id })).status, 400);
  });
  test('pending counts group by repository and clear only after a confirmed decision', async () => {
    const first = await send(), second = await send();
    destinationId = uuidv7();
    await call(keys[0]!, 'PUT', '/destinations', { id: destinationId, projectId, computerId: 'alice-mac', repoId: 'opencore/tools', enabled: true });
    await send();
    const counts = async () => (await call(keys[0]!, 'GET', '/pending')).body;
    const before = { pending: 3, repositories: [{ repoId: 'opencore/lucidity', pending: 2 }, { repoId: 'opencore/tools', pending: 1 }] };
    assert.deepEqual(await counts(), before);
    await call(keys[0]!, 'GET'); // Reading an inbox is not a decision.
    await call(keys[0]!, 'POST', `/${first.id}/approve`, { digest: '0'.repeat(64), target: target() });
    assert.deepEqual(await counts(), before);
    assert.equal((await call(keys[0]!, 'POST', `/${first.id}/approve`, { digest: first.digest, target: target() })).status, 204);
    assert.equal((await call(keys[0]!, 'POST', `/${second.id}/close`)).status, 204);
    assert.deepEqual(await counts(), { pending: 1, repositories: [{ repoId: 'opencore/tools', pending: 1 }] });
  });
  test('images travel privately with exact approval and cannot be dropped by older clients', async () => {
    const image = { name: 'screen.png', caption: 'Original screen', mediaType: 'image/png',
      dataBase64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jNC8AAAAASUVORK5CYII=' };
    const input = { id: uuidv7(), destinationId, prompt: 'Review the attached screenshot.', images: [image] };
    assert.equal((await call(keys[1]!, 'POST', '', input)).status, 201);
    assert.equal((await call(keys[1]!, 'POST', '', input)).status, 200);
    assert.equal((await call(keys[1]!, 'POST', '', { ...input, images: [{ ...image, caption: 'Different' }] })).status, 409);
    const row = (await call(keys[0]!, 'GET')).body.requests[0];
    assert.equal(row.images[0].name, image.name);
    assert.equal(row.images[0].dataBase64, undefined, 'inbox contains metadata only');
    assert.equal(row.images[0].sha256, createHash('sha256').update(Buffer.from(image.dataBase64, 'base64')).digest('hex'));
    assert.deepEqual((await call(keys[0]!, 'GET', `/${row.id}/images`)).body, [image]);
    assert.deepEqual((await call(keys[1]!, 'GET', `/${row.id}/images`)).body, [image]);
    assert.equal((await call(keys[2]!, 'GET', `/${row.id}/images`)).status, 404);
    const approval = { digest: row.digest, target: target() };
    assert.equal((await call(keys[0]!, 'POST', `/${row.id}/approve`, approval)).status, 409);
    assert.equal((await call(keys[0]!, 'POST', `/${row.id}/approve`, { ...approval, imageProtocol: 1 })).status, 204);
    assert.deepEqual((await call(ALICE.key, 'GET', '/delivery?computerId=alice-mac')).body, []);
    assert.equal((await call(ALICE.key, 'GET', '/delivery?computerId=alice-mac&imageProtocol=1')).body.length, 1);
    const delivery = { computerId: 'alice-mac', digest: row.digest, status: 'delivering' };
    assert.equal((await call(ALICE.key, 'POST', `/${row.id}/delivery`, delivery)).status, 409);
    assert.equal((await call(ALICE.key, 'POST', `/${row.id}/delivery`, { ...delivery, imageProtocol: 1 })).status, 200);
    const { db } = await import('../lib/db.js');
    const { userBlocks } = await import('@lucidity/db');
    await db.insert(userBlocks).values({ id: uuidv7(), userId: BOB.id, blockedUserId: ALICE.id });
    assert.equal((await call(ALICE.key, 'GET', `/${row.id}/images`)).status, 403);
  });
  test('corrupt image bytes fail before storage', async () => {
    const input = { id: uuidv7(), destinationId, prompt: 'Screenshot', images: [{ mediaType: 'image/png', dataBase64: 'YmFk' }] };
    assert.equal((await call(keys[1]!, 'POST', '', input)).status, 400);
    assert.equal((await call(keys[0]!, 'GET')).body.requests.length, 0);
  });
  test('exact prompt approval, account separation, idempotent submission, delivery and private worktree details', async () => {
    const row = await send(), selection = target();
    assert.equal((await call(ALICE.key, 'POST', `/${row.id}/approve`, { digest: row.digest, target: selection })).status, 403);
    assert.equal((await call(keys[1]!, 'POST', `/${row.id}/approve`, { digest: row.digest, target: selection })).status, 404);
    assert.equal((await call(keys[0]!, 'POST', `/${row.id}/approve`, { digest: '0'.repeat(64), target: selection })).status, 409);
    assert.deepEqual((await call(ALICE.key, 'GET', '/delivery?computerId=alice-mac')).body, []);
    assert.equal((await call(keys[0]!, 'POST', `/${row.id}/approve`, { digest: row.digest, target: selection })).status, 204);
    assert.equal((await call(keys[1]!, 'POST', '', { id: row.id, destinationId, prompt: row.prompt })).status, 200);
    assert.equal((await call(keys[1]!, 'POST', '', { id: row.id, destinationId, prompt: 'Changed' })).status, 409);
    assert.equal((await call(keys[1]!, 'GET')).body.requests[0].target, null);
    assert.deepEqual((await call(BOB.key, 'GET', '/delivery?computerId=alice-mac')).body, []);
    assert.equal((await call(ALICE.key, 'POST', `/${row.id}/delivery`, { computerId: 'wrong', digest: row.digest, status: 'queued' })).status, 404);
    for (const status of ['delivering', 'queued', 'delivering', 'queued', 'delivered', 'delivered']) {
      const result = await call(ALICE.key, 'POST', `/${row.id}/delivery`, { computerId: 'alice-mac', digest: row.digest, status });
      assert.equal(result.status, 200);
      if (status === 'queued') assert.equal(result.body.status, 'queued');
      if (status === 'delivering') assert.ok(['delivering', 'queued'].includes(result.body.status));
    }
    assert.equal((await call(keys[1]!, 'GET')).body.requests[0].status, 'delivered');
    assert.deepEqual((await call(ALICE.key, 'GET', '/delivery?computerId=alice-mac')).body, []);
  });
  test('cancellation and delivery race commits one outcome, never both', async () => {
    const row = await send();
    await call(keys[0]!, 'POST', `/${row.id}/approve`, { digest: row.digest, target: target() });
    const results = await Promise.all([call(keys[1]!, 'POST', `/${row.id}/close`), call(ALICE.key, 'POST', `/${row.id}/delivery`, { computerId: 'alice-mac', digest: row.digest, status: 'delivering' })]);
    assert.equal(results.filter(result => result.status < 300).length, 1);
    assert.equal(results.filter(result => result.status === 409).length, 1);
  });
  test('competing approvals keep one immutable destination and reject later retargeting', async () => {
    const row = await send(), selections = [target(), target()];
    const results = await Promise.all(selections.map(selection => call(keys[0]!, 'POST', `/${row.id}/approve`, { digest: row.digest, target: selection })));
    assert.deepEqual(results.map(result => result.status).sort(), [204, 409]);
    const chosen = selections[results.findIndex(result => result.status === 204)];
    const delivered = (await call(ALICE.key, 'GET', '/delivery?computerId=alice-mac')).body[0];
    assert.deepEqual(delivered.target, chosen);
    assert.equal((await call(keys[0]!, 'POST', `/${row.id}/approve`, { digest: row.digest, target: chosen })).status, 204);
    assert.equal((await call(keys[0]!, 'POST', `/${row.id}/approve`, { digest: row.digest, target: target() })).status, 409);
  });
  test('a block after approval prevents execution and hides discovery without exposing worktree details', async () => {
    const row = await send();
    assert.equal((await call(keys[0]!, 'POST', `/${row.id}/approve`, { digest: row.digest, target: target() })).status, 204);
    const { db } = await import('../lib/db.js');
    const { userBlocks } = await import('@lucidity/db');
    await db.insert(userBlocks).values({ id: uuidv7(), userId: BOB.id, blockedUserId: ALICE.id });
    assert.equal((await call(ALICE.key, 'POST', `/${row.id}/delivery`, { computerId: 'alice-mac', digest: row.digest, status: 'delivering' })).status, 403);
    const sent = (await call(keys[1]!, 'GET')).body;
    assert.deepEqual(sent.destinations, []);
    assert.equal(sent.requests[0].target, null);
    assert.equal((await call(BOB.key, 'POST', `/${row.id}/delivery`, { computerId: 'alice-mac', digest: row.digest, status: 'queued' })).status, 404);
    assert.equal((await call(keys[2]!, 'POST', `/${row.id}/close`)).status, 404);
    assert.equal((await call(keys[1]!, 'PUT', '/destinations', { id: destinationId, projectId, computerId: 'alice-mac', repoId: 'opencore/lucidity', enabled: false })).status, 409);
  });
  test('removed membership and disabled repository prevent delivery of an earlier approval', async () => {
    const row = await send();
    await call(keys[0]!, 'POST', `/${row.id}/approve`, { digest: row.digest, target: target() });
    await call(keys[0]!, 'PUT', '/destinations', { id: destinationId, projectId, computerId: 'alice-mac', repoId: 'opencore/lucidity', enabled: false });
    assert.equal((await call(ALICE.key, 'POST', `/${row.id}/delivery`, { computerId: 'alice-mac', digest: row.digest, status: 'queued' })).status, 409);
    await call(keys[0]!, 'PUT', '/destinations', { id: destinationId, projectId, computerId: 'alice-mac', repoId: 'opencore/lucidity', enabled: true });
    const { db } = await import('../lib/db.js');
    const { projectMembers, eq } = await import('@lucidity/db');
    await db.delete(projectMembers).where(eq(projectMembers.projectId, projectId));
    assert.equal((await call(ALICE.key, 'POST', `/${row.id}/delivery`, { computerId: 'alice-mac', digest: row.digest, status: 'queued' })).status, 403);
  });
});
