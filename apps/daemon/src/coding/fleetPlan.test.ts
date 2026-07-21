import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildConductPlanPrompt,
  pathsOverlap,
  detectOverlaps,
  parseFleetPlan,
  integrationOrder,
} from './fleetPlan.js';

// A deterministic pool of REAL uuidv7 ids, so parsed plans pass FleetPlanSchema (z.uuidv7()).
const IDS = [
  '019f861a-7dd6-74b0-9a46-15271385fc0f',
  '019f861a-91af-7fa8-97bd-a23dafd6513f',
  '019f861a-abfe-71ed-bd9c-aec5eb795934',
  '019f861a-b73c-7298-abd7-74aa8c18358e',
];
function idGen() {
  let i = 0;
  return () => IDS[i++] ?? `019f861a-0000-7000-8000-00000000000${i}`;
}

test('pathsOverlap: same file, directory prefix, and disjoint', () => {
  assert.equal(pathsOverlap('src/config.ts', 'src/config.ts'), true);
  assert.equal(pathsOverlap('src', 'src/config.ts'), true);
  assert.equal(pathsOverlap('src/**', 'src/config.ts'), true);
  assert.equal(pathsOverlap('src/a.ts', 'src/b.ts'), false);
  assert.equal(pathsOverlap('apps/api', 'apps/mobile'), false);
  // A near-miss prefix that isn't a real directory boundary must NOT overlap.
  assert.equal(pathsOverlap('src/config', 'src/configuration.ts'), false);
});

test('detectOverlaps: flags exactly the colliding pair, with the shared path', () => {
  const workers = [
    { workerId: IDS[0]!, title: 'a', brief: 'a', ownedPaths: ['src/config.ts'], mergeOrder: 1 },
    { workerId: IDS[1]!, title: 'b', brief: 'b', ownedPaths: ['src/config.ts', 'src/ui.ts'], mergeOrder: 2 },
    { workerId: IDS[2]!, title: 'c', brief: 'c', ownedPaths: ['docs/readme.md'], mergeOrder: 3 },
  ];
  const overlaps = detectOverlaps(workers);
  assert.ok(overlaps && overlaps.length === 1, 'one overlapping pair');
  assert.equal(overlaps![0]!.a, IDS[0]);
  assert.equal(overlaps![0]!.b, IDS[1]);
  assert.deepEqual(overlaps![0]!.paths, ['src/config.ts']);
});

test('detectOverlaps: fully disjoint workers → undefined', () => {
  const workers = [
    { workerId: IDS[0]!, title: 'a', brief: 'a', ownedPaths: ['apps/api'], mergeOrder: 1 },
    { workerId: IDS[1]!, title: 'b', brief: 'b', ownedPaths: ['apps/mobile'], mergeOrder: 2 },
  ];
  assert.equal(detectOverlaps(workers), undefined);
});

test('parseFleetPlan: fenced json → validated plan with minted ids and overlaps', () => {
  const text = [
    'Here is my split into three lanes.',
    '```json',
    JSON.stringify({
      workers: [
        { title: 'theme hook', brief: 'add the theme provider', ownedPaths: ['src/theme.ts'], mergeOrder: 1 },
        { title: 'screens', brief: 'wire the toggle', ownedPaths: ['src/theme.ts', 'src/screens'], mergeOrder: 2 },
      ],
    }),
    '```',
  ].join('\n');
  const plan = parseFleetPlan(text, { goal: 'dark mode', genId: idGen() });
  assert.equal(plan.goal, 'dark mode');
  assert.equal(plan.workers.length, 2);
  assert.equal(plan.workers[0]!.workerId, IDS[0]);
  assert.equal(plan.workers[1]!.workerId, IDS[1]);
  assert.equal(plan.workers[0]!.title, 'theme hook');
  // The two share src/theme.ts → one overlap flagged.
  assert.ok(plan.overlaps && plan.overlaps.length === 1);
});

test('parseFleetPlan: bare json (no fence) and mergeOrder fallback to array index', () => {
  const text = JSON.stringify({
    workers: [
      { title: 'one', brief: 'do one', ownedPaths: ['a'] },
      { title: 'two', brief: 'do two', ownedPaths: ['b'] },
    ],
  });
  const plan = parseFleetPlan(text, { goal: 'g', genId: idGen() });
  assert.equal(plan.workers[0]!.mergeOrder, 1);
  assert.equal(plan.workers[1]!.mergeOrder, 2);
});

test('parseFleetPlan: throws readably on non-JSON output', () => {
  assert.throws(() => parseFleetPlan('I could not make a plan.', { goal: 'g' }), /no JSON block/);
});

test('integrationOrder: sorts by mergeOrder ascending, stable', () => {
  const plan = parseFleetPlan(
    JSON.stringify({
      workers: [
        { title: 'late', brief: 'x', ownedPaths: ['a'], mergeOrder: 3 },
        { title: 'early', brief: 'y', ownedPaths: ['b'], mergeOrder: 1 },
      ],
    }),
    { goal: 'g', genId: idGen() },
  );
  const order = integrationOrder(plan).map((w) => w.title);
  assert.deepEqual(order, ['early', 'late']);
});

test('buildConductPlanPrompt embeds the goal and asks for the fewest workers', () => {
  const p = buildConductPlanPrompt('ship the toggle');
  assert.match(p, /ship the toggle/);
  assert.match(p, /FEWEST/);
});
