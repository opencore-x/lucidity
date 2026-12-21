import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

type Convergence = { scenario: string; ms: number };
type RunReport = {
  environment: { revision: string; worktreeDirty: boolean };
  elapsedMs: number; turns: number; completed: number; reviewRequired: number;
  retries: number; providerCalls: number; failedSubmissions: number;
  convergence: Convergence[];
};
type Result = {
  client: 'desktop' | 'mobile'; args: string[]; exit: number | null; timedOut: boolean;
  output?: RunReport; error?: string; diagnostic?: object;
};

const quick = [
  ['drop', 'relay', '1', '0', '1'],
  ['stale', 'relay', '1', '0', '1'],
  ['mobile', 'relay', '1', '0', '1'],
];
const matrix = [
  ...quick,
  ['ack', 'relay', '1', '0', '1'],
  ['baseline', 'relay', '8', '0', '3'],
  ['stale', 'relay', '8', '0', '1'],
  ['precommit', 'relay', '8', '0', '1'],
  ['precommit-overlap', 'relay', '8', '0', '1'],
  ['crash', 'relay', '8', '0', '1'],
  ['mobile', 'relay', '8', '0', '1'],
];
const runner = fileURLToPath(new URL('./run.ts', import.meta.url));
const tsconfig = fileURLToPath(new URL('./tsconfig.json', import.meta.url));

async function execute(args: string[], timeoutMs: number): Promise<Result> {
  const client = args[0] === 'mobile' ? 'mobile' : 'desktop';
  const env = { ...process.env, TSX_TSCONFIG_PATH: tsconfig };
  // A Unix process group owns the fixture and daemon; timeout cleanup does not
  // use process-name matching or touch the installed daemon.
  const child = spawn(process.execPath, [...process.execArgv, runner, ...args], { env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '', stderr = '', timedOut = false;
  child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  const timer = setTimeout(() => {
    timedOut = true;
    if (child.pid) {
      try { process.kill(-child.pid, 'SIGKILL'); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error; }
    }
  }, timeoutMs);
  try {
    const exit = await new Promise<number | null>((resolve, reject) => { child.once('error', reject); child.once('close', resolve); });
    if (exit === 0 && !timedOut) {
      const output = JSON.parse(stdout) as RunReport;
      return { client, args, exit, timedOut, output };
    }
    const line = stderr.split('\n').find(line => line.startsWith('{"environment"'));
    const details = stderr.split('\n').find(line => /^(?:AssertionError|TypeError|Error:)/.test(line));
    const stages = stderr.split('\n').filter(line => line.startsWith('{"requestId"')).slice(-64)
      .map(line => JSON.parse(line) as object);
    return { client, args, exit, timedOut, ...(details ? { error: details } : {}),
      ...(line ? { diagnostic: JSON.parse(line) as object } : stages.length ? { diagnostic: { stages } } : {}) };
  } finally { clearTimeout(timer); }
}

function summarize(values: number[]) {
  values.sort((a, b) => a - b);
  const percentile = (p: number) => values.length ? +values[Math.ceil(values.length * p) - 1]!.toFixed(2) : null;
  return { n: values.length, p50Ms: percentile(.5), p95Ms: percentile(.95), p99Ms: percentile(.99) };
}

async function main() {
  const mode = process.argv[2] ?? 'quick';
  const timeoutMs = Number(process.argv[3] ?? 75_000);
  assert.ok(mode === 'quick' || mode === 'matrix');
  assert.ok(Number.isSafeInteger(timeoutMs) && timeoutMs >= 1_000 && timeoutMs <= 300_000);
  assert.notEqual(process.platform, 'win32', 'This fixture uses POSIX process-group cleanup');
  const runs: Result[] = [];
  for (const args of mode === 'quick' ? quick : matrix) {
    const result = await execute(args, timeoutMs);
    runs.push(result);
    console.error(`${args.join(' ')}: ${result.timedOut ? 'censored' : result.exit === 0 ? 'passed' : 'failed'}`,
      ...(result.error ? [result.error] : []));
  }
  const passed = runs.flatMap(run => run.output ? [run.output] : []);
  const total = (key: 'turns' | 'completed' | 'reviewRequired' | 'retries' | 'providerCalls' | 'failedSubmissions') =>
    passed.reduce((sum, run) => sum + run[key], 0);
  const outcomes = {
    turns: total('turns'), completed: total('completed'), reviewRequired: total('reviewRequired'),
    retries: total('retries'), providerCalls: total('providerCalls'), failedSubmissions: total('failedSubmissions'),
  };
  const convergence = Object.fromEntries((['desktop', 'mobile'] as const).map(client => [client, summarize(
    runs.filter(run => run.client === client).flatMap(run => run.output?.convergence.map(sample => sample.ms) ?? []),
  )]));
  const targetMs = 5_000;
  const failed = runs.length - passed.length;
  const targetMet = !failed && Object.values(convergence).every(value => value.p95Ms !== null && value.p95Ms < targetMs);
  console.log(JSON.stringify({ mode, timeoutMs, integratedRuns: runs.length, passed: passed.length, failed,
    censored: runs.filter(run => run.timedOut).length, outcomes, convergence, targetMs, targetMet, runs }, null, 2));
  if (failed || outcomes.failedSubmissions || outcomes.turns !== outcomes.providerCalls ||
      outcomes.turns !== outcomes.completed + outcomes.reviewRequired) process.exitCode = 1;
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
