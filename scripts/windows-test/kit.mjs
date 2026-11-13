import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export async function digest(file, algorithm = 'sha256', encoding = 'hex') {
  const hash = createHash(algorithm);
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest(encoding);
}

const filename = value => typeof value === 'string' && /^[\w.-]+$/.test(value) && !value.startsWith('.');

export async function kitInputs(installerDirectory, packageDirectory) {
  const desktop = JSON.parse(await readFile(join(installerDirectory, 'artifact.json'), 'utf8'));
  const agent = JSON.parse(await readFile(join(packageDirectory, 'pack-report.json'), 'utf8'));
  if (desktop.platform !== 'windows' || desktop.arch !== 'x64' || desktop.signing !== 'test-only')
    throw Error('This kit requires an unsigned Windows x64 private-test installer');
  if (!/^[a-f0-9]{40}$/.test(desktop.commit) || !/^[a-f0-9]{40}$/.test(desktop.tree)
    || agent.source?.dirty !== false || agent.source.commit !== desktop.commit || agent.source.tree !== desktop.tree)
    throw Error('Desktop and daemon must come from the same clean source revision');
  const installers = desktop.files?.filter(file => filename(file.path) && file.path.endsWith('.exe'));
  if (installers?.length !== 1 || !filename(agent.filename) || !agent.filename.endsWith('.tgz') || agent.name !== '@opencorelabs/lucidity')
    throw Error('Expected one installer and the Lucidity daemon archive');
  const installer = join(installerDirectory, installers[0].path);
  const archive = join(packageDirectory, agent.filename);
  if (await digest(installer, 'sha512', 'base64') !== installers[0].sha512
    || `sha512-${await digest(archive, 'sha512', 'base64')}` !== agent.integrity)
    throw Error('Build artifact checksum mismatch');
  return { installer, archive, installerHash: installers[0].sha512, archiveHash: agent.integrity,
    commit: desktop.commit, tree: desktop.tree, desktopVersion: desktop.version, agentVersion: agent.version };
}

// A kit must move between folders without following junctions into a build PC.
export async function kitFiles(directory, prefix = '') {
  const result = [];
  for (const entry of await readdir(join(directory, prefix), { withFileTypes: true })) {
    const name = prefix ? `${prefix}/${entry.name}` : entry.name;
    const stat = await lstat(join(directory, name));
    if (stat.isSymbolicLink() || (!stat.isFile() && !stat.isDirectory())) throw Error(`Non-portable kit entry: ${name}`);
    if (/^(?:\.git|\.env(?:\..*)?|\.npmrc|\.gitconfig|\.ssh|\.lucidity|\.codex|\.claude)$/i.test(entry.name))
      throw Error(`Local configuration cannot be included in a kit: ${name}`);
    if (stat.isDirectory()) result.push(...await kitFiles(directory, name));
    else result.push(name);
  }
  return result.sort();
}

export function launcher(command, { pause = true } = {}) {
  return [
    '@echo off', 'setlocal DisableDelayedExpansion', 'set "KIT=%~dp0"',
    'set "PATH=%KIT%tools\\node;%KIT%tools\\git\\cmd;%KIT%runtime\\node_modules\\.bin;%PATH%"',
    'cd /d "%USERPROFILE%"', command, 'set "RESULT=%ERRORLEVEL%"',
    ...(pause ? ['if not "%~1"=="--noninteractive" pause'] : []), 'exit /b %RESULT%', '',
  ].join('\r\n');
}

export async function writeLaunchers(directory, installerName) {
  const node = '"%KIT%tools\\node\\node.exe"';
  const cli = '"%KIT%runtime\\node_modules\\@opencorelabs\\lucidity\\bin\\lucidity.js"';
  const commands = {
    '1-Sign-in-Codex.cmd': `${node} "%KIT%runtime\\node_modules\\@openai\\codex\\bin\\codex.js" login`,
    '2-Connect-Computer.cmd': `${node} ${cli} setup`,
    'Start-Agent.cmd': `${node} ${cli} --deliver stdout`,
    'Check-Installation.cmd': `${node} "%KIT%check-installation.mjs"`,
  };
  for (const [name, command] of Object.entries(commands)) await writeFile(join(directory, name), launcher(command));
  await writeFile(join(directory, 'READ ME FIRST.txt'), `LUCIDITY WINDOWS PRIVATE TEST (x64)

Extract or copy the entire folder to a permanent location on this PC first.
Run Check-Installation.cmd, then double-click ${installerName}.
This unsigned test installer may show an unknown-publisher warning.

1. Run 1-Sign-in-Codex.cmd and complete your own provider sign-in.
2. Run 2-Connect-Computer.cmd. Connect this PC to your Lucidity account,
   select Codex, and keep the agent window open after setup.
3. Open Lucidity Code and sign in to the same Lucidity account.
4. Try a small test repository, then continue from your phone.

Use Start-Agent.cmd later if the agent window has closed. Do not start a
second copy while it is still running. The PC must stay awake and online.
Automatic background startup and managed updates are not enabled by this kit.
Node, Git and the agent are included; no npm publication is needed.
This kit targets Codex. Claude's Git Bash requirement is not supplied by MinGit.

Keep this folder while testing. Credentials and history stay in your Windows
user profile, outside this folder. Never share your signed-in user profile.
Use a fresh generated kit for another tester, after distribution/license review.
The daemon package includes its corresponding source and license notices.
This is private acceptance testing, not Microsoft Store or public release approval.
`);
}
