import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  writeFileSync,
  readFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import {
  DeckDesignerInputSchema,
  type AutomationRun,
  type AutomationJob,
} from '@lucidity/shared';
import type { AgentExecutor, ExecutorRunInput } from '@lucidity/runtime';
import type { DaemonConfig } from '../config.js';
import { RepositoryPolicy } from '../coding/repositoryPolicy.js';
import { ProviderAccountStore } from '../providerAccounts/store.js';
import { createDeckDesigner, parseDesignResult, readGuidance } from './designer.js';
import { automationScope } from './routing.js';
import { AutomationStore } from './store.js';
import { AutomationService } from './service.js';
import { parsePinterestFeed, pinterestFeedUrl } from './pinterest.js';

test(
  'implementation uses an isolated branch, enforces its tool budget, and retains the branch on failure',
  { timeout: 10000 },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'lucid-design-code-'));
    const root = join(dir, 'repo');
    mkdirSync(root);
    const git = (...args: string[]) =>
      execFileSync('git', args, { cwd: root, stdio: 'pipe' });
    git('init', '-b', 'main');
    git(
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.test',
      '-c',
      'commit.gpgsign=false',
      'commit',
      '--allow-empty',
      '-m',
      'test',
    );
    const store = new AutomationStore(join(dir, 'automations'));
    const provider: AgentExecutor = {
      name: 'fake',
      async run() {
        return { text: '' };
      },
      async *runStream(input) {
        assert.notEqual(input.cwd, root);
        assert.equal(input.permissionMode, 'auto');
        for (let index = 0; index < 6; index++)
          yield { type: 'tool_call', name: 'Read', phase: 'start' };
        await new Promise<void>((resolve) => setTimeout(resolve, 5));
        input.signal?.throwIfAborted();
        yield { type: 'done', text: 'Should not succeed' };
      },
    };
    const designer = createDeckDesigner({
      config: {
        repos: [{ id: 'repo', path: root }],
        repoRoots: [],
      } as unknown as DaemonConfig,
      store,
      directory: dir,
      providers: { codex: provider, claude: provider },
      worktreeBaseDir: join(dir, 'worktrees'),
    });
    const service = new AutomationService({
      store,
      ...designer,
      scheduledWork: () => true,
    });
    t.after(async () => {
      await service.stop();
      rmSync(dir, { recursive: true, force: true });
    });
    const input = DeckDesignerInputSchema.parse({
      repoId: 'repo',
      pinterestUrl: 'https://www.pinterest.com/you/design/',
      figmaUrl: 'https://www.figma.com/design/abc/Deck',
      brief: 'Approved design',
      maxToolCalls: 5,
      schedule: { timezone: 'Asia/Kolkata' },
    });
    const saved = await service.command({ action: 'save', input });
    store.saveRun({
      id: 'approved-design',
      jobId: saved.jobId!,
      jobName: 'Designer',
      stage: 'design',
      status: 'approved',
      trigger: 'manual',
      input,
      startedAt: '2026-09-20T10:00:00.000Z',
      summary: 'Approved',
      feedback: [],
      selectedDirectionId: 'A',
      directions: [
        {
          id: 'A',
          title: 'A',
          description: 'Approved proposal',
          figmaUrl: 'https://www.figma.com/design/abc/Deck?node-id=1-2',
        },
      ],
    });
    const started = await service.command({
      action: 'implement',
      runId: 'approved-design',
    });
    for (
      let index = 0;
      index < 200 && store.run(started.runId!).status === 'running';
      index++
    )
      await new Promise<void>((resolve) => setTimeout(resolve, 20));
    const result = store.run(started.runId!);
    assert.equal(result.status, 'failed');
    assert.match(result.error!, /Tool-call budget/);
    assert.match(result.branch!, /^wt\/repo\//);
    assert.equal(git('branch', '--show-current').toString().trim(), 'main');
  },
);

