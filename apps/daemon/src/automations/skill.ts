import { installSkills } from '../skills/install.js';

/** Compatibility entry point for the existing automation-only install command. */
export function installAutomationSkill(client = 'both', root = process.cwd()) {
  return installSkills(client, root, ['lucidity-automations']);
}
