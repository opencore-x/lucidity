// Removes everything under a staged release's node_modules that the API does
// not load at runtime: dev dependencies and the optional peers pnpm links into
// drizzle-orm (op-sqlite, expo-sqlite and the react-native tree behind them).
import { lstatSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, existsSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';

// infra/api/migrate.mjs loads pg through packages/db, where it is a dev dependency.
const migratorDependencies = [['packages/db', 'pg']];
const packages = ['apps/api', 'packages/db', 'packages/shared', 'packages/decisions'];

export function pruneRelease(stage) {
  const root = realpathSync(resolve(stage));
  const store = join(root, 'node_modules', '.pnpm');
  const keep = new Set();
  const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));

  const entries = (dir) => {
    const out = [];
    if (!existsSync(dir)) return out;
    for (const name of readdirSync(dir)) {
      if (name.startsWith('@')) {
        for (const inner of readdirSync(join(dir, name))) out.push(`${name}/${inner}`);
      } else out.push(name);
    }
    return out;
  };

  const visitStoreEntry = (storeDir) => {
    if (keep.has(storeDir)) return;
    keep.add(storeDir);
    const modules = join(storeDir, 'node_modules');
    const names = entries(modules);
    const own = names.find((name) => !lstatSync(join(modules, name)).isSymbolicLink());
    let optionalPeers = new Set();
    if (own) {
      const pkg = readJson(join(modules, own, 'package.json'));
      optionalPeers = new Set(
        Object.entries(pkg.peerDependenciesMeta ?? {}).filter(([, meta]) => meta?.optional).map(([name]) => name),
      );
    }
    for (const name of names) {
      if (name === own || optionalPeers.has(name)) continue;
      visitTarget(join(modules, name));
    }
  };

  const visitTarget = (link) => {
    let target;
    try { target = realpathSync(link); } catch { return; }
    if (!target.startsWith(store + sep)) return;
    visitStoreEntry(join(store, target.slice(store.length + 1).split(sep)[0]));
  };

  for (const dir of packages) {
    const pkg = readJson(join(root, dir, 'package.json'));
    const names = Object.keys({ ...pkg.dependencies, ...pkg.optionalDependencies });
    for (const name of names) visitTarget(join(root, dir, 'node_modules', name));
  }
  for (const [dir, name] of migratorDependencies) visitTarget(join(root, dir, 'node_modules', name));

  let removed = 0;
  for (const name of readdirSync(store)) {
    if (name === 'node_modules' || name === 'lock.yaml' || name.startsWith('.')) continue;
    if (!keep.has(join(store, name))) {
      rmSync(join(store, name), { recursive: true, force: true });
      removed++;
    }
  }

  const dropDangling = (dir) => {
    for (const name of entries(dir)) {
      const path = join(dir, name);
      if (lstatSync(path).isSymbolicLink() && !existsSync(path)) rmSync(path, { force: true });
    }
  };
  dropDangling(join(root, 'node_modules'));
  dropDangling(join(store, 'node_modules'));
  for (const name of keep) dropDangling(join(name, 'node_modules'));
  for (const dir of packages) dropDangling(join(root, dir, 'node_modules'));
  return { kept: keep.size, removed };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const stage = process.argv[2];
  if (!stage) throw new Error('Usage: prune-release.mjs <staged-release-directory>');
  console.log(JSON.stringify(pruneRelease(stage)));
}
