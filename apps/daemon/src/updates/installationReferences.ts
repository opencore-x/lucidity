import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { lstat, readFile, readdir, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { inside } from './installationStore.js';
const execute = promisify(execFile);
export type Reference = { path: string; reason: string };
export type ReferenceOptions = {
  home?: string; configDirectory?: string; env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform; extraFiles?: string[];
  execute?: (command: string, args: string[]) => Promise<string>;
};

/** Extract only store paths. Raw configuration and process command lines never leave this collector. */
export function referencesInText(root: string, text: string, reason: string): Reference[] {
  const normalized = text.replace(/\\\\/g, '\\').replaceAll('\\/', '/');
  const escaped = root.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const matches = normalized.matchAll(new RegExp(`${escaped}[/\\\\]((?:[0-9]+\\.[0-9]+\\.[0-9]+[-+A-Za-z0-9.]*|\\.(?:prepare|trash)-[A-Za-z0-9-]+))(?=[/\\\\\\s"'<>]|$)`, 'g'));
  return [...new Set([...matches].map(m => join(root, m[1]!)))].map(path => ({ path, reason }));
}

/** Fresh on every destructive boundary. Failure to inspect OS processes blocks cleanup. */
export async function installationReferences(root: string, options: ReferenceOptions = {}): Promise<Reference[]> {
  const home = options.home ?? homedir(), env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const config = options.configDirectory ?? join(home, '.lucidity');
  const run = options.execute ?? (async (command, args) => (await execute(command, args,
    { timeout: 15_000, maxBuffer: 16 * 1024 * 1024, windowsHide: true })).stdout);
  const refs: Reference[] = [];
  const capture = (text: string, reason: string) => refs.push(...referencesInText(root, text, reason));
  async function file(path: string, reason: string) {
    let info;
    try { info = await lstat(path); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return; throw e; }
    const target = await realpath(path);
    if (inside(root, target)) capture(target, reason);
    if (info.isSymbolicLink()) info = await lstat(target);
    if (!info.isFile() || info.size > 16 * 1024 * 1024) throw new Error(`Cannot inspect installation reference file: ${path}`);
    const data = await readFile(target);
    capture(platform === 'darwin' && data.subarray(0, 6).toString() === 'bplist'
      ? await run('/usr/bin/plutil', ['-convert', 'xml1', '-o', '-', target]) : data.toString('utf8'), reason);
  }
  async function directory(path: string, suffix: string, reason: string) {
    let names: string[];
    try { names = await readdir(path); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return; throw e; }
    for (const name of names.filter(n => n.endsWith(suffix))) await file(join(path, name), reason);
  }
  const files = [
    join(config, 'coding-mcp.json'), join(config, 'bootstrap.json'), join(config, 'updates/bootstrap.json'),
    join(resolve(env.CODEX_HOME ?? join(home, '.codex')), 'config.toml'),
    join(resolve(env.CLAUDE_CONFIG_DIR ?? home), '.claude.json'), join(home, '.claude/settings.json'),
    join(home, '.cursor/mcp.json'), join(home, '.vscode/mcp.json'),
    join(home, 'Library/Application Support/Claude/claude_desktop_config.json'),
    ...(options.extraFiles ?? []),
  ];
  for (const path of files) await file(path, 'CLI/MCP/bootstrap configuration');
  // A saved bootstrap rollback needs its original supervisor even after ordinary
  // daemon retention advances. Receipts contain both old and new service paths.
  const upgrades = join(dirname(root), 'bootstrap-upgrades');
  let migrations: string[] = [];
  try { migrations = await readdir(upgrades); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  if (migrations.length > 64) throw Error('Bootstrap migration retention needs review');
  for (const migration of migrations) {
    if (!/^[a-f0-9]{64}$/.test(migration)) throw Error('Unexpected bootstrap migration record');
    await file(join(upgrades, migration, 'receipt.json'), 'bootstrap rollback receipt');
  }
  for (const dir of new Set([join(home, '.local/bin'), ...(env.PATH ?? env.Path ?? '').split(delimiter).filter(Boolean)])) {
    for (const name of platform === 'win32' ? ['lucidity.cmd', 'lucidity.ps1', 'lucidity'] : ['lucidity'])
      await file(join(dir, name), 'CLI launcher');
  }
  if (platform === 'darwin') {
    await directory(join(home, 'Library/LaunchAgents'), '.plist', 'service configuration');
    await directory('/Library/LaunchDaemons', '.plist', 'system service configuration');
    // A loaded service can differ from its on-disk plist.
    capture(await run('/bin/launchctl', ['print', `gui/${process.getuid?.()}`]), 'loaded service');
    for (const label of ['my.lucidity.daemon', 'my.lucidity.updater']) {
      try { capture(await run('/bin/launchctl', ['print', `gui/${process.getuid?.()}/${label}`]), 'loaded service'); }
      catch (error) {
        // A missing optional job is normal. Other inspection failures are not.
        if (!/could not find service|service not found/i.test(String((error as { stderr?: string }).stderr ?? error))) throw error;
      }
    }
  } else if (platform === 'linux') {
    await directory(join(home, '.config/systemd/user'), '.service', 'service configuration');
    await directory('/etc/systemd/system', '.service', 'system service configuration');
  }
  if (platform === 'darwin' || platform === 'linux') {
    capture(await run('ps', ['-u', String(process.getuid?.()), '-o', 'command=']), 'running process');
    // Includes native Claude/Codex executables and cwd, even with relative argv.
    capture(await run('lsof', ['-n', '-P', '-a', '-u', String(process.getuid?.()), '-d', 'cwd,txt', '-F', 'pn']), 'running executable or working directory');
  } else if (platform === 'win32') {
    capture(await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      '$ErrorActionPreference="Stop"; Get-CimInstance Win32_Process | Select-Object ExecutablePath,CommandLine | ConvertTo-Json -Compress; Get-CimInstance Win32_Service | Select-Object PathName | ConvertTo-Json -Compress; Get-ScheduledTask | Select-Object -ExpandProperty Actions | ConvertTo-Json -Compress']), 'running process or Windows service');
  } else throw new Error('Installation cleanup is unsupported on this platform');
  capture([process.execPath, ...process.argv, process.cwd()].join('\n'), 'current maintenance process');
  return refs.filter((r, i) => refs.findIndex(other => other.path === r.path && other.reason === r.reason) === i);
}