test('Pinterest reference extraction is bounded and rejects arbitrary hosts and non-board links', () => {
  assert.equal(
    pinterestFeedUrl('https://www.pinterest.com/you/design/'),
    'https://www.pinterest.com/you/design.rss',
  );
  for (const url of [
    'https://localhost/a/b/',
    'https://pinterest.com.evil.test/a/b/',
    'http://www.pinterest.com/a/b/',
    'https://www.pinterest.com/search/pins/?q=test',
  ])
    assert.throws(() => pinterestFeedUrl(url));
  const feed =
    '<rss>' +
    '<item><title>A &amp; B</title><link>https://www.pinterest.com/pin/1/</link><description><![CDATA[<img src="https://i.pinimg.com/a.jpg">]]></description></item>'.repeat(
      40,
    ) +
    '</rss>';
  const pins = parsePinterestFeed(feed);
  assert.equal(pins.length, 25);
  assert.equal(pins[0]!.title, 'A & B');
  assert.equal(pins[0]!.image, 'https://i.pinimg.com/a.jpg');
});

test('structured output rejects non-Figma destinations and accepts fenced JSON', () => {
  assert.equal(
    parseDesignResult(
      '```json\n{"outcome":"skipped","summary":"No new references"}\n```',
    ).outcome,
    'skipped',
  );
  assert.throws(() =>
    parseDesignResult(
      JSON.stringify({
        outcome: 'ready',
        summary: 'done',
        directions: [
          {
            id: 'A',
            title: 'A',
            description: '',
            figmaUrl: 'https://evil.test/steal',
          },
        ],
      }),
    ),
  );
});

