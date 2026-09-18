import assert from 'node:assert/strict';
import test from 'node:test';
import {
  notePath,
  obsidianMarkdown,
  resolveVaultLink,
  vaultRows,
  vaultTreeRows,
} from './vault-browser';
import type { VaultFile } from './types';

const files: VaultFile[] = [
  { path: 'Trips/Japan.md', title: 'Japan', kind: 'note', modifiedAt: 3 },
  { path: 'Trips/ticket.pdf', title: 'ticket.pdf', kind: 'document', modifiedAt: 2 },
  { path: 'Trips/Other/Plan.md', title: 'Plan', kind: 'note', modifiedAt: 1 },
  { path: 'Ideas/Plan.md', title: 'Plan', kind: 'note', modifiedAt: 0 },
];

test('file explorer expands nested folders without dropping attachments or sibling folders', () => {
  assert.deepEqual(
    vaultTreeRows(files, new Set()).map(({ path, depth }) => [path, depth]),
    [
      ['Ideas', 0],
      ['Trips', 0],
    ]
  );
  assert.deepEqual(
    vaultTreeRows(files, new Set(['Trips', 'Trips/Other'])).map(({ path, depth }) => [path, depth]),
    [
      ['Ideas', 0],
      ['Trips', 0],
      ['Trips/Other', 1],
      ['Trips/Other/Plan.md', 2],
      ['Trips/Japan.md', 1],
      ['Trips/ticket.pdf', 1],
    ]
  );
});

test('browser groups folders and searches/filter documents without reading content', () => {
  assert.deepEqual(
    vaultRows(files, '', 'all', '').map((row) => row.path),
    ['Ideas', 'Trips']
  );
  assert.deepEqual(
    vaultRows(files, 'Trips', 'all', '').map((row) => row.path),
    ['Trips/Other', 'Trips/Japan.md', 'Trips/ticket.pdf']
  );
  assert.deepEqual(
    vaultRows(files, 'Trips', 'document', '').map((row) => row.path),
    ['Trips/ticket.pdf']
  );
  assert.equal(vaultRows(files, '', 'all', 'japan')[0].path, 'Trips/Japan.md');
});

test('new-note names cannot escape the chosen folder or overwrite hidden configuration', () => {
  assert.equal(notePath('A trip', 'Trips'), 'Trips/A trip.md');
  for (const name of ['../lost', 'a/b', '\\escape', '.obsidian', '\0'])
    assert.throws(() => notePath(name, 'Trips'));
});

test('Obsidian links and embeds render without modifying inline/fenced code', () => {
  assert.equal(obsidianMarkdown('[[Trips/Japan|Trip]]'), '[Trip](lucidity-vault:Trips%2FJapan)');
  assert.match(obsidianMarkdown('![[ticket.pdf]]'), /^\[Attachment: ticket.pdf\]/);
  assert.equal(
    obsidianMarkdown('`[[untouched]]`\n```\n[[also untouched]]\n```'),
    '`[[untouched]]`\n```\n[[also untouched]]\n```'
  );
});

test('local links stay inside the vault and ambiguous wiki targets are not guessed', () => {
  assert.equal(resolveVaultLink('Trips/Japan.md', 'ticket.pdf', files), 'Trips/ticket.pdf');
  assert.equal(
    resolveVaultLink('Trips/Japan.md', 'lucidity-vault:Japan%23Arrival', files),
    'Trips/Japan.md'
  );
  assert.equal(resolveVaultLink('Trips/Japan.md', 'lucidity-vault:Plan', files), null);
  assert.equal(resolveVaultLink('Trips/Japan.md', '../Ideas/Plan.md', files), 'Ideas/Plan.md');
  for (const href of [
    '../../Ideas/Plan.md',
    'file:///private/note.md',
    'javascript:alert(1)',
    '../.obsidian/settings.json',
    '%',
  ])
    assert.equal(resolveVaultLink('Trips/Japan.md', href, files), null);
});

test('wiki paths survive a transferred vault nested below the cloud root', () => {
  const nested = files.map((file) => ({ ...file, path: `Obsidian/${file.path}` }));
  assert.equal(
    resolveVaultLink('Obsidian/Ideas/Plan.md', 'lucidity-vault:Trips%2FJapan', nested),
    'Obsidian/Trips/Japan.md'
  );
  assert.equal(
    resolveVaultLink('Obsidian/Ideas/Plan.md', 'lucidity-vault:Trips%2FJapan', [
      ...nested,
      ...files.map((file) => ({ ...file, path: `Other/${file.path}` })),
    ]),
    null
  );
});
