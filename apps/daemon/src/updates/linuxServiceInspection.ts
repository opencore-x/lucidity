import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { UPDATE_SERVICE_UNIT } from './servicePlan.js';

type Execute = (command: string, args: string[]) => Promise<{ stdout: string }>;
const execute: Execute = (command, args) => promisify(execFile)(command, args, { timeout: 10_000, maxBuffer: 16_384 });

/** A stopped or disabled unit remains registered and requires explicit recovery. */
export async function assertLinuxUnitAbsent(unit: string, run: Execute = execute) {
  const expected = [`Id=${unit}`, 'LoadState=not-found', 'ActiveState=inactive', 'SubState=dead'].sort();
  const fields = (await linuxUnitProperties(unit, 'Id,LoadState,ActiveState,SubState', run)).sort();
  if (fields.length !== expected.length || fields.some((field, index) => field !== expected[index]))
    throw Error('Could not confirm the Linux updater is absent. Inspect its user service before installation; no service was changed.');
}

export async function linuxUnitProperties(unit: string, properties: string, run: Execute = execute) {
  if (![UPDATE_SERVICE_UNIT, 'lucidity-daemon.service'].includes(unit)) throw Error('Unexpected Lucidity unit identity');
  let output: string;
  try {
    output = (await run('/usr/bin/systemctl', ['--user', 'show', unit,
      `--property=${properties}`, '--no-pager'])).stdout;
  } catch (error) {
    const failure = error as { code?: unknown; stdout?: unknown };
    // systemctl may return LSB's "no such unit" status, but the status alone
    // cannot distinguish an absent unit from a failed manager inspection.
    if (failure.code !== 4 || typeof failure.stdout !== 'string') throw error;
    output = failure.stdout;
  }
  return output.trim().split(/\r?\n/);
}

export async function assertLinuxUpdaterAbsent(run: Execute = execute) {
  return assertLinuxUnitAbsent(UPDATE_SERVICE_UNIT, run);
}
