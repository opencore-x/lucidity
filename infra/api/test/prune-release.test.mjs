import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pruneRelease } from '../prune-release.mjs';

function storePackage(stage, id, name, extra = {}) {
  const dir = join(stage, 'node_modules/.pnpm', id, 'node_modules', name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name, ...extra }));
  return join(stage, 'node_modules/.pnpm', id, 'node_modules');
}

function link(from, to) {
  mkdirSync(join(to, '..'), { recursive: true });
  symlinkSync(from, to);
}

test('keeps runtime dependencies and drops dev dependencies and optional peers', () => {
  const stage = mkdtempSync(join(tmpdir(), 'prune-'));
  try {
    for (const dir of ['apps/api', 'packages/db', 'packages/shared', 'packages/decisions']) {
      mkdirSync(join(stage, dir, 'node_modules'), { recursive: true });
      writeFileSync(join(stage, dir, 'package.json'), JSON.stringify(dir === 'packages/db'
        ? { dependencies: { 'drizzle-orm': '1' }, devDependencies: { typescript: '1' } }
        : { dependencies: {} }));
    }
    const drizzle = storePackage(stage, 'drizzle', 'drizzle-orm', {
      peerDependenciesMeta: { 'op-sqlite': { optional: true } },
    });
    const pg = storePackage(stage, 'pg', 'pg');
    const opSqlite = storePackage(stage, 'op-sqlite', 'op-sqlite');
    const ts = storePackage(stage, 'ts', 'typescript');
    link(join(pg, 'pg'), join(drizzle, 'pg'));
    link(join(opSqlite, 'op-sqlite'), join(drizzle, 'op-sqlite'));
    link(join(drizzle, 'drizzle-orm'), join(stage, 'packages/db/node_modules/drizzle-orm'));
    link(join(ts, 'typescript'), join(stage, 'packages/db/node_modules/typescript'));

    pruneRelease(stage);

    const store = join(stage, 'node_modules/.pnpm');
    assert.ok(existsSync(join(store, 'drizzle')));
    assert.ok(existsSync(join(store, 'pg')));
    assert.ok(!existsSync(join(store, 'op-sqlite')));
    assert.ok(!existsSync(join(store, 'ts')));
    assert.ok(existsSync(join(stage, 'packages/db/node_modules/drizzle-orm/package.json')));
    assert.ok(!existsSync(join(drizzle, 'drizzle-orm/../op-sqlite')));
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
});
