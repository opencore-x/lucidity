import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { UPDATE_SERVICE_LABEL } from './servicePlan.js';

type Execute = (command: string, args: string[]) => Promise<unknown>;
const execute: Execute = (command, args) => promisify(execFile)(command, args, { timeout: 10_000, maxBuffer: 16_384 });

export async function assertMacJobsAbsent(uid: number,
  labels = [UPDATE_SERVICE_LABEL, 'my.lucidity.daemon'], run: Execute = execute) {
  if (labels.length === 0) throw Error('Expected Lucidity launchd identities');
  for (const label of labels) {
    if (await macJobLoaded(uid, label, run))
      throw Error('Finish active work and unload the Lucidity service before migrating its bootstrap. No service was stopped.');
  }
}

/** An inspection failure is not evidence that a job is absent. */
export async function macJobLoaded(uid: number, label: string, run: Execute = execute): Promise<boolean> {
  if (!Number.isSafeInteger(uid) || uid < 1 ||
    !/^my\.lucidity\.(?:updater|daemon)(?:\.acceptance-[a-f0-9-]{36})?$/.test(label))
    throw Error('Expected a signed-in user and Lucidity launchd identities');
  try { await run('/bin/launchctl', ['print', `gui/${uid}/${label}`]); }
  catch (error) {
    const failure = error as { code?: unknown; stderr?: unknown };
    if (failure.code === 113 && String(failure.stderr).split(/\r?\n/).some(line =>
      line.trim() === `Could not find service "${label}" in domain for user gui: ${uid}`)) return false;
    throw error;
  }
  return true;
}
