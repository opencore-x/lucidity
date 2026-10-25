import { Hono } from 'hono';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { uuidv7 } from 'uuidv7';
import { JevDecisionClient, routeRepository, type DecisionClient } from '@lucidity/decisions';
import { RepositoryCandidateSchema, ROUTING_CONSENT_VERSION, type InvocationRouting, type RepositoryRoutingResult } from '@lucidity/shared';
import { reviewRepositoryRouting } from '../lib/repositoryRoutingReview.js';
import { repositoryLearning, repositoryScopes, saveRepositoryAssociation } from '../lib/repositoryLearning.js';
import { computers, repositoryAssociations, and, eq, repositoryRoutingConsents } from '@lucidity/db';
import { db } from '../lib/db.js';
import { callerUsedApiKey, getCurrentUser } from '../lib/auth.js';
import { aiConsentState } from '../lib/aiConsent.js';
import { FastAiLimitError, meteredDecisionClient } from '../lib/fastAiUsage.js';
import { privateInvocation } from '../lib/lucidInvocations.js';
import { assertRoutingComputer, currentRoutingContext, ownedInvocation, routingConflict, routingConsent, routingOf, routingTransaction, saveRouting, writeRoutingEvent } from '../lib/repositoryRouting.js';
import { smartCaptureConfig } from '../smartCapture/config.js';
import { badRequestError } from '../lib/errors.js';

function validated<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw badRequestError('Invalid repository-routing request.');
  return parsed.data;
}

const DecideSchema = z.object({ claimToken: z.uuid(), computerId: z.uuid(), revision: z.number().int().nonnegative(),
  candidates: z.array(RepositoryCandidateSchema).max(100).refine((repos) => new Set(repos.map((repo) => repo.id)).size === repos.length) }).strict();
const ChangeSchema = z.object({ commandId: z.uuid(), revision: z.number().int().nonnegative(),
  repositoryId: z.string().min(1).max(200).optional(),
  claimToken: z.uuid().optional(), computerId: z.uuid().optional(),
  reason: z.string().trim().min(1).max(1000), evidence: z.array(z.string().max(500)).max(8).default([]),
}).strict();
const ProgressSchema = z.object({ claimToken: z.uuid(), computerId: z.uuid(), revision: z.number().int().nonnegative(), decisionId: z.uuid(),
  state: z.enum(['verifying', 'working', 'completed', 'failed', 'stopped']),
}).strict();

