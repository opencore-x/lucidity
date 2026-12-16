import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// GitHub can check the declaration. Reviewers verify the private Lucidity tickets.
export function requireFallbackCleanup(body) {
  const lines = (body ?? '').replace(/<!--[\s\S]*?(?:-->|$)/g, '')
    .split(/\r?\n/).map(line => line.trim()).filter(line => /^Fallback cleanup:/i.test(line));
  if (lines.length !== 1 || !/^Fallback cleanup:\s*(?:none|LUCI-[1-9]\d*(?:\s*,\s*LUCI-[1-9]\d*)*)$/i.test(lines[0])) {
    throw new Error('Add one Fallback cleanup line listing Lucidity task IDs separated by commas, or write "Fallback cleanup: none". See docs/development-workflow.md#compatibility-fallbacks.');
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  requireFallbackCleanup(process.argv[2] ? readFileSync(process.argv[2], 'utf8') : process.env.PR_BODY);
}
