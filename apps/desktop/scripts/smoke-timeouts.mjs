// A signed Intel bundle can take longer than the CI launch budget on its first Rosetta run.
export function smokeTimeouts(flags, host = process) {
  if (!flags.length) return { launch: 45_000, check: 15_000 };
  if (flags.length === 1 && flags[0] === '--rosetta-release' && host.platform === 'darwin' && host.arch === 'arm64')
    return { launch: 150_000, check: 120_000 };
  throw Error('Only --rosetta-release on an Apple Silicon Mac can extend desktop smoke timeouts.');
}
