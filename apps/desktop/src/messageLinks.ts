/** Shared by the renderer and the browser-opening IPC boundary. */
export function browserLink(value: unknown): string {
  if (typeof value !== 'string' || value.length > 8192) throw new Error('This link is not valid.');
  let url: URL;
  try { url = new URL(value); }
  catch { throw new Error('This link is not valid.'); }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password)
    throw new Error('Only web links can open in the browser.');
  return url.href;
}

export type MessageLink = { kind: 'web'; url: string } | { kind: 'file'; path: string; line?: number; column?: number };

// Resolve against the paired computer's checkout, never the desktop filesystem.
export function resolveMessageLink(href: string, workspacePath: string): MessageLink {
  if (!href || href.length > 8192 || /[\u0000-\u001f]/.test(href)) throw new Error('This link is not valid.');
  if (/^https?:/i.test(href)) return { kind: 'web', url: browserLink(href) };
  let target = href;
  if (/^file:/i.test(target)) {
    let url: URL;
    try { url = new URL(target); } catch { throw new Error('This file link is not valid.'); }
    if (url.hostname && url.hostname !== 'localhost') throw new Error('This file is outside the current worktree.');
    target = url.pathname + url.hash;
    if (/^\/[a-z]:\//i.test(target)) target = target.slice(1);
  }
  try { target = decodeURIComponent(target); }
  catch { throw new Error('This file link is not valid.'); }
  if (/[\u0000-\u001f]/.test(target)) throw new Error('This file link is not valid.');
  const location = target.match(/(?::(\d+)(?::(\d+))?|#L(\d+)(?:C(\d+))?(?:-L?\d+)?)$/);
  const line = location ? Number(location[1] || location[3]) : undefined;
  const column = location ? Number(location[2] || location[4] || 1) : undefined;
  if (location && (![line, column].every(value => Number.isSafeInteger(value) && value! > 0)))
    throw new Error('This file location is not valid.');
  if (location) target = target.slice(0, -location[0].length);
  if (/^[a-z][\w+.-]*:/i.test(target) && !/^[a-z]:[\\/]/i.test(target))
    throw new Error('This type of link is not supported here.');
  if (!workspacePath) throw new Error('Wait for the worktree to connect before opening this file.');
  const normalize = (path: string) => {
    const parts: string[] = [];
    for (const part of path.replace(/\\/g, '/').split('/')) {
      if (!part || part === '.') continue;
      if (part === '..') parts.pop(); else parts.push(part);
    }
    return parts;
  };
  const root = normalize(workspacePath);
  const absolute = /^(?:[\\/]|[a-z]:[\\/])/i.test(target);
  const parts = normalize(absolute ? target : `${workspacePath}/${target}`);
  const equal = /^[a-z]:/i.test(workspacePath)
    ? (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
    : (a: string, b: string) => a === b;
  if (!root.length || parts.length <= root.length || !root.every((part, i) => equal(part, parts[i] ?? '')))
    throw new Error('This file is outside the current worktree. Open its worktree to view it.');
  return { kind: 'file', path: parts.slice(root.length).join('/'), line, column };
}
