import { existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const bundledSkills = ['lucidity', 'lucidity-task-handoff', 'lucidity-automations'] as const;
type SkillName = typeof bundledSkills[number];
const usage = 'lucidity skills install [claude|codex|both]';

/** Explicit project installation. Preflight every destination before creating files;
 * identical copies (including repository discovery links) are left untouched. */
export function installSkills(client = 'both', root = process.cwd(), names: readonly SkillName[] = bundledSkills): string[] {
  if (!['claude', 'codex', 'both'].includes(client)) throw new Error(`Use ${usage} from your project directory.`);
  const directory = dirname(fileURLToPath(import.meta.url));
  const project = realpathSync(root);
  const folders = client === 'both' ? ['.agents', '.claude'] : [client === 'codex' ? '.agents' : '.claude'];
  const entries = names.flatMap(name => {
    if (!bundledSkills.includes(name)) throw new Error('Unknown bundled skill');
    const source = [join(directory, name, 'SKILL.md'), join(directory, '../../skills', name, 'SKILL.md')].find(existsSync);
    if (!source) throw new Error(`This installation is missing the ${name} skill. Reinstall Lucidity.`);
    const content = readFileSync(source, 'utf8');
    return folders.map(folder => ({ target: join(project, folder, 'skills', name, 'SKILL.md'), content,
      parents: [join(project, folder), join(project, folder, 'skills'), join(project, folder, 'skills', name)] }));
  });
  function unchanged(target: string, content: string): boolean {
    try { lstatSync(target); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false; throw error; }
    if (readFileSync(target, 'utf8') !== content)
      throw new Error(`A customized skill exists at ${target}. Keep it or update it explicitly; it was not replaced.`);
    return true;
  }
  function checkParent(parent: string): void {
    try {
      const info = lstatSync(parent);
      if (info.isSymbolicLink() || !info.isDirectory()) throw new Error(`Skill destination must be a real directory: ${parent}`);
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  }
  for (const { target, content, parents } of entries) {
    if (unchanged(target, content)) continue;
    parents.forEach(checkParent);
  }
  for (const { target, content, parents } of entries) {
    if (unchanged(target, content)) continue;
    for (const parent of parents) { checkParent(parent); mkdirSync(parent, { recursive: true }); }
    const staging = mkdtempSync(join(dirname(target), '.lucidity-skill-'));
    try {
      const staged = join(staging, 'content.tmp');
      writeFileSync(staged, content, { flag: 'wx' });
      parents.forEach(checkParent);
      // Publish complete bytes without replacing a concurrently created file.
      linkSync(staged, target);
    } finally {
      rmSync(staging, { recursive: true, force: true });
    }
  }
  return entries.map(({ target }) => target);
}

export function runSkillsCli(args: string[], root = process.cwd()): void {
  if (!args.length || args.length === 1 && ['--help', '-h'].includes(args[0]!)) {
    process.stdout.write(`${usage}\nInstall bundled Lucidity skills into this project. Existing custom copies are preserved.\n`);
    return;
  }
  if (args[0] !== 'install' || args.length > 2) throw new Error(`Use ${usage}`);
  process.stdout.write(installSkills(args[1], root).join('\n') + '\n');
}