test('designer supplies real reference images and saved guidance, scopes tools, and prevents false ready results', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'lucid-designer-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, 'repo');
  mkdirSync(join(root, '.git'), { recursive: true });
  mkdirSync(join(root, 'docs'));
  writeFileSync(join(root, 'docs', 'taste.md'), 'Existing taste');
  writeFileSync(join(root, 'docs', 'design.md'), '4:3');
  const store = new AutomationStore(join(dir, 'automations'));
  writeFileSync(
    join(dir, 'design-mcp.json'),
    JSON.stringify({
      mcpServers: { figma: { type: 'http', url: 'https://mcp.figma.com/mcp' } },
    }),
  );
  const calls: ExecutorRunInput[] = [];
  let write = true;
  let text = JSON.stringify({
    outcome: 'ready',
    summary: 'Created editorial cards',
    directions: [
      {
        id: 'A',
        title: 'Editorial',
        description: 'Airy',
        figmaUrl: 'https://www.figma.com/design/abc/Deck?node-id=1-2',
      },
    ],
  });
  const provider: AgentExecutor = {
    name: 'fake',
    async run() {
      return { text };
    },
    async *runStream(input) {
      calls.push(input);
      assert.ok(
        input.mcp?.allowedTools?.includes('mcp__figma__get_screenshot'),
      );
      if (input.userPrompt.startsWith('VISUAL_DESIGN_CRITIQUE')) {
        assert.ok(!input.mcp?.allowedTools?.includes('mcp__figma__use_figma'));
        yield {
          type: 'tool_call',
          name: 'mcp__figma__get_screenshot',
          phase: 'start',
        };
        yield {
          type: 'done',
          text: JSON.stringify({
            verdict: 'pass',
            summary: 'Visible reference character',
            inspected: ['https://www.figma.com/design/abc/Deck?node-id=1-2'],
            references: ['https://www.pinterest.com/pin/1/'],
            issues: [],
          }),
        };
        return;
      }
      if (write)
        yield {
          type: 'tool_call',
          name: 'mcp__figma__use_figma',
          phase: 'start',
        };
      yield { type: 'done', text, costUsd: 0.04 };
    },
  };
  const designer = createDeckDesigner({
    directory: dir,
    store,
    config: {
      repos: [{ id: 'repo', path: root }],
      repoRoots: [],
    } as unknown as DaemonConfig,
    providers: { claude: provider, codex: provider },
    references: async () => ({
      pins: [
        {
          title: 'Visual',
          link: 'https://www.pinterest.com/pin/1/',
          image: undefined,
        },
      ],
      images: [{ mediaType: 'image/png', dataBase64: 'test-image' }],
    }),
  });
  const input = DeckDesignerInputSchema.parse({
    repoId: 'repo',
    pinterestUrl: 'https://www.pinterest.com/you/design/',
    figmaUrl: 'https://www.figma.com/design/abc/Deck',
    brief: 'Try typography',
    schedule: { timezone: 'Asia/Kolkata' },
  });
  const run: AutomationRun = {
    id: 'test-run',
    jobId: 'job',
    jobName: 'Designer',
    stage: 'design',
    trigger: 'manual',
    status: 'running',
    startedAt: '2026-09-20T10:00:00.000Z',
    summary: '',
    input,
    directions: [],
    feedback: [{ at: '2026-09-20T09:00:00.000Z', text: 'Less dense' }],
  };
  const job = { input } as AutomationJob;
  const result = await designer.execute(job, run, new AbortController().signal);
  assert.equal(result.status, 'needs_review');
  assert.equal(result.costUsd, 0.04);
  assert.match(calls[0]!.userPrompt, /Existing taste/);
  assert.match(calls[0]!.userPrompt, /Less dense/);
  assert.equal(calls[0]!.images?.[0]?.dataBase64, 'test-image');
  assert.equal(
    calls[0]!.permissionMode,
    undefined,
    'design runs have no local write/shell capability',
  );
  write = false;
  await assert.rejects(
    designer.execute(job, run, new AbortController().signal),
    /verifiable Figma/,
  );
  text = JSON.stringify({
    outcome: 'ready',
    summary: 'Taste draft',
    tasteDraft: 'Proposed taste',
    designDraft: 'Keep 4:3',
  });
  const draft = await designer.execute(
    job,
    { ...run, stage: 'taste' },
    new AbortController().signal,
  );
  assert.ok(
    !calls.at(-1)!.mcp!.allowedTools!.includes('mcp__figma__use_figma'),
  );
  writeFileSync(join(root, 'docs', 'taste.md'), 'Edited by user');
  await assert.rejects(
    designer.saveGuidance({ ...run, ...draft }),
    /changed since this draft/,
  );
  assert.equal(
    readFileSync(join(root, 'docs', 'taste.md'), 'utf8'),
    'Edited by user',
  );
  writeFileSync(join(root, 'docs', 'taste.md'), 'Existing taste');
  await designer.saveGuidance({ ...run, ...draft });
  assert.equal(
    readFileSync(join(root, 'docs', 'taste.md'), 'utf8'),
    'Proposed taste\n',
  );
});

