import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentExecutor } from '@lucidity/runtime';
import {
  AgentAutomationInputSchema,
  automationApprovalContent,
  type AutomationPlanInput,
} from '@lucidity/shared';
import type { DaemonConfig } from '../config.js';
import type { ConnectionEvent } from '../connectionHistory.js';
import { AutomationStore } from './store.js';
import { AutomationService } from './service.js';
import { createAgentAutomation } from './agent.js';
import { stableId } from './actions.js';
import { approvedPath, createDraftPr, type Command } from './draftPr.js';
import { overdueFrom, type OverdueTask, type Release, type TriggerSignals } from './triggers.js';

const GB = 1024 ** 3;
const START = Date.parse('2026-12-26T12:00:00Z');

function fixture(t: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), 'lucid-events-'));
  const notes = mkdtempSync(join(tmpdir(), 'lucid-events-notes-'));
  let now = START;
  const tasks = new Map<string, Record<string, unknown>>();
  const posts: { chat: { repoId: string }; post: { runId: string; text: string } }[] = [];
  const room = { busy: false, turnEnded: () => {} };
  const prompts: string[] = [];
  const signal = {
    free: 100 * GB,
    events: [] as ConnectionEvent[],
    releases: [] as Release[],
    overdue: [] as OverdueTask[],
  };
  const signals: TriggerSignals = {
    freeBytes: async () => signal.free,
    connectionEvents: () => signal.events,
    releases: async () => signal.releases,
    overdueTasks: async () => signal.overdue,
  };
  const reply = { actions: [] as unknown[] };
  const provider: AgentExecutor = {
    name: 'fake',
    async run() {
      throw new Error('Use streaming');
    },
    async *runStream(input) {
      prompts.push(input.userPrompt);
      yield { type: 'done', text: JSON.stringify({ outcome: 'ready', summary: 'Looked.', actions: reply.actions }) };
    },
  };
  const api = {
    async request<T>(endpoint: string, options?: RequestInit): Promise<T> {
      if (options?.method === 'POST') {
        const body = JSON.parse(String(options.body));
        assert.ok(!tasks.has(body.id), 'the same task was posted twice');
        tasks.set(body.id, body);
        return { identifier: `LUCI-${tasks.size}` } as T;
      }
      if (!tasks.has(endpoint.split('/').at(-1)!)) throw new Error('API error (404): Task not found');
      return {} as T;
    },
  };
  const grants = new Set<string>();
  // A new service over the same files is what a daemon restart is.
  const boot = () => {
    const store = new AutomationStore(join(directory, 'automations'));
    const agent = createAgentAutomation({
      directory,
      store,
      actions: { api, notesPath: notes, draftPr: async () => ({ status: 'done', url: 'https://example.test/pr/1' }) },
      providers: { claude: provider, codex: provider },
      config: { repos: [], repoRoots: [] } as unknown as DaemonConfig,
    });
    const service = new AutomationService({
      store,
      now: () => new Date(now),
      signals,
      collectGrant: async (jobId, hash) => grants.delete(`${jobId}:${hash}`),
      onTurnEnd: (listener) => {
        room.turnEnded = listener;
        return () => {};
      },
      postChat: (chat, post) => {
        if (room.busy) return { status: 'waiting' };
        posts.push({ chat, post });
        return { status: 'posted' };
      },
      connections: () => ({ figma: false, pinterest: false }),
      validateRepo: () => {},
      validateInput: agent.validateInput,
      scheduledWork: () => true,
      saveGuidance: async () => {},
      execute: (_job, run, abort) => agent.execute(run, abort),
    });
    return { store, service };
  };
  let current = boot();
  t.after(async () => {
    await current.service.stop();
    rmSync(directory, { recursive: true, force: true });
    rmSync(notes, { recursive: true, force: true });
  });
  const settle = async () => {
    for (;;) {
      if (!current.store.runs().some((run) => run.status === 'running')) return;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  };
  return {
    notes,
    tasks,
    posts,
    room,
    prompts,
    signal,
    reply,
    get store() {
      return current.store;
    },
    get service() {
      return current.service;
    },
    job: () => current.service.snapshot().jobs[0]!,
    runs: () => current.store.runs(),
    settle,
    async restart() {
      await current.service.stop();
      current = boot();
    },
    later(minutes: number) {
      now += minutes * 60_000;
    },
    now: () => now,
    async check() {
      await current.service.checkTriggers();
      await settle();
    },
    async approved(plan: Partial<AutomationPlanInput>) {
      const saved = await current.service.command({
        action: 'save',
        input: AgentAutomationInputSchema.parse({
          workflow: 'agent',
          name: 'Watch',
          brief: 'Act on it',
          reviewRequired: false,
          schedule: { frequency: 'manual', time: '13:00', timezone: 'UTC' },
        }),
      });
      await current.service.command({ action: 'plan', jobId: saved.jobId!, plan: { data: [], ...plan } });
      const hash = current.service.snapshot().jobs[0]!.planState!.hash;
      grants.add(`${saved.jobId}:${hash}`);
      await current.service.command({ action: 'approve-plan', jobId: saved.jobId!, hash, enable: true });
      return saved.jobId!;
    },
  };
}

