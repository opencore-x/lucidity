import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { UPDATE_SERVICE_UNIT } from './servicePlan.js';

type Execute = (command: string, args: string[]) => Promise<{ stdout: string }>;
const execute: Execute = (command, args) => promisify(execFile)(command, args, { timeout: 10_000, maxBuffer: 16_384 });

/** A stopped or disabled unit remains registered and requires explicit recovery. */
export async function assertLinuxUpdaterAbsent(run: Execute = execute) {
  let output: string;
  try {
    output = (await run('/usr/bin/systemctl', ['--user', 'show', UPDATE_SERVICE_UNIT,
      '--property=Id,LoadState,ActiveState,SubState', '--no-pager'])).stdout;
  } catch (error) {
    const failure = error as { code?: unknown; stdout?: unknown };
    // systemctl may return LSB's "no such unit" status, but the status alone
    // cannot distinguish an absent unit from a failed manager inspection.
    if (failure.code !== 4 || typeof failure.stdout !== 'string') throw error;
    output = failure.stdout;
  }
  const expected = [`Id=${UPDATE_SERVICE_UNIT}`, 'LoadState=not-found', 'ActiveState=inactive', 'SubState=dead'].sort();
  const fields = output.trim().split(/\r?\n/).sort();
  if (fields.length !== expected.length || fields.some((field, index) => field !== expected[index]))
    throw Error('Could not confirm the Linux updater is absent. Inspect its user service before installation; no service was changed.');
}
