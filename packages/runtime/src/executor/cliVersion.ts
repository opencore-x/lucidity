import { execFile } from 'node:child_process';

/**
 * The Claude Code CLI version this executor's flag surface was verified against.
 *
 * {@link import('./claudeCode.js').ClaudeCodeExecutor} drives the CLI by argv, and argv
 * is an UNSTABLE surface that changes on a CLI auto-update with no commit on our side.
 * That failure mode has already bitten us once: `--disallowedTools` became variadic in
 * Claude Code 2.x and silently swallowed the trailing positional prompt, which broke Chat
 * only (the code path skipped it via `--permission-mode`). It took three rounds to find
 * because nothing in the logs said which CLI produced the bad turn.
 *
 * So the daemon probes the live version at startup, logs it, and warns on major/minor
 * drift. The point is not to block — it is to leave a version line next to the next
 * mystery turn failure.
 *
 * Bump this after re-verifying the flags built in `ClaudeCodeExecutor.run`/`runStream`.
 */
export const EXPECTED_CLI_VERSION = '2.1.220';

/** How long to wait for `claude --version` before giving up. A wedged CLI must not
 *  hold up daemon startup — an unknown version is a warning, not a failure. */
const PROBE_TIMEOUT_MS = 5_000;

export interface CliVersion {
  major: number;
  minor: number;
  patch: number;
  /** The full version string as reported, e.g. `"2.1.220"`. */
  version: string;
  /** The raw stdout line, e.g. `"2.1.220 (Claude Code)"`. */
  raw: string;
}

/**
 * Parse `claude --version` stdout. The CLI prints `2.1.220 (Claude Code)`, but we only
 * anchor on the leading semver triple so a change to the trailing label can't break the
 * probe — a version check that itself breaks on a CLI update would defeat its purpose.
 * Returns null when no version can be found.
 */
export function parseCliVersion(stdout: string): CliVersion | null {
  const match = /(\d+)\.(\d+)\.(\d+)/.exec(stdout);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    version: `${match[1]}.${match[2]}.${match[3]}`,
    raw: stdout.trim(),
  };
}

/** Run `claude --version` and parse it. Resolves null on any failure (missing binary,
 *  non-zero exit, timeout, unparseable output) — the caller treats that as "unknown",
 *  and a genuinely missing CLI surfaces later with the executor's own ENOENT message. */
export function probeCliVersion(command = 'claude'): Promise<CliVersion | null> {
  return new Promise((resolve) => {
    execFile(
      command,
      ['--version'],
      { timeout: PROBE_TIMEOUT_MS },
      (err, stdout) => {
        if (err) {
          resolve(null);
          return;
        }
        resolve(parseCliVersion(stdout));
      },
    );
  });
}

export type CliVersionStatus = 'ok' | 'drift' | 'unknown';

export interface CliVersionCheck {
  status: CliVersionStatus;
  /** A line ready for the daemon's startup banner. */
  message: string;
  actual: CliVersion | null;
  expected: string;
}

/**
 * Compare the live CLI against {@link EXPECTED_CLI_VERSION}.
 *
 * Only major/minor drift is reported. Patch releases move constantly and flagging them
 * would train us to ignore the warning — the argv breakages we care about have landed on
 * minor bumps. This never throws and never blocks: an unexpected version is still very
 * likely to work, and refusing to start would be a worse failure than a noisy log line.
 */
export function checkCliVersion(
  actual: CliVersion | null,
  expected: string = EXPECTED_CLI_VERSION,
): CliVersionCheck {
  if (!actual) {
    return {
      status: 'unknown',
      message: `claude CLI version unknown (probe failed; expected ~${expected})`,
      actual: null,
      expected,
    };
  }
  const want = parseCliVersion(expected);
  const drifted =
    !want || actual.major !== want.major || actual.minor !== want.minor;
  if (drifted) {
    return {
      status: 'drift',
      message:
        `claude CLI ${actual.version} differs from the verified ${expected} — ` +
        `argv flags are unverified on this version; re-check the executor if turns misbehave`,
      actual,
      expected,
    };
  }
  return {
    status: 'ok',
    message: `claude CLI ${actual.version}`,
    actual,
    expected,
  };
}
