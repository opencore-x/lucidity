// Read-only inventory and Obsidian-link check. Report contains paths and hashes,
// never note contents; keep it local rather than adding a personal report to git.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, join, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { parseFrontmatter } from '@lucidity/shared';
import { resolveVaultLink } from '../lib/notes/vault-browser';
import type { VaultFile } from '../lib/notes/types';

const root = resolve(process.argv[2]);
const output = process.argv[3];
if (!output) throw new Error('Provide a vault root and a local report path.');
const inventory: { path: string; bytes: number; sha256: string; hidden: boolean }[] = [];
let symlinks = 0;
function walk(directory: string) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) {
      symlinks++;
      continue;
    }
    const path = join(directory, entry.name);
    if (entry.isDirectory()) walk(path);
    else if (entry.isFile()) {
      const content = readFileSync(path);
      const rel = relative(root, path);
      inventory.push({
        path: rel,
        bytes: content.length,
        sha256: createHash('sha256').update(content).digest('hex'),
        hidden: rel.split('/').some((part) => part.startsWith('.')),
      });
    }
  }
}
walk(root);
const files: VaultFile[] = inventory
  .filter((file) => !file.hidden)
  .map((file) => ({
    path: file.path,
    title: file.path.split('/').pop()!,
    modifiedAt: 0,
    kind: file.path.toLowerCase().endsWith('.md') ? 'note' : 'document',
  }));
const unresolved: { source: string; target: string }[] = [];
let noteCount = 0,
  linkCount = 0,
  resolvedLinks = 0,
  invalidUtf8 = 0,
  oversizedNotes = 0;
for (const file of files.filter((file) => file.kind === 'note')) {
  const data = readFileSync(join(root, file.path));
  if (data.length > 8 * 1024 * 1024) {
    oversizedNotes++;
    continue;
  }
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(data);
  } catch {
    invalidUtf8++;
    continue;
  }
  parseFrontmatter(text);
  noteCount++;
  for (const match of text.matchAll(/!?\[\[([^\]\n]+)\]\]/g)) {
    const target = match[1].split('|')[0];
    linkCount++;
    if (resolveVaultLink(file.path, 'lucidity-vault:' + encodeURIComponent(target), files))
      resolvedLinks++;
    else unresolved.push({ source: file.path, target });
  }
}
const summary = {
  totalFiles: inventory.length,
  visibleFiles: files.length,
  hiddenFiles: inventory.filter((file) => file.hidden).length,
  bytes: inventory.reduce((sum, file) => sum + file.bytes, 0),
  readableNotes: noteCount,
  invalidUtf8,
  oversizedNotes,
  symlinks,
  wikiLinks: linkCount,
  resolvedLinks,
  unresolvedLinks: unresolved.length,
};
writeFileSync(
  output,
  JSON.stringify({ checkedAt: new Date().toISOString(), summary, inventory, unresolved }, null, 2),
  { mode: 0o600 }
);
console.log(JSON.stringify(summary, null, 2));