export function createRepositoryRoutingRouter(options: { client?: DecisionClient } = {}) {
  const router = new Hono();
  router.post('/review', async (c) => {
    const user = await getCurrentUser(c);
    if (!callerUsedApiKey(c)) return c.json({ error: 'Computer authentication required.' }, 403);
    const input = validated(z.object({ computerId: z.uuid() }).strict(), await c.req.json().catch(() => null));
    const [computer] = await db.select().from(computers).where(eq(computers.userId, user.id));
    if (computer?.id !== input.computerId) throw routingConflict();
    return c.json(await reviewRepositoryRouting(user.id, input.computerId));
  });
  router.get('/consent', async (c) => c.json({ granted: await routingConsent((await getCurrentUser(c)).id), version: ROUTING_CONSENT_VERSION }));
  router.post('/consent', async (c) => {
    const user = await getCurrentUser(c);
    const value = z.object({ granted: z.boolean(), version: z.literal(ROUTING_CONSENT_VERSION) }).strict().safeParse(await c.req.json().catch(() => null));
    if (!value.success) return c.json({ error: 'Read the current repository-routing disclosure first.' }, 400);
    await routingTransaction(() => db.insert(repositoryRoutingConsents).values({ userId: user.id, granted: value.data.granted, disclosureVersion: value.data.version })
      .onConflictDoUpdate({ target: repositoryRoutingConsents.userId, set: { granted: value.data.granted, disclosureVersion: value.data.version, decidedAt: new Date() } }));
    return c.json({ granted: value.data.granted });
  });
  router.get('/:id', async (c) => {
    const row = await ownedInvocation((await getCurrentUser(c)).id, validated(z.uuid(), c.req.param('id')));
    // Completed/stopped requests keep their history, but source access still applies.
    const { assertInvocationAccess } = await import('../lib/lucidInvocations.js');
    await assertInvocationAccess(row, row.userId);
    const routing = routingOf(row);
    return c.json({ invocation: privateInvocation(row), routing, learning: routing ? await repositoryLearning(row, routing) : null });
  });
  router.post('/:id/association', async (c) => {
    const user = await getCurrentUser(c), id = validated(z.uuid(), c.req.param('id'));
    const input = validated(z.object({ revision: z.number().int().nonnegative(), scope: z.string(), kind: z.enum(['link', 'learned']),
      repositoryId: z.string().optional(), remove: z.boolean().default(false) }).strict(), await c.req.json().catch(() => null));
    return c.json(await routingTransaction(async () => {
      const row = await ownedInvocation(user.id, id, true);
      const { assertInvocationAccess } = await import('../lib/lucidInvocations.js');
      await assertInvocationAccess(row, user.id);
      const routing = routingOf(row), { scopes } = await repositoryScopes(row);
      if (!routing || routing.revision !== input.revision || !scopes.includes(input.scope)) throw routingConflict();
      if (input.remove) await db.update(repositoryAssociations).set({ removedAt: new Date(), updatedAt: new Date() }).where(and(
        eq(repositoryAssociations.userId, user.id), eq(repositoryAssociations.computerId, routing.computerId),
        eq(repositoryAssociations.scope, input.scope), eq(repositoryAssociations.kind, input.kind)));
      else {
        const repo = routing.candidates.find((repo) => repo.id === input.repositoryId), run = routing.runs.at(-1);
        if (!repo || !run) throw routingConflict();
        await saveRepositoryAssociation(row, routing, repo, run.decisionId, input.kind, input.scope);
      }
      return { learning: await repositoryLearning(row, routing) };
    }));
  });
  router.post('/:id/decide', async (c) => {
    const user = await getCurrentUser(c);
    if (!callerUsedApiKey(c)) return c.json({ error: 'Computer authentication required.' }, 403);
    const input = validated(DecideSchema, await c.req.json().catch(() => null)), id = validated(z.uuid(), c.req.param('id'));
    const started = await routingTransaction(async () => {
      const row = await ownedInvocation(user.id, id, true);
      await assertRoutingComputer(row, input.computerId, input.claimToken);
      const context = await currentRoutingContext(row);
      const routing: InvocationRouting = routingOf(row) ?? { computerId: input.computerId, revision: 0, state: 'choosing', candidates: [], runs: [] };
      if (routing.revision !== input.revision) throw routingConflict();
      if (routing.state !== 'choosing') return { row, routing };
      if (routing.pendingDecisionId) {
        // A lost API process must not repeat billed inference. The owner can explicitly retry.
        if (Date.now() - Date.parse(routing.decisionStartedAt!) > 30_000) {
          routing.state = 'needs_repository';
          await writeRoutingEvent(row, routing, { id: routing.pendingDecisionId, decisionId: routing.pendingDecisionId,
            kind: 'decision', selectedRepositoryId: null, reporter: 'router', verification: 'tentative',
            reason: 'Routing was interrupted before a result was saved.', outcome: 'unresolved' });
          await saveRouting(row, routing, 'Repository selection was interrupted. Choose a repository or retry.');
        }
        return { row, routing };
      }
      routing.candidates = input.candidates;
      routing.pendingDecisionId = uuidv7(); routing.decisionStartedAt = new Date().toISOString();
      await saveRouting(row, routing, 'Choosing a repository for this request.');
      return { row, routing, context, learning: await repositoryLearning(row, routing), consent: await routingConsent(user.id) };
    });
    if (!started.context) return c.json({ routing: started.routing });
    const { routing, context } = started;
    const config = smartCaptureConfig();
    const available = (await aiConsentState(user.id)).available;
    const base = options.client ?? (config.enabled ? new JevDecisionClient({ apiKey: config.apiKey, timeoutMs: 6000 }) : undefined);
    const client = started.consent && available && base ? meteredDecisionClient(base, {
      userId: user.id, source: 'repository_routing', dailyLimit: config.enabled ? config.dailyLimit : 2_147_483_647,
      attemptId: routing.pendingDecisionId,
    }) : undefined;
    let result: RepositoryRoutingResult;
    try {
      result = await routeRepository(client, { instruction: context.instruction, task: context.task, candidates: routing.candidates,
        selectedRepositoryId: routing.requestedRepositoryId, linkedRepositoryId: started.learning?.linkedRepositoryId,
        confirmedRepositoryId: started.learning?.confirmedRepositoryId, examples: started.learning?.examples, hostedConsent: started.consent === true }, c.req.raw.signal);
    } catch (error) {
      if (!(error instanceof FastAiLimitError)) throw error;
      result = { kind: 'unavailable', repositoryId: null, method: 'jev', model: 'typesafe-ai/jev',
        promptVersion: '1', routingVersion: '1', retrievalVersion: '2', scores: {}, elapsedMs: 0 };
    }
    return c.json(await routingTransaction(async () => {
      const row = await ownedInvocation(user.id, id, true);
      await assertRoutingComputer(row, input.computerId, input.claimToken);
      await currentRoutingContext(row);
      const current = routingOf(row)!;
      if (current.revision !== routing.revision || current.state !== 'choosing') return { routing: current };
      if (started.consent && !(await routingConsent(user.id)) && result.model !== 'local') {
        result = { ...result, kind: 'needs_consent', repositoryId: null };
      }
      if (result.model !== 'local' && started.learning) {
        const fresh = await repositoryLearning(row, current);
        const snapshot = (value: typeof fresh) => JSON.stringify([value.linkedRepositoryId, value.confirmedRepositoryId, value.examples]);
        if (snapshot(fresh) !== snapshot(started.learning)) result = { ...result, kind: 'insufficient', repositoryId: null };
      }
      await writeRoutingEvent(row, current, { id: current.pendingDecisionId, decisionId: current.pendingDecisionId!,
        kind: 'decision', selectedRepositoryId: result.repositoryId, reporter: 'router', verification: result.method === 'selected' && current.requestedBy === 'user' ? 'user_confirmed' : 'tentative',
        reason: result.kind, outcome: result.kind === 'code' ? 'selected' : result.kind === 'general' ? 'completed' : 'unresolved', result });
      const selected = current.candidates.find((repo) => repo.id === result.repositoryId);
      if (selected && result.kind === 'code' && result.method === 'selected' && current.requestedBy === 'user')
        await saveRepositoryAssociation(row, current, selected, current.pendingDecisionId!, 'learned');
      current.state = result.kind === 'code' && selected ? 'code' : result.kind === 'general' ? 'general' : result.kind === 'needs_consent' ? 'needs_consent' : 'needs_repository';
      if (current.state === 'code' && selected) current.runs.push({ decisionId: current.pendingDecisionId!, workerId: uuidv7(), runId: uuidv7(),
        repositoryId: selected.id, repositoryName: selected.name, metadataRevision: selected.metadataRevision, state: 'selected' });
      const detail = current.state === 'code' ? 'Starting an isolated Code worktree. Repository verification comes first.'
        : current.state === 'general' ? 'Lucid is answering this request.' : current.state === 'needs_consent'
          ? 'Allow repository routing or choose a repository to continue.' : 'Choose a repository or retry when routing is available.';
      await saveRouting(row, current, detail);
      return { routing: current };
    }));
  });
  router.post('/:id/change', async (c) => {
    const user = await getCurrentUser(c), id = validated(z.uuid(), c.req.param('id'));
    const input = validated(ChangeSchema, await c.req.json().catch(() => null));
    return c.json(await routingTransaction(async () => {
      const row = await ownedInvocation(user.id, id, true);
      await currentRoutingContext(row);
      const routing = routingOf(row);
      if (!routing) throw routingConflict();
      const agent = !!input.claimToken;
      if (agent) {
        if (!callerUsedApiKey(c) || !input.computerId) throw routingConflict();
        await assertRoutingComputer(row, input.computerId, input.claimToken!);
      }
      const commandHash = createHash('sha256').update(JSON.stringify(input)).digest('hex');
      if (routing.lastCommandId === input.commandId) {
        if (routing.lastCommandHash !== commandHash) throw routingConflict();
        return { routing };
      }
      if (routing.revision !== input.revision || routing.runs.length >= 10) throw routingConflict();
      if (input.repositoryId && !routing.candidates.some((repo) => repo.id === input.repositoryId)) throw routingConflict();
      const previous = routing.runs.at(-1);
      if (agent && input.repositoryId && routing.runs.some((run) => run.repositoryId === input.repositoryId)) throw routingConflict();
      if (previous) {
        previous.state = 'corrected';
        await writeRoutingEvent(row, routing, { id: input.commandId, decisionId: previous.decisionId, kind: 'correction',
          previousRepositoryId: previous.repositoryId, selectedRepositoryId: input.repositoryId ?? null,
          reporter: agent ? 'agent' : 'user', verification: agent ? 'tentative' : 'user_confirmed',
          reason: input.reason, evidence: input.evidence, outcome: 'corrected' });
      }
      routing.state = agent && !input.repositoryId ? 'needs_repository' : 'choosing'; routing.revision++; routing.requestedRepositoryId = input.repositoryId;
      routing.requestedBy = agent ? 'agent' : 'user';
      routing.pendingDecisionId = undefined; routing.decisionStartedAt = undefined; routing.lastCommandId = input.commandId;
      routing.lastCommandHash = commandHash;
      await saveRouting(row, routing, previous ? 'Stopping the previous destination before selecting another. Existing work is preserved.' : 'Waiting for your computer to select a repository.');
      return { routing };
    }));
  });
  router.post('/:id/progress', async (c) => {
    const user = await getCurrentUser(c), id = validated(z.uuid(), c.req.param('id'));
    if (!callerUsedApiKey(c)) return c.json({ error: 'Computer authentication required.' }, 403);
    const input = validated(ProgressSchema, await c.req.json().catch(() => null));
    return c.json(await routingTransaction(async () => {
      const row = await ownedInvocation(user.id, id, true);
      await assertRoutingComputer(row, input.computerId, input.claimToken);
      await currentRoutingContext(row);
      const routing = routingOf(row), run = routing?.runs.at(-1);
      if (!routing || routing.revision !== input.revision || run?.decisionId !== input.decisionId) throw routingConflict();
      if (run.state === input.state) return { routing };
      const transitions: Record<string, string[]> = { selected: ['verifying', 'failed', 'stopped'], verifying: ['working', 'failed', 'stopped'], working: ['completed', 'failed', 'stopped'] };
      if (!transitions[run.state]?.includes(input.state)) throw routingConflict();
      run.state = input.state;
      const terminal = ['completed', 'failed', 'stopped'].includes(input.state);
      await writeRoutingEvent(row, routing, { decisionId: run.decisionId, kind: 'outcome', selectedRepositoryId: run.repositoryId,
        reporter: 'agent', verification: 'tentative', reason: input.state,
        outcome: input.state === 'working' || input.state === 'verifying' ? 'started' : input.state });
      await saveRouting(row, routing, input.state === 'verifying' ? 'Verifying the repository before editing.'
        : input.state === 'working' ? 'Lucid is working in Code. Open the worktree for progress.'
        : input.state === 'completed' ? 'Code work is ready to review in the linked worktree.'
        : 'Code work stopped. Its worktree and draft are preserved.', terminal ? input.state as 'completed' | 'failed' | 'stopped' : undefined);
      return { routing };
    }));
  });
  return router;
}
