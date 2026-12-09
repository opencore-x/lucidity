import { existsSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, basename } from 'node:path';

type Provider = 'claude' | 'codex';
const prefix = { claude: '.claude', codex: '.codex' } as const;
const marker = { claude: ['.claude.json', 'settings.json', 'projects'], codex: ['auth.json'] } as const;

function canonical(path: string) { try { return realpathSync(path); } catch { return path; } }

/** Profile folders next to the default one that look signed in, so the user can pick one instead of typing a path. */
export function discoverProfiles(provider: Provider, linked: string[], home = homedir()): { directory: string; name: string }[] {
  const known = new Set(linked.map(canonical));
  let names: string[];
  try { names = readdirSync(home); } catch { return []; }
  return names
    .filter(name => name.startsWith(prefix[provider]))
    .map(name => join(home, name))
    .filter(path => { try { return statSync(path).isDirectory() && !known.has(canonical(path)) && marker[provider].some(file => existsSync(join(path, file))); } catch { return false; } })
    .map(directory => ({ directory, name: basename(directory) }))
    .slice(0, 8);
}