test('guidance saves require the original run origin even after the job is saved again', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'designer-origin-'));
  const store = new AutomationStore(join(directory, 'jobs'));
  t.after(() => {
    store.runtime.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const root = join(directory, 'app');
  mkdirSync(join(root, 'docs'), { recursive: true });
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, stdio: 'pipe' });
  git('init');
  const work = 'github.com/work/app', personal = 'github.com/personal/app';
  git('remote', 'add', 'origin', 'https://' + work);
  writeFileSync(join(root, 'docs', 'taste.md'), 'Original taste');
  writeFileSync(join(root, 'docs', 'design.md'), 'Original design');
  const accounts = new ProviderAccountStore(join(directory, 'profiles'));
  const account = accounts.add('codex', 'Work');
  const rule = { scope: 'organization', provider: 'codex', target: 'github.com/work', accountId: account.id } as const;
  accounts.route(accounts.view().revision, { ...accounts.view().routing, rules: [rule] });
  const view = accounts.view();
  t.mock.method(accounts, 'view', () => ({ ...view, routing: { ...view.routing, rules: [{ ...rule, exclusive: true }] } }));
  const policy = new RepositoryPolicy(accounts);
  const provider = { name: 'unused', async run() { throw Error('No inference'); } };
  const designer = createDeckDesigner({
    directory, store, policy, providers: { claude: provider, codex: provider },
    config: { repos: [{ id: 'app', path: root }], repoRoots: [] } as unknown as DaemonConfig,
  });
  const run: AutomationRun = {
    id: 'run', jobId: 'job', jobName: 'Designer', stage: 'taste', trigger: 'manual',
    status: 'needs_review', startedAt: new Date().toISOString(), summary: '', directions: [], feedback: [],
    input: DeckDesignerInputSchema.parse({
      repoId: 'app', provider: 'codex', brief: 'Study guidance',
      figmaUrl: 'https://www.figma.com/design/abc/Deck', schedule: { timezone: 'UTC' },
    }),
    guidance: readGuidance(root), tasteDraft: 'Work taste', designDraft: 'Work design',
  };
  store.runtime.set('automation-job-origin', run.jobId, work);
  automationScope(store, run, root, policy);
  git('remote', 'set-url', 'origin', 'https://' + personal);
  store.runtime.set('automation-job-origin', run.jobId, personal);
  await assert.rejects(designer.saveGuidance(run), /repository changed/);
  assert.equal(store.runtime.get('automation-run-origin', run.id), work);
  assert.deepEqual(readGuidance(root), run.guidance);

  git('remote', 'remove', 'origin');
  await assert.rejects(designer.saveGuidance(run));
  assert.deepEqual(readGuidance(root), run.guidance);
  git('remote', 'add', 'origin', 'git@github.com:work/app.git');
  await assert.rejects(designer.saveGuidance({ ...run, id: 'unverified' }), /could not be verified/);
  assert.equal(store.runtime.get('automation-run-origin', 'unverified'), undefined);
  assert.deepEqual(readGuidance(root), run.guidance);

  await designer.saveGuidance(run);
  assert.deepEqual(readGuidance(root), { taste: 'Work taste\n', design: 'Work design\n' });
});

test('UI designer works without a repository or Pinterest and keeps accepted guidance with the job', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'lucid-general-designer-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new AutomationStore(join(dir, 'automations'));
  const provider: AgentExecutor = {
    name: 'fake',
    async run() {
      throw new Error('Use streaming');
    },
    async *runStream(input) {
      assert.match(input.userPrompt, /No Pinterest board was supplied/);
      assert.doesNotMatch(input.userPrompt, /4:3|Lucidity Dashboard/);
      assert.equal(input.permissionMode, undefined);
      yield { type: 'session', sessionId: 'taste-session' };
      yield {
        type: 'done',
        text: JSON.stringify({
          outcome: 'ready',
          summary: 'Draft product guidance, no Pinterest calibration',
          tasteDraft: 'Hypotheses from the brief',
          designDraft: 'A booking interface',
        }),
      };
    },
  };
  const designer = createDeckDesigner({
    directory: dir,
    store,
    config: { repos: [], repoRoots: [] } as unknown as DaemonConfig,
    providers: { claude: provider, codex: provider },
    references: async () => {
      throw new Error('Must not fetch an absent board');
    },
  });
  const service = new AutomationService({
    store,
    ...designer,
    scheduledWork: () => true,
  });
  t.after(() => service.stop());
  const { jobId } = await service.command({
    action: 'save',
    input: {
      figmaUrl: 'https://www.figma.com/design/abc/Booking',
      brief: 'Explore a booking interface',
      schedule: { frequency: 'manual', timezone: 'Asia/Kolkata' },
    },
  });
  const { runId } = await service.command({
    action: 'run',
    jobId,
    stage: 'taste',
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(store.run(runId!).status, 'needs_review');
  await service.command({ action: 'save-guidance', runId });
  const input = store.jobs()[0]!.input!;
  assert.equal(input.workflow, 'ui-designer');
  if (input.workflow === 'ui-designer')
    assert.equal(input.guidance?.design, 'A booking interface');
  assert.equal(store.run(runId!).status, 'approved');
});
