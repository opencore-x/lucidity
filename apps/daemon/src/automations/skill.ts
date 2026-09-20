import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Project-scoped installation is explicit and never replaces a customized skill. */
export function installAutomationSkill(
  client: string = 'both',
  root = process.cwd(),
) {
  if (!['claude', 'codex', 'both'].includes(client))
    throw new Error(
      'Use lucidity automations install-skill [claude|codex|both] from your project directory.',
    );
  const directory = dirname(fileURLToPath(import.meta.url));
  const source = [
    join(directory, '../skills/lucidity-automations/SKILL.md'),
    join(directory, '../../skills/lucidity-automations/SKILL.md'),
  ].find(existsSync);
  if (!source)
    throw new Error(
      'This installation is missing the automation skill. Reinstall Lucidity.',
    );
  const content = readFileSync(source, 'utf8');
  const targets = (
    client === 'both'
      ? ['.agents', '.claude']
      : [client === 'codex' ? '.agents' : '.claude']
  ).map((folder) => join(root, folder, 'skills/lucidity-automations/SKILL.md'));
  for (const target of targets)
    if (existsSync(target) && readFileSync(target, 'utf8') !== content)
      throw new Error(
        `A customized skill exists at ${target}. Keep it or update it explicitly; it was not replaced.`,
      );
  for (const target of targets) {
    if (existsSync(target)) continue;
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content, { flag: 'wx' });
  }
  return targets;
}
