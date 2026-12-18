import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DeckDesignerInputSchema,
  type AutomationJob,
  type AutomationRun,
} from '@lucidity/shared';
import type { AgentExecutor } from '@lucidity/runtime';
import type { DaemonConfig } from '../config.js';
import { createDeckDesigner } from './designer.js';
import { ProviderAccountStore } from '../providerAccounts/store.js';
import { RepositoryPolicy } from '../coding/repositoryPolicy.js';
import { AutomationStore } from './store.js';

const pin = 'https://www.pinterest.com/pin/1/';
const url = 'https://www.figma.com/design/abc/Card?node-id=1-2';
const ownerReference =
  'https://www.figma.com/design/abc/References?node-id=9-9';
const detailFrames = [
  'https://www.figma.com/design/abc/Card?node-id=1-3',
  'https://www.figma.com/design/abc/Card?node-id=1-4',
];
const ownerFeedback = `Reject the purple timer. Explore a hobby contribution graph instead. Inspect this selected reference: ${ownerReference}`;
const observation = {
  source: pin,
  summary: 'Layered violet glass with segmented data',
  materials: ['blur', 'gradient'],
  colours: ['violet'],
  typography: 'Clear hierarchy',
  composition: 'Framed metric',
  dataAndControls: ['segmented bars'],
  transferableIdeas: ['Layered metric surface'],
};
const design = {
  outcome: 'ready',
  summary: 'Created a card',
  directions: [
    { id: 'A', title: 'Glass', description: 'Depth and data', figmaUrl: url },
  ],
};

