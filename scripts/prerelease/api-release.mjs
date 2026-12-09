import { appendFileSync, readFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// The hosted relay validates every room message against its own copy of
// @lucidity/shared, so changing a schema it parses can break apps that are newer
// than the deployed API. This finds those changes and asks the PR to say whether
// an API release has to ship with them.

const SHARED = 'packages/shared/src/';
const ROOM = 'apps/api/src/room/';
const isSource = (path) => path.endsWith('.ts') && !path.endsWith('.test.ts');

const strip = (text) => text
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/(^|\s)\/\/.*$/gm, '$1')
  .replace(/^import\b[^;]*;/gm, '');

const resolveImport = (from, specifier) => {
  const parts = from.split('/').slice(0, -1);
  for (const part of specifier.replace(/\.js$/, '').split('/')) {
    if (part === '..') parts.pop(); else if (part !== '.') parts.push(part);
  }
  return `${parts.join('/')}.ts`;
};

/** Shared source files whose schemas the relay's room code parses, and what those import. */
export function wireFiles(tree) {
  const imported = new Set();
  for (const [path, text] of tree) {
    if (!path.startsWith(ROOM)) continue;
    for (const match of text.matchAll(/import\s*\{([^}]*)\}\s*from\s*'@lucidity\/shared'/g)) {
      for (const part of match[1].split(',')) {
        const name = part.trim().split(/\s+as\s+/)[0];
        if (name && !name.startsWith('type ')) imported.add(name);
      }
    }
  }
  const definers = new Set(), unresolved = new Set(imported);
  for (const [path, text] of tree) {
    if (!path.startsWith(SHARED)) continue;
    for (const name of imported) {
      if (new RegExp(`^export (?:const|function|class|enum) ${name}\\b`, 'm').test(text)) {
        definers.add(path); unresolved.delete(name);
      }
    }
  }
  const files = new Set(), queue = [...definers];
  while (queue.length) {
    const path = queue.pop();
    if (files.has(path)) continue;
    files.add(path);
    for (const match of tree.get(path).matchAll(/from\s+'(\.{1,2}\/[^']+)'/g)) {
      const target = resolveImport(path, match[1]);
      if (tree.has(target)) queue.push(target);
    }
  }
  return { files, unresolved: [...unresolved] };
}

/** Declarations keyed by exported name, ignoring comments, imports and layout. */
export function declarations(text) {
  const chunks = new Map();
  let key = '(helpers)';
  for (const raw of strip(text).split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    if (/^export\b/.test(line)) {
      const named = line.match(/^export (?:default )?(?:declare )?(?:abstract )?(?:const|let|var|async function|function\*?|class|enum|type|interface) ([\w$]+)/);
      key = named ? named[1] : line.replace(/\s+/g, ' ');
    }
    chunks.set(key, `${chunks.get(key) ?? ''} ${line}`);
  }
  return new Map([...chunks].map(([name, code]) => [name, code
    .replace(/\s+/g, ' ').replace(/,\s*([)}\]])/g, '$1').replace(/\s*([{}()[\],;:=])\s*/g, '$1').trim()]));
}

/** Per file, the exported names whose declaration differs between two trees. */
export function schemaChanges(base, head) {
  const files = new Set([...wireFiles(base).files, ...wireFiles(head).files]);
  const changes = [];
  for (const file of [...files].sort()) {
    const before = base.has(file) ? declarations(base.get(file)) : new Map();
    const after = head.has(file) ? declarations(head.get(file)) : new Map();
    const names = [...new Set([...before.keys(), ...after.keys()])]
      .filter((name) => before.get(name) !== after.get(name)).sort();
    if (names.length) changes.push({ file: file.slice(SHARED.length), names });
  }
  return changes;
}

export function declaredRelease(body) {
  const match = /^[ \t]*(?:[-*][ \t]+)?\**API release\**:[ \t]*\**[ \t]*(not needed|needed)[ \t]*\**[ \t]*$/im.exec(body ?? '');
  return match ? match[1].toLowerCase() : null;
}

export function evaluate(changes, body) {
  const declared = declaredRelease(body);
  return { changes, declared, missing: changes.length > 0 && declared === null };
}

export function describe({ changes, declared, missing }) {
  if (!changes.length) return 'No change to the schemas the relay validates.';
  const shown = (names) => names.length > 8 ? `${names.slice(0, 8).join(', ')} and ${names.length - 8} more` : names.join(', ');
  const list = changes.map(({ file, names }) => `- ${file}: ${shown(names)}`).join('\n');
  const state = missing
    ? 'Add a line "API release: needed" or "API release: not needed" to the PR description.'
    : `API release: ${declared}.`;
  return `This change touches schemas the hosted relay validates:\n${list}\n${state}`;
}

function loadTree(revision) {
  const paths = execFileSync('git', ['ls-tree', '-r', '--name-only', revision, '--', SHARED, ROOM], { encoding: 'utf8' })
    .split('\n').filter((path) => path && isSource(path));
  const out = spawnSync('git', ['cat-file', '--batch'], {
    input: paths.map((path) => `${revision}:${path}\n`).join(''), maxBuffer: 256 * 1024 * 1024,
  });
  if (out.status !== 0) throw new Error(`git cat-file failed for ${revision}`);
  const tree = new Map();
  let offset = 0;
  for (const path of paths) {
    const end = out.stdout.indexOf('\n', offset);
    const size = Number(out.stdout.subarray(offset, end).toString().split(' ')[2]);
    tree.set(path, out.stdout.subarray(end + 1, end + 1 + size).toString('utf8'));
    offset = end + 1 + size + 1;
  }
  return tree;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const required = args.includes('--require');
  const bodyFile = args[args.indexOf('--body-file') + 1];
  const body = args.includes('--body-file') ? readFileSync(bodyFile, 'utf8') : process.env.PR_BODY ?? '';
  const { BASE_SHA, HEAD_SHA } = process.env;
  if (!/^[0-9a-f]{40}$/.test(BASE_SHA ?? '') || !/^[0-9a-f]{40}$/.test(HEAD_SHA ?? '')) throw new Error('Set BASE_SHA and HEAD_SHA to full commit ids.');
  const mergeBase = execFileSync('git', ['merge-base', BASE_SHA, HEAD_SHA], { encoding: 'utf8' }).trim();
  const result = evaluate(schemaChanges(loadTree(mergeBase), loadTree(HEAD_SHA)), body);
  const message = describe(result);
  console.log(message);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${message}\n`);
  if (result.missing) {
    console.log(`::${required ? 'error' : 'warning'} title=API release line missing::${message.split('\n').at(-1)}`);
    if (required) process.exitCode = 1;
  }
}