test('low disk starts one run per event, across a restart, and creates one task', async (t) => {
  const f = fixture(t);
  f.reply.actions = [{ kind: 'create-task', title: 'Free some disk space' }];
  await f.approved({
    triggers: [{ kind: 'disk-below', gigabytes: 10, cooldownMinutes: 60 }],
    actions: [{ kind: 'create-task', projectId: null, limit: 1 }],
  });
  await f.check();
  assert.equal(f.runs().length, 0);

  f.signal.free = 4 * GB;
  await f.check();
  await f.check();
  assert.equal(f.runs().length, 1);
  const [run] = f.runs();
  assert.equal(run!.status, 'completed', run!.error);
  assert.equal(run!.event?.kind, 'disk-below');
  assert.match(run!.summary, /Free disk is 4\.0 GB, below the 10 GB limit/);
  assert.match(run!.summary, /Created task: “Free some disk space” \(LUCI-1\)/);
  assert.equal(f.tasks.size, 1);

  await f.restart();
  f.later(120);
  await f.check();
  assert.equal(f.runs().length, 1, 'still the same low disk');

  // It recovers and drops again inside the cooldown: held back, then reported once.
  await f.restart();
  f.signal.free = 50 * GB;
  await f.check();
  f.signal.free = 3 * GB;
  await f.check();
  assert.equal(f.runs().length, 2);
  f.later(10);
  f.signal.free = 50 * GB;
  await f.check();
  f.signal.free = 2 * GB;
  await f.check();
  assert.equal(f.runs().length, 2);
  f.later(60);
  await f.check();
  assert.equal(f.runs().length, 3);
  assert.equal(f.tasks.size, 1, 'the same task title is not created again within a day');
  assert.match(f.runs()[0]!.summary, /Skipped task/);
});

test('a lost connection is reported once, after the computer is back', async (t) => {
  const f = fixture(t);
  await f.approved({ triggers: [{ kind: 'connection-down', minutes: 5, cooldownMinutes: 5 }] });
  const at = (minutes: number) => START + minutes * 60_000;
  f.signal.events = [{ kind: 'up', at: at(-10) }, { kind: 'down', at: at(1), code: 1006 }];
  f.later(30);
  await f.check();
  assert.equal(f.runs().length, 0, 'still offline');
  f.signal.events.push({ kind: 'up', at: at(29) });
  await f.check();
  assert.equal(f.runs().length, 1);
  assert.match(f.runs()[0]!.summary, /down for 28m 0s/);
  assert.match(f.runs()[0]!.summary, /once it was back online/);
  await f.restart();
  f.later(60);
  // A server restart, a short drop and the handled outage start nothing.
  f.signal.events.push({ kind: 'down', at: at(40), code: 1012 }, { kind: 'up', at: at(50) },
    { kind: 'down', at: at(60), code: 1006 }, { kind: 'up', at: at(62) });
  await f.check();
  assert.equal(f.runs().length, 1);
});

test('only releases and overdue tasks that are new start a run', async (t) => {
  const f = fixture(t);
  const release = (id: string, publishedAt: string): Release =>
    ({ id, name: `v${id}`, url: `https://example.test/${id}`, publishedAt });
  f.signal.releases = [release('1', '2026-12-25T00:00:00Z')];
  f.signal.overdue = [{ id: 'old', title: 'Already late', due: '2026-12-01' }];
  await f.approved({
    triggers: [
      { kind: 'release', repository: 'fixture/releases', cooldownMinutes: 5 },
      { kind: 'task-overdue', cooldownMinutes: 5 },
    ],
  });
  await f.check();
  assert.equal(f.runs().length, 0);
  f.signal.releases.push(release('2', '2026-12-26T12:01:00Z'));
  f.signal.overdue.push({ id: 'new', title: 'Just late', due: '2026-12-26' });
  f.later(11);
  await f.check();
  assert.equal(f.runs().length, 1);
  assert.equal(f.runs()[0]!.event?.kind, 'several');
  assert.match(f.runs()[0]!.summary, /published v2/);
  assert.match(f.runs()[0]!.summary, /Just late/);
  assert.doesNotMatch(f.runs()[0]!.summary, /Already late|published v1/);
  await f.restart();
  f.later(30);
  await f.check();
  assert.equal(f.runs().length, 1);
});