for (const locked of [false, true])
test(`learns before designing, critiques and repairs, then reuses visual memory (exclusive = ${locked})`, async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'lucid-design-loop-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  writeFileSync(
    join(directory, 'design-mcp.json'),
    JSON.stringify({
      mcpServers: { figma: { type: 'http', url: 'https://mcp.figma.com/mcp' } },
    }),
  );
  const store = new AutomationStore(join(directory, 'automations'));
  let studies = 0,
    reviews = 0,
    repairs = 0,
    missingScreenshot = false,
    omitProposal = false,
    screenshotLimit = Infinity;
  const provider: AgentExecutor = {
    name: 'fixture',
    async run() {
      throw new Error('Streaming only');
    },
    async *runStream(input) {
      let text: unknown;
      if (input.userPrompt.startsWith('VISUAL_REFERENCE_STUDY')) {
        studies++;
        if (locked) {
          assert.equal(input.cwd, directory);
          assert.equal(input.noTools, true);
          assert.equal(input.isolateContext, true);
        }
        assert.equal(input.mcp, undefined);
        assert.deepEqual(input.readTools, []);
        assert.equal(input.images?.length, 1);
        assert.ok(!input.userPrompt.includes('Product brief'));
        text = { observations: [observation] };
      } else if (input.userPrompt.startsWith('VISUAL_REFERENCE_SYNTHESIS')) {
        text = {
          families: [
            {
              name: 'Instrument glass',
              description: 'Layered surfaces and segmented data',
              sources: [pin],
              confidence: 'high',
            },
          ],
        };
      } else if (input.userPrompt.startsWith('VISUAL_DESIGN_CRITIQUE')) {
        reviews++;
        assert.ok(
          input.userPrompt.includes(ownerFeedback),
          'reviewer receives the latest rejection and changed scope',
        );
        assert.ok(!input.mcp!.allowedTools!.includes('mcp__figma__use_figma'));
        assert.ok(input.userPrompt.includes('Instrument glass'));
        const inspected = [
          ...(omitProposal ? [] : [url]),
          ...detailFrames,
          ownerReference,
        ];
        if (!missingScreenshot)
          for (const _ of inspected.slice(0, screenshotLimit))
            yield {
              type: 'tool_call',
              name: 'mcp__figma__get_screenshot',
              phase: 'start',
            };
        text = {
          verdict: reviews === 1 ? 'revise' : 'pass',
          summary: 'Compared actual material depth with source',
          inspected,
          references: [pin, ownerReference],
          issues:
            reviews === 1
              ? [
                  {
                    directionId: 'A',
                    issue: 'Flat panel loses the source depth',
                    change: 'Restore visible translucent layers',
                  },
                ]
              : [],
        };
      } else {
        if (input.userPrompt.startsWith('VISUAL_DESIGN_REPAIR')) repairs++;
        else
          assert.ok(
            input.userPrompt.includes(
              'The host then runs the separate reviewer',
            ),
            'design generation does not require automation/history tools to save its result',
          );
        assert.ok(
          input.userPrompt.includes(ownerFeedback),
          'generation and repair preserve the latest owner feedback',
        );
        assert.ok(input.userPrompt.includes('Instrument glass'));
        yield {
          type: 'tool_call',
          name: 'mcp__figma__use_figma',
          phase: 'start',
        };
        text = design;
      }
      yield { type: 'done', text: JSON.stringify(text) };
    },
  };
  const accounts = new ProviderAccountStore(join(directory, 'profiles'));
  if (locked) {
    mkdirSync(join(directory, '.git'));
    const view = accounts.view();
    const rule = { scope: 'organization', provider: 'codex', target: 'github.com/team', accountId: 'work', exclusive: true };
    t.mock.method(accounts, 'view', () => ({ ...view, routing: { ...view.routing, rules: [rule] } }));
    t.mock.method(accounts, 'repository', (path: string) => path === directory ? 'github.com/team/app' : undefined);
    store.runtime.set('automation-job-origin', 'designer', 'github.com/team/app');
  }
  const designer = createDeckDesigner({
    policy: new RepositoryPolicy(accounts),
    directory,
    store,
    config: { repos: [{ id: 'app', path: directory }], repoRoots: [] } as unknown as DaemonConfig,
    providers: { claude: provider, codex: provider },
    references: async () => ({
      pins: [
        { title: 'Glass', link: pin, image: 'https://i.pinimg.com/image.png' },
      ],
      images: [],
      visualReferences: [
        {
          source: pin,
          title: 'Glass',
          hash: 'abc',
          image: { mediaType: 'image/png', dataBase64: 'fixture' },
        },
      ],
    }),
  });
  const input = DeckDesignerInputSchema.parse({
    repoId: locked ? 'app' : undefined,
    brief: 'Product brief: explore a timer',
    pinterestUrl: 'https://www.pinterest.com/me/cards/',
    figmaUrl: 'https://www.figma.com/design/abc/Card',
    schedule: { frequency: 'manual', timezone: 'UTC' },
  });
  const run = (id: string): AutomationRun => ({
    id,
    jobId: 'designer',
    jobName: 'Designer',
    input,
    stage: 'design',
    trigger: 'manual',
    status: 'running',
    startedAt: new Date().toISOString(),
    summary: '',
    directions: [],
    feedback: [{ at: new Date().toISOString(), text: ownerFeedback }],
  });
  const first = await designer.execute(
    { input } as AutomationJob,
    run('run-one'),
    new AbortController().signal,
  );
  assert.equal(first.status, 'needs_review');
  assert.equal(store.run('run-one').critiques!.length, 2);
  assert.deepEqual(
    store.run('run-one').critiques![1]!.inspected,
    [url],
    'the original inspected field stays readable by clients limited to three roots',
  );
  assert.deepEqual(
    store.run('run-one').critiques![1]!.additionalInspected,
    [...detailFrames, ownerReference],
    'a board review retains its extra detail and reference screenshots separately',
  );
  assert.equal(store.run('run-one').referenceStudy!.studied, 1);
  assert.equal(repairs, 1);
  await designer.execute(
    { input } as AutomationJob,
    run('run-two'),
    new AbortController().signal,
  );
  assert.equal(
    studies,
    1,
    'second run reuses the visual observations without a manual taste edit',
  );
  assert.equal(store.run('run-two').referenceStudy!.reused, 1);
  missingScreenshot = true;
  await assert.rejects(
    designer.execute(
      { input } as AutomationJob,
      run('run-three'),
      new AbortController().signal,
    ),
    /every proposal screenshot/,
  );
  assert.equal(
    store.run('run-three').directions[0]!.figmaUrl,
    url,
    'a failed review retains the actual artifact',
  );
  missingScreenshot = false;
  omitProposal = true;
  await assert.rejects(
    designer.execute(
      { input } as AutomationJob,
      run('run-four'),
      new AbortController().signal,
    ),
    /every proposal screenshot/,
    'detail and reference screenshots cannot replace the required proposal root',
  );
  omitProposal = false;
  screenshotLimit = 1;
  await assert.rejects(
    designer.execute(
      { input } as AutomationJob,
      run('run-five'),
      new AbortController().signal,
    ),
    /every proposal screenshot/,
    'the reviewer must fetch enough screenshots to support every reported node',
  );
});
