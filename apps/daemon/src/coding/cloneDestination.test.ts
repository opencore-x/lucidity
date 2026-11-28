import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertCloneDestinationFree, parseCloneSource, planClone } from './cloneDestination.js';

function folders() {
  const base = mkdtempSync(join(tmpdir(), 'clone-roots-'));
  const owner = join(base, 'acme'), parent = join(base, 'Projects'), personal = join(base, 'personal');
  for (const dir of [owner, join(parent, 'other-org'), personal]) mkdirSync(dir, { recursive: true });
  return { base, owner, parent, personal, close: () => rmSync(base, { recursive: true, force: true }) };
}

test('sources accept GitHub shorthand, https and scp-style URLs, and nothing local', () => {
  assert.deepEqual(parseCloneSource('acme/widgets'), { url: 'https://github.com/acme/widgets.git', owner: 'acme', name: 'widgets' });
  assert.deepEqual(parseCloneSource('https://github.com/acme/widgets.git'), { url: 'https://github.com/acme/widgets.git', owner: 'acme', name: 'widgets' });
  assert.deepEqual(parseCloneSource('git@github.com:acme/widgets.git'), { url: 'git@github.com:acme/widgets.git', owner: 'acme', name: 'widgets' });
  for (const bad of ['/etc/passwd', '../escape', '-u/x', 'file:///tmp/repo', '']) assert.equal(parseCloneSource(bad), undefined, bad);
});

test('a folder named after the owner takes the clone', () => {
  const f = folders();
  try {
    const plan = planClone('acme/widgets', [f.personal, f.owner, f.parent]);
    assert.equal(plan.destination, join(f.owner, 'widgets'));
    assert.equal(plan.repoId, 'acme/widgets');
  } finally { f.close(); }
});

test('a folder holding an owner folder takes owner/name, matching discovery ids', () => {
  const f = folders();
  try {
    const plan = planClone('https://github.com/other-org/tool.git', [f.personal, f.parent]);
    assert.equal(plan.destination, join(f.parent, 'other-org', 'tool'));
    assert.equal(plan.repoId, 'Projects/other-org/tool');
  } finally { f.close(); }
});

test('no match lists the folders to choose from, and a choice must be one of them', () => {
  const f = folders();
  try {
    const open = planClone('stranger/thing', [f.personal, f.parent]);
    assert.equal(open.destination, undefined);
    assert.deepEqual(open.roots, [f.personal, f.parent]);
    assert.throws(() => assertCloneDestinationFree(open), /Choose a repository folder/);
    const chosen = planClone('stranger/thing', [f.personal, f.parent], f.personal);
    assert.equal(chosen.destination, join(f.personal, 'thing'));
    assert.throws(() => planClone('stranger/thing', [f.personal], f.base), /repository folders/);
  } finally { f.close(); }
});

test('an existing destination or no folders at all stops the clone before git runs', () => {
  const f = folders();
  try {
    mkdirSync(join(f.owner, 'widgets'));
    assert.throws(() => assertCloneDestinationFree(planClone('acme/widgets', [f.owner])), /already exists/);
    assert.throws(() => planClone('acme/widgets', [join(f.base, 'missing')]), /Add a repository folder/);
  } finally { f.close(); }
});