test('a date without a time is overdue only the next day', () => {
  const task = { id: '1', title: 'T', projectId: null, dueDate: '2026-12-26T00:00:00.000Z', dueDatePrecision: 'date' as const };
  assert.equal(overdueFrom([task], new Date('2026-12-26T20:00:00Z'), 'UTC').length, 0);
  assert.equal(overdueFrom([task], new Date('2026-12-27T01:00:00Z'), 'UTC').length, 1);
});

test('actions outside the approval are refused and retries make no duplicates', async (t) => {
  const f = fixture(t);
  f.reply.actions = [
    { kind: 'add-note', title: 'Disk report', content: 'All fine.' },
    { kind: 'add-note', title: 'Second note', content: 'Over the limit.' },
    { kind: 'draft-email', subject: 'Internet drops', body: 'Three drops today.' },
    { kind: 'create-task', title: 'Not approved' },
    { kind: 'send-email', title: 'Never' },
    { kind: 'draft-pr', title: 'Sneaky', files: [{ path: 'a.md', content: 'a' }], merge: true },
  ];
  const jobId = await f.approved({
    actions: [
      { kind: 'add-note', folder: 'Reports', limit: 1 },
      { kind: 'draft-email', folder: 'Drafts', to: ['isp@example.com'], limit: 1 },
    ],
  });
  await f.service.command({ action: 'run', jobId });
  await f.settle();
  const [run] = f.runs();
  assert.deepEqual(run!.actions?.map((action) => action.status),
    ['done', 'refused', 'done', 'refused', 'refused', 'refused']);
  assert.equal(f.tasks.size, 0);
  assert.match(readFileSync(join(f.notes, 'Reports/Disk report.md'), 'utf8'), /All fine\./);
  const draft = readFileSync(join(f.notes, 'Drafts/Email draft - Internet drops.md'), 'utf8');
  assert.match(draft, /It has not been sent/);
  assert.match(draft, /mailto:isp@example\.com\?subject=Internet%20drops/);

  await f.service.command({ action: 'run', jobId });
  await f.settle();
  assert.deepEqual(f.runs()[0]!.actions?.slice(0, 3).map((action) => action.status), ['skipped', 'refused', 'skipped']);
  assert.deepEqual(readdirSync(join(f.notes, 'Reports')), ['Disk report.md']);
  assert.equal(stableId('k', START), stableId('k', START + 60_000));
  assert.match(stableId('k', START), /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/);
});

test('the result goes to the approved chat and never without approval', async (t) => {
  const f = fixture(t);
  const jobId = await f.approved({ chat: { repoId: 'fixture/repo' } });
  await f.service.command({ action: 'run', jobId });
  await f.settle();
  assert.equal(f.posts.length, 1);
  assert.equal(f.posts[0]!.post.text, f.runs()[0]!.summary);
  assert.deepEqual(f.runs()[0]!.chatPost, { status: 'posted' });
  await f.service.command({ action: 'plan', jobId, plan: { data: [], chat: { repoId: 'fixture/other' } } });
  await assert.rejects(f.service.command({ action: 'run', jobId }), /Approve this automation/);
  assert.equal(f.posts.length, 1);
});

test('a result for a busy chat is posted once when the turn ends, even across a restart', async (t) => {
  const f = fixture(t);
  const jobId = await f.approved({ chat: { repoId: 'fixture/repo' } });
  f.room.busy = true;
  await f.service.command({ action: 'run', jobId });
  await f.settle();
  assert.equal(f.runs()[0]!.chatPost?.status, 'waiting');
  await f.restart();
  f.service.tick();
  assert.equal(f.posts.length, 0, 'still busy');
  f.service.start();
  f.room.busy = false;
  f.room.turnEnded();
  await new Promise((resolve) => setImmediate(resolve));
  f.service.tick();
  f.service.deliverPosts();
  assert.equal(f.posts.length, 1);
  assert.equal(f.runs()[0]!.chatPost?.status, 'posted');

  // Changed while it waited: nothing is posted, then or later.
  f.room.busy = true;
  await f.service.command({ action: 'run', jobId });
  await f.settle();
  await f.service.command({ action: 'plan', jobId, plan: { data: [], chat: { repoId: 'fixture/other' } } });
  f.room.busy = false;
  f.service.deliverPosts();
  f.service.deliverPosts();
  assert.equal(f.posts.length, 1);
  assert.equal(f.runs()[0]!.chatPost?.status, 'skipped');
});

