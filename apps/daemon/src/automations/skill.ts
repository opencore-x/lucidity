import { installSkills } from '../skills/install.js';

/** Compatibility entry point for the existing automation-only install command. */
export function installAutomationSkill(client = 'both', root = process.cwd()) {
  if (!['claude', 'codex', 'both'].includes(client))
    throw new Error('Use lucidity automations install-skill [claude|codex|both] from your project directory.');
  return installSkills(client, root, ['lucidity-automations']);
}
