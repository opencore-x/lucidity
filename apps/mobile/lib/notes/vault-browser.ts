import type { VaultFile } from './types';

export type VaultFilter = 'all' | 'note' | 'document';
export type VaultRow = { kind: 'folder'; path: string; title: string; count: number } | VaultFile;
export type VaultTreeRow = VaultRow & { depth: number };

/** A visible file tree: collapsed folders keep their contents out of the list. */
export function vaultTreeRows(files: VaultFile[], expanded: ReadonlySet<string>): VaultTreeRow[] {
  const result: VaultTreeRow[] = [];
  function visit(folder: string, depth: number) {
    const children = vaultRows(files, folder, 'all', '').sort((a, b) => {
      if (a.kind === 'folder' && b.kind !== 'folder') return -1;
      if (b.kind === 'folder' && a.kind !== 'folder') return 1;
      return a.path.localeCompare(b.path, undefined, { numeric: true, sensitivity: 'base' });
    });
    for (const child of children) {
      result.push({ ...child, depth });
      if (child.kind === 'folder' && expanded.has(child.path)) visit(child.path, depth + 1);
    }
  }
  visit('', 0);
  return result;
}

export function vaultRows(
  files: VaultFile[],
  folder: string,
  filter: VaultFilter,
  query: string
): VaultRow[] {
  const needle = query.trim().toLocaleLowerCase();
  const prefix = folder ? folder + '/' : '';
  const visible = files.filter(
    (file) =>
      file.path.startsWith(prefix) &&
      (filter === 'all' || file.kind === filter) &&
      (!needle ||
        file.path.toLocaleLowerCase().includes(needle) ||
        file.title.toLocaleLowerCase().includes(needle))
  );
  if (needle || filter !== 'all') return visible;
  const folders = new Map<string, number>();
  const rows: VaultRow[] = [];
  for (const file of visible) {
    const remaining = file.path.slice(prefix.length);
    const slash = remaining.indexOf('/');
    if (slash === -1) rows.push(file);
    else {
      const child = remaining.slice(0, slash);
      folders.set(child, (folders.get(child) ?? 0) + 1);
    }
  }
  return [
    ...[...folders]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([title, count]) => ({ kind: 'folder' as const, path: prefix + title, title, count })),
    ...rows,
  ];
}

export function notePath(name: string, folder: string): string {
  const value = name.trim();
  if (!value || value.startsWith('.') || /[\/\\\0]/.test(value))
    throw new Error('Use a file name without slashes or a leading dot.');
  return (
    (folder ? folder + '/' : '') + (value.toLowerCase().endsWith('.md') ? value : value + '.md')
  );
}

/** Preserve Obsidian links as tappable local links. Embeds open in Apple's
 * preview instead of uploading/decoding documents in a web view. */
export function obsidianMarkdown(body: string): string {
  // Leave fenced and inline code untouched.
  return body
    .split(/(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]*`)/g)
    .map((part, index) =>
      index % 2
        ? part
        : part.replace(/(!?)\[\[([^\]\n]+)\]\]/g, (_match, embed, target: string) => {
            const [destination, alias] = target.split('|');
            const label = (alias || destination.split('/').pop() || destination).replace(
              /[\[\]\\]/g,
              '\\$&'
            );
            return `[${embed ? 'Attachment: ' : ''}${label}](lucidity-vault:${encodeURIComponent(destination)})`;
          })
    )
    .join('');
}

export function resolveVaultLink(
  source: string,
  href: string,
  files: Pick<VaultFile, 'path'>[]
): string | null {
  const wiki = href.startsWith('lucidity-vault:');
  let target: string;
  try {
    target = decodeURIComponent(wiki ? href.slice('lucidity-vault:'.length) : href);
  } catch {
    return null;
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.includes('\\') || target.includes('\0'))
    return null;
  target = target.split('#')[0].split('?')[0];
  if (!target) return source;
  function normalize(value: string): string | null {
    const parts: string[] = [];
    for (const part of value.split('/')) {
      if (!part || part === '.') continue;
      if (part === '..') {
        if (!parts.length) return null;
        parts.pop();
      } else if (part.startsWith('.')) return null;
      else parts.push(part);
    }
    return parts.join('/');
  }
  const parent = source.includes('/') ? source.slice(0, source.lastIndexOf('/') + 1) : '';
  const candidates = [
    normalize(target.startsWith('/') ? target : parent + target),
    ...(wiki ? [normalize(target)] : []),
  ];
  const paths = new Set(files.map((file) => file.path));
  for (const candidate of candidates) {
    if (candidate && paths.has(candidate)) return candidate;
    if (candidate && paths.has(candidate + '.md')) return candidate + '.md';
  }
  if (wiki && !target.split('/').some((part) => part.startsWith('.'))) {
    // Imported Obsidian vaults may sit inside a parent folder. Preserve their
    // shortest unique links without rewriting the user's Markdown.
    const matches = files.filter(
      ({ path }) => path.endsWith('/' + target) || path.endsWith('/' + target + '.md')
    );
    if (matches.length === 1) return matches[0].path;
  }
  return null;
}