test('a plan this version does not understand is refused, whatever was approved', async (t) => {
  const f = fixture(t);
  const jobId = await f.approved({ triggers: [{ kind: 'disk-below', gigabytes: 10, cooldownMinutes: 60 }] });
  for (const extra of [
    { triggers: [{ kind: 'moon-phase' }] },
    { actions: [{ kind: 'merge-pr' }] },
    { somethingNew: true },
  ]) {
    const stored = f.store.jobs()[0]!;
    f.store.saveJob({ ...stored, plan: { data: [], ...extra } });
    await assert.rejects(f.service.command({ action: 'run', jobId }), /newer version/);
    f.signal.free = 1 * GB;
    await f.check();
    assert.equal(f.runs().length, 0);
  }
  // Older daemons read only this bucket, so they never see a job with a plan.
  assert.equal(f.store.runtime.list('automation-jobs').length, 0);
  assert.equal(f.store.runtime.list('automation-plan-jobs').length, 1);
});

test('approvals from before triggers and actions still match, and anything new does not', () => {
  const input = { brief: 'Check the internet', sources: ['tasks', 'notes'] };
  const plan = { data: ['disk', 'connection'], script: { runtime: 'node', source: 'console.log(1)', timeoutSeconds: 60 } };
  const hash = (value: object) =>
    createHash('sha256').update(automationApprovalContent(input, { ...plan, ...value })).digest('hex');
  const released = '45a6515e1ce905802dcc1e30ab8350956f59b85546887e1541fccfdd7f105e78';
  assert.equal(hash({}), released);
  assert.equal(hash({ triggers: [], actions: [], until: '2027-01-01T00:00:00Z', maxRuns: 3 }), released);
  const task = { kind: 'create-task', projectId: null, limit: 1 };
  const changes = [
    { triggers: [{ kind: 'disk-below', gigabytes: 10, cooldownMinutes: 60 }] },
    { triggers: [{ kind: 'disk-below', gigabytes: 11, cooldownMinutes: 60 }] },
    { actions: [task] },
    { actions: [{ ...task, limit: 2 }] },
    { actions: [task], maxRuns: 3 },
    { actions: [{ ...task, projectId: '019c3705-bee7-7d39-aed8-18bfd0344ae1' }] },
    { chat: { repoId: 'a/b' } },
    { chat: { repoId: 'a/b', workerId: '019c3705-bee7-7d39-aed8-18bfd0344ae1' } },
    { later: 'field' },
  ];
  assert.equal(new Set([released, ...changes.map(hash)]).size, changes.length + 1);
  assert.equal(hash({ actions: [task] }), hash({ actions: [{ limit: 1, projectId: null, kind: 'create-task' }] }));
});

/** A bare origin and a clone of it, so a draft PR runs real Git. */
function repository(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'lucid-pr-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const remote = join(root, 'remote.git');
  const checkout = join(root, 'checkout');
  const git = (cwd: string, ...args: string[]) => execFileSync('git', args, {
    cwd, encoding: 'utf8',
    env: { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.test', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.test' },
  }).trim();
  git(root, 'init', '-q', '--bare', '-b', 'main', remote);
  git(root, 'clone', '-q', remote, checkout);
  git(checkout, 'config', 'user.name', 'T');
  git(checkout, 'config', 'user.email', 't@example.test');
  git(checkout, 'config', 'commit.gpgsign', 'false');
  writeFileSync(join(checkout, 'README.md'), 'hello\n');
  git(checkout, 'add', 'README.md');
  git(checkout, 'commit', '-qm', 'init');
  git(checkout, 'push', '-q', 'origin', 'HEAD:main');
  return { root, remote, checkout, git };
}

const gitCommand: Command = async (_file, args, options) =>
  execFileSync('git', args, { cwd: options.cwd, input: options.input, encoding: 'utf8',
    env: { ...process.env, ...options.env }, stdio: ['pipe', 'pipe', 'ignore'] }).trim();

