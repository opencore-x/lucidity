import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { RepositoryDestinationInputSchema, RepositoryRequestInputSchema, RepositoryRequestApprovalSchema, ParticipantIdentitySchema } from '@lucidity/shared';
import { repositoryDestinations as destinations, repositoryRequests as requests, repositoryRequestImages, users, projects, computers, eq, and, or, inArray, desc, sql } from '@lucidity/db';
import { db, withDatabaseTransaction } from '../lib/db.js';
import { getCurrentUser } from '../lib/auth.js';
import { devicePrincipal } from '../lib/devicePrincipal.js';
import { isComputerKey } from '../lib/computerHostAuth.js';
import { accessibleProjectIds, assertProjectMembership } from '../lib/authz.js';
import { socialMutation, assertSocialContact } from '../lib/messagingSafety.js';
import { badRequestError, createError, notFoundError } from '../lib/errors.js';

const router = new Hono();
router.use('*', bodyLimit({ maxSize: 8_420_000, onError: c => c.json({ error: 'Request is too large.' }, 413) }));
router.use('*', socialMutation);
const conflict = (message: string) => createError('CONFLICT', message, 409);
async function appUser(c: Parameters<typeof getCurrentUser>[0]) {
  const user = await getCurrentUser(c);
  const auth = devicePrincipal(c);
  if (!auth || auth.authKind === 'api-key' || (auth.authKind === 'credential' && await isComputerKey(user.id, auth.principal))) throw createError('FORBIDDEN', 'Use an app sign-in to approve or share a repository.', 403);
  return user;
}
function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw badRequestError('Invalid request details. Refresh and try again.');
  return result.data;
}
async function destination(id: string) {
  const [row] = await db.select().from(destinations).where(eq(destinations.id, id));
  if (!row) throw notFoundError('Repository is unavailable.');
  return row;
}
async function eligible(row: typeof destinations.$inferSelect, senderId: string) {
  if (!row.enabled) throw conflict('This repository is no longer accepting requests.');
  await assertProjectMembership(row.ownerId, row.projectId);
  await assertProjectMembership(senderId, row.projectId);
  await assertSocialContact(senderId, row.ownerId);
  const [computer] = await db.select().from(computers).where(eq(computers.userId, row.ownerId));
  if (computer?.id !== row.computerId) throw conflict('The repository’s computer is no longer paired.');
}
async function requestRow(id: string, userId: string) {
  const [row] = await db.select().from(requests).where(and(eq(requests.id, parse(z.uuid(), id)), or(eq(requests.senderId, userId), eq(requests.recipientId, userId))));
  if (!row) throw notFoundError('Request is unavailable.');
  return row;
}
async function present(rows: Array<typeof requests.$inferSelect>, viewer: string) {
  if (!rows.length) return [];
  const ds = await db.select({ destination: destinations, name: projects.name }).from(destinations).innerJoin(projects, eq(destinations.projectId, projects.id)).where(inArray(destinations.id, rows.map(row => row.destinationId)));
  const people = await db.select().from(users).where(inArray(users.id, [...new Set(rows.flatMap(row => [row.senderId, row.recipientId]))]));
  const person = (id: string) => ParticipantIdentitySchema.parse(people.find(row => row.id === id));
  return rows.flatMap(row => {
    const d = ds.find(item => item.destination.id === row.destinationId);
    return d ? [{ id: row.id, destinationId: row.destinationId, prompt: row.prompt, images: row.images, digest: row.digest, status: row.status,
      sender: person(row.senderId), recipient: person(row.recipientId), repoId: d.destination.repoId, projectName: d.name,
      computerId: d.destination.computerId, createdAt: row.createdAt.toISOString(), target: viewer === row.recipientId ? row.target : null }] : [];
  });
}
router.get('/pending', async c => {
  const user = await getCurrentUser(c);
  const repositories = await db.select({ repoId: destinations.repoId, pending: sql<number>`count(*)::int` }).from(requests)
    .innerJoin(destinations, eq(requests.destinationId, destinations.id))
    .where(and(eq(requests.recipientId, user.id), eq(requests.status, 'pending')))
    .groupBy(destinations.repoId).orderBy(destinations.repoId);
  return c.json({ pending: repositories.reduce((total, row) => total + row.pending, 0), repositories });
});
router.get('/', async c => {
  const user = await getCurrentUser(c);
  const ids = await accessibleProjectIds(user.id, 'read');
  const projectRows = ids.length ? await db.select({ id: projects.id, name: projects.name }).from(projects).where(inArray(projects.id, ids)) : [];
  const shared = ids.length ? await db.select({ destination: destinations, owner: users, projectName: projects.name }).from(destinations)
    .innerJoin(users, eq(users.id, destinations.ownerId)).innerJoin(projects, eq(projects.id, destinations.projectId))
    .where(and(inArray(destinations.projectId, ids), or(eq(destinations.ownerId, user.id), eq(destinations.enabled, true)))) : [];
  const visible = [];
  for (const item of shared) {
    try { if (item.destination.ownerId !== user.id) await eligible(item.destination, user.id); }
    catch { continue; }
    visible.push({ id: item.destination.id, projectId: item.destination.projectId, computerId: item.destination.computerId,
      repoId: item.destination.repoId, enabled: item.destination.enabled, owner: ParticipantIdentitySchema.parse(item.owner), projectName: item.projectName });
  }
  // Active requests cannot be pushed out of the inbox by a long completed history.
  const rows = await db.select().from(requests).where(and(or(eq(requests.senderId, user.id), eq(requests.recipientId, user.id)),
    or(inArray(requests.status, ['pending', 'approved', 'delivering', 'queued']), sql`${requests.updatedAt} > now() - interval '30 days'`)))
    .orderBy(sql`case when ${requests.status} in ('pending', 'approved', 'delivering', 'queued') then 0 else 1 end`, desc(requests.createdAt)).limit(200);
  return c.json({ requests: await present(rows, user.id), destinations: visible, projects: projectRows });
});
router.put('/destinations', async c => {
  const user = await appUser(c), input = parse(RepositoryDestinationInputSchema, await c.req.json());
  await assertProjectMembership(user.id, input.projectId);
  const [computer] = await db.select().from(computers).where(eq(computers.userId, user.id));
  if (computer?.id !== input.computerId) throw conflict('Choose a repository on your paired computer.');
  const [existing] = await db.select().from(destinations).where(or(eq(destinations.id, input.id), and(eq(destinations.ownerId, user.id), eq(destinations.projectId, input.projectId), eq(destinations.computerId, input.computerId), eq(destinations.repoId, input.repoId))));
  if (existing) {
    if (existing.ownerId !== user.id || existing.projectId !== input.projectId || existing.repoId !== input.repoId || existing.computerId !== input.computerId) throw conflict('This repository identity has changed.');
    await db.update(destinations).set({ enabled: input.enabled }).where(eq(destinations.id, existing.id));
    return c.json({ id: existing.id });
  }
  await db.insert(destinations).values({ ...input, ownerId: user.id });
  return c.json({ id: input.id }, 201);
});
router.post('/', async c => {
  const user = await appUser(c), input = parse(RepositoryRequestInputSchema, await c.req.json());
  const d = await destination(input.destinationId);
  await eligible(d, user.id);
  if (d.ownerId === user.id) throw badRequestError('Send your own prompts directly to a worktree.');
  const images = (input.images ?? []).map(({ dataBase64, ...metadata }) => {
    const bytes = Buffer.from(dataBase64, 'base64');
    const signature = metadata.mediaType === 'image/png' ? bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
      : metadata.mediaType === 'image/jpeg' ? bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
      : metadata.mediaType === 'image/gif' ? /^GIF8[79]a$/.test(bytes.subarray(0, 6).toString())
      : bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP';
    if (!signature || bytes.toString('base64') !== dataBase64) throw badRequestError('An image is unreadable. Remove it and attach it again.');
    return { ...metadata, sha256: createHash('sha256').update(bytes).digest('hex') };
  });
  const [previous] = await db.select().from(requests).where(eq(requests.id, input.id));
  if (previous) {
    if (previous.senderId !== user.id || previous.destinationId !== input.destinationId || previous.prompt !== input.prompt || !isDeepStrictEqual(previous.images, images)) throw conflict('This request was already sent with different content.');
    return c.json({ id: previous.id });
  }
  const [{ count }] = await db.select({ count: sql<number>`count(*)::int` }).from(requests).where(and(eq(requests.senderId, user.id), sql`${requests.createdAt} > now() - interval '1 day'`));
  if (count >= 50) throw createError('RATE_LIMITED', 'You have sent 50 requests today. Try again tomorrow.', 429);
  const digest = createHash('sha256').update(JSON.stringify([input.id, input.destinationId, user.id, input.prompt, ...(images.length ? [images] : [])])).digest('hex');
  await withDatabaseTransaction(async () => {
    await db.insert(requests).values({ ...input, images, senderId: user.id, recipientId: d.ownerId, digest });
    if (images.length) await db.insert(repositoryRequestImages).values({ requestId: input.id, payload: input.images! });
  });
  return c.json({ id: input.id }, 201);
});
router.post('/:id/approve', async c => {
  const user = await appUser(c), input = parse(RepositoryRequestApprovalSchema, await c.req.json());
  const row = await requestRow(c.req.param('id'), user.id);
  if (row.recipientId !== user.id) throw notFoundError('Request is unavailable.');
  if (row.digest !== input.digest) throw conflict('The prompt changed. Review it again.');
  if (row.images.length && input.imageProtocol !== 1) throw conflict('Update Lucidity to review the attached images before approving.');
  if (row.status === 'approved' && isDeepStrictEqual(row.target, input.target)) return c.body(null, 204);
  if (row.status !== 'pending') throw conflict('This request has already been handled.');
  await eligible(await destination(row.destinationId), row.senderId);
  await db.update(requests).set({ status: 'approved', target: input.target, updatedAt: new Date() }).where(eq(requests.id, row.id));
  return c.body(null, 204);
});
router.get('/:id/images', async c => {
  const user = await getCurrentUser(c), row = await requestRow(c.req.param('id'), user.id);
  // Account membership, blocks and repository withdrawal also revoke image access.
  await eligible(await destination(row.destinationId), row.senderId);
  const [stored] = await db.select().from(repositoryRequestImages).where(eq(repositoryRequestImages.requestId, row.id));
  if (row.images.length && !stored) throw notFoundError('Images are unavailable. Ask the sender to attach them again.');
  return c.json(stored?.payload ?? []);
});
router.post('/:id/close', async c => {
  const user = await appUser(c), row = await requestRow(c.req.param('id'), user.id);
  const status = row.senderId === user.id ? 'cancelled' : 'declined';
  if (row.status === status) return c.body(null, 204);
  if (!['pending', 'approved'].includes(row.status)) throw conflict('The request has already entered the worktree queue.');
  await db.update(requests).set({ status, updatedAt: new Date() }).where(eq(requests.id, row.id));
  return c.body(null, 204);
});
// Only the recipient account's computer retrieves executable requests. No agent output is returned to the sender.
router.get('/delivery', async c => {
  const user = await getCurrentUser(c), computerId = c.req.query('computerId');
  const rows = await db.select({ request: requests }).from(requests).innerJoin(destinations, eq(destinations.id, requests.destinationId))
    .where(and(eq(requests.recipientId, user.id), eq(destinations.computerId, computerId ?? ''), inArray(requests.status, ['approved', 'delivering', 'queued']),
      ...(c.req.query('imageProtocol') === '1' ? [] : [sql`jsonb_array_length(${requests.images}) = 0`]))).orderBy(requests.createdAt).limit(100);
  return c.json(await present(rows.map(row => row.request), user.id));
});
router.post('/:id/delivery', async c => {
  const user = await getCurrentUser(c), input = parse(z.object({ computerId: z.string(), digest: z.string(), imageProtocol: z.literal(1).optional(), status: z.enum(['delivering', 'queued', 'delivered', 'unavailable']) }).strict(), await c.req.json());
  const row = await requestRow(c.req.param('id'), user.id), d = await destination(row.destinationId);
  if (row.recipientId !== user.id || d.computerId !== input.computerId) throw notFoundError('Request is unavailable.');
  if (row.digest !== input.digest || !row.target) throw conflict('Approval does not match this request.');
  if (row.images.length && input.imageProtocol !== 1) throw conflict('Update the paired computer to receive images with this request.');
  if (!['approved', 'delivering', 'queued', 'delivered'].includes(row.status)) throw conflict('This request is no longer approved.');
  if (input.status !== 'unavailable') await eligible(d, row.senderId);
  if (input.status === 'delivered' && !['queued', 'delivered'].includes(row.status)) throw conflict('Queue the request before delivery.');
  if (input.status === 'delivering' && row.status === 'queued') return c.json((await present([row], user.id))[0]);
  if (row.status !== 'delivered') await db.update(requests).set({ status: input.status, updatedAt: new Date() }).where(eq(requests.id, row.id));
  return c.json((await present([{ ...row, status: row.status === 'delivered' ? row.status : input.status }], user.id))[0]);
});
export default router;
