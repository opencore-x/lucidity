import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * The consumer end of the incident contract (#314): the SessionStart hook that greets a fresh
 * Claude Code session with any new bundles. Runs the real `.claude/hooks/incident-digest.sh`
 * against a throwaway $HOME so the producer (daemon) and consumer (hook) are verified against the
 * same on-disk shape — no device, no phone. The hook path is resolved from the repo root so this
 * doesn't hard-code a relative depth.
 */

/**
 * Resolved rather than hard-coded as a relative depth — but at module scope, so a
 * failure here takes the whole FILE down with an unhandled error rather than
 * failing one test. That is worth guarding: this runs anywhere the repo might not
 * be a normal checkout (a container mount, a sandbox, a shallow clone), and
 * "Command failed: git rev-parse" pointing at line 16 reads as a broken test file
 * rather than as "there is no git here".
 */
function findRepoRoot(): string | null {
  try {
    return execFileSync('git', ['rev-parse', '--show-toplevel'], {
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .toString()
      .trim();
  } catch {
    return null;
  }
}

const repoRoot = findRepoRoot();
const HOOK = repoRoot ? join(repoRoot, '.claude', 'hooks', 'incident-digest.sh') : '';
const skip = repoRoot ? false : 'needs a git checkout to locate the hook script';

function runHook(home: string): string {
  // The hook exits 0 and prints its digest to stdout; run it with HOME pointed at our sandbox.
  return execFileSync('sh', [HOOK], {
    env: { ...process.env, HOME: home },
  }).toString();
}

function sandbox(): string {
  const home = mkdtempSync(join(tmpdir(), 'lucid-hook-home-'));
  after(() => rmSync(home, { recursive: true, force: true }));
  return home;
}

test('the hook is a silent no-op when there are no incidents', { skip }, () => {
  const home = sandbox();
  assert.equal(runHook(home).trim(), '');
});

test('the hook greets a new bundle with its summary', { skip }, () => {
  const home = sandbox();
  const dir = join(home, '.lucidity', 'incidents');
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, '2026-07-17T12-00-00-000Z.json'),
    JSON.stringify({
      summary:
        'outbound-loss: abc123 — the prompt never reached the Mac [WRONG_ROOM]',
    }),
  );
  const out = runHook(home);
  assert.match(out, /1 new Lucid connection incident/);
  assert.match(out, /outbound-loss: abc123/);
});

test('a bundle already seen (older than the digest marker) is not re-announced', { skip }, () => {
  const home = sandbox();
  const dir = join(home, '.lucidity', 'incidents');
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, '2026-07-17T12-00-00-000Z.json'),
    JSON.stringify({ summary: 's' }),
  );
  runHook(home); // first run announces it and drops the marker
  const second = runHook(home); // nothing newer than the marker now
  assert.equal(second.trim(), '');
});