test('a draft PR leaves the checkout alone, runs no hook and stays in its folder', async (t) => {
  const { root, remote, checkout, git } = repository(t);
  const hook = join(checkout, '.git/hooks/pre-push');
  writeFileSync(hook, `#!/bin/sh\ntouch "${join(root, 'hook-ran')}"\nexit 1\n`);
  chmodSync(hook, 0o755);
  writeFileSync(join(checkout, 'README.md'), 'unsaved work\n');
  const before = [git(checkout, 'rev-parse', 'HEAD'), git(checkout, 'status', '--porcelain')];

  const created: string[][] = [];
  const command: Command = async (file, args, options) => {
    if (file === 'git') return gitCommand(file, args, options);
    if (args[1] === 'list') return created.length ? '[{"url":"https://example.test/pr/1"}]' : '[]';
    if (args[1] === 'view') return '{"defaultBranchRef":{"name":"main"}}';
    created.push(args);
    return 'https://example.test/pr/1';
  };
  const draft = createDraftPr(() => checkout, command);
  const proposal = { kind: 'draft-pr' as const, title: 'Add the report', body: 'Numbers.',
    files: [{ path: 'today.md', content: 'report\n' }] };
  const action = { kind: 'draft-pr' as const, repoId: 'fixture/repo', folder: 'docs/reports', limit: 1 };
  const context = { branch: 'lucidity/automation-abc', jobName: 'Report' };
  const signal = new AbortController().signal;
  const first = await draft(proposal, action, context, signal);
  assert.equal(first.status, 'done');
  assert.ok(created[0]!.includes('--draft'));
  assert.equal(git(remote, 'show', 'lucidity/automation-abc:docs/reports/today.md'), 'report');
  assert.equal((await draft(proposal, action, context, signal)).status, 'skipped');
  assert.equal(created.length, 1);
  assert.deepEqual([git(checkout, 'rev-parse', 'HEAD'), git(checkout, 'status', '--porcelain')], before);
  assert.equal(existsSync(join(root, 'hook-ran')), false);
  for (const path of ['../escape.md', '.github/workflows/x.yml', 'a/.git/config', '/etc/hosts', 'a\\b'])
    assert.throws(() => approvedPath('docs', path), /approved folder/);
});

test('a pushed branch with no PR is opened on retry only when it is this automation\'s own work', async (t) => {
  const { remote, checkout, git } = repository(t);
  const creates: string[][] = [];
  const command: Command = async (file, args, options) => {
    if (file === 'git') return gitCommand(file, args, options);
    if (args[1] === 'list') return '[]';
    if (args[1] === 'view') return '{"defaultBranchRef":{"name":"main"}}';
    creates.push(args);
    if (creates.length === 1) throw new Error('gh pr: something went wrong');
    return 'https://example.test/pr/2';
  };
  const draft = createDraftPr(() => checkout, command);
  const action = { kind: 'draft-pr' as const, repoId: 'fixture/repo', folder: 'docs/reports', limit: 1 };
  const proposal = (title: string) => ({ kind: 'draft-pr' as const, title, body: 'Numbers.',
    files: [{ path: 'today.md', content: `${title}\n` }] });
  const signal = new AbortController().signal;
  const context = (branch: string) => ({ branch, jobName: 'Report' });
  await assert.rejects(draft(proposal('First wording'), action, context('lucidity/automation-retry'), signal), /something went wrong/);
  const pushed = git(remote, 'rev-parse', 'lucidity/automation-retry');

  // The base moving on must not stop the retry, and the branch is not pushed again.
  git(checkout, 'commit', '-q', '--allow-empty', '-m', 'later');
  git(checkout, 'push', '-q', '--no-verify', 'origin', 'HEAD:main');
  const retried = await draft(proposal('Second wording'), action, context('lucidity/automation-retry'), signal);
  assert.equal(retried.status, 'done');
  assert.equal(git(remote, 'rev-parse', 'lucidity/automation-retry'), pushed);
  assert.equal(creates[1]![creates[1]!.indexOf('--title') + 1], 'First wording');
  assert.match(creates[1]![creates[1]!.indexOf('--body') + 1]!, /^Numbers\.\n\nOpened as a draft/);

  // Someone else's branch of the same name: a file outside the folder, then more than one commit.
  const foreign = async (branch: string, files: string[]) => {
    git(checkout, 'switch', '-qc', branch, 'origin/main');
    for (const file of files) {
      mkdirSync(join(checkout, file, '..'), { recursive: true });
      writeFileSync(join(checkout, file), 'theirs\n');
      git(checkout, 'add', file);
      git(checkout, 'commit', '-qm', file);
    }
    git(checkout, 'push', '-q', '--no-verify', 'origin', `HEAD:${branch}`);
    const result = await draft(proposal('Mine'), action, context(branch), signal);
    assert.equal(result.status, 'refused', branch);
  };
  await foreign('lucidity/automation-outside', ['elsewhere.md']);
  await foreign('lucidity/automation-two', ['docs/reports/a.md', 'docs/reports/b.md']);
  assert.equal(creates.length, 2);
});
