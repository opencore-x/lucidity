#!/usr/bin/env node
import { startUpdateService } from './updates/runner.js';

try {
  if (process.argv.length !== 3) throw new Error('Usage: node dist/updateService.js /absolute/path/to/bootstrap.json');
  const service = startUpdateService(process.argv[2]!);
  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    void service.stop().then(() => process.exit(0)).catch((error) => {
      console.error('[updater] Could not finish shutdown:', error instanceof Error ? error.message : String(error));
      process.exit(1);
    });
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
} catch (error) {
  console.error('[updater]', error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
