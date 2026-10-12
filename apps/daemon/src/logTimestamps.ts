type Level = 'log' | 'warn' | 'error';

/**
 * Put the time on every line the daemon logs. launchd appends stdout and stderr to
 * `daemon.out.log` and `daemon.err.log` with nothing added, so a relay 502 could not be placed
 * against the turn it interrupted (#505). Only the daemon run mode calls this: the CLI commands
 * print for a person and stay unstamped.
 */
export function stampLogs(target: Pick<Console, Level> = console, now: () => Date = () => new Date()): void {
  for (const level of ['log', 'warn', 'error'] as const) {
    const write = target[level].bind(target);
    target[level] = (...args: unknown[]) => write(now().toISOString(), ...args);
  }
}
