import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { CODE_TURN_TRACE_PREFIX, codeTurnStages } from '../packages/shared/src/codeTurnTrace.ts';

const stages = new Set(codeTurnStages);
const uuid = '[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[89ab][a-f0-9]{3}-[a-f0-9]{12}';
const requestId = /^[a-f0-9]{8}-[a-f0-9]{4}-7[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const processId = new RegExp('^(desktop|renderer|relay|daemon)/' + uuid + '$', 'i');

function valid(record) {
  return record && typeof record.requestId === 'string' && requestId.test(record.requestId) &&
    typeof record.process === 'string' && processId.test(record.process) && stages.has(record.stage) &&
    Number.isFinite(record.monotonicMs) && record.monotonicMs >= 0 &&
    (record.attempt === undefined || Number.isSafeInteger(record.attempt) && record.attempt > 0);
}

const intervals = [
  ['submit to transcript commit', 'submit', 'transcript_committed'],
  ['submit to transcript frame', 'submit', 'transcript_frame'],
  ['main submit to outbox saved', 'submit_received', 'outbox_saved'],
  ['outbox save', 'outbox_save_start', 'outbox_saved'],
  ['outbox saved to first transport attempt', 'outbox_saved', 'transport_attempt'],
  ['transport attempt to socket write', 'transport_attempt', 'socket_write', true],
  ['receipt lookup to accepted status', 'delivery_status_start', 'delivery_status_accepted', true],
  ['receipt lookup to missing status', 'delivery_status_start', 'delivery_status_missing', true],
  ['main submit to observed acceptance', 'submit_received', 'acceptance_observed'],
  ['first transport attempt to observed acceptance', 'transport_attempt', 'acceptance_observed'],
  ['observed acceptance to first streamed delta', 'acceptance_observed', 'desktop_first_delta'],
  ['relay receipt to forward', 'relay_received', 'relay_forwarded', true],
  ['first daemon receipt to SQLite commit', 'daemon_received', 'sqlite_committed'],
  ['SQLite acceptance transaction', 'sqlite_accept_start', 'sqlite_committed', true],
  ['SQLite commit to durable first delta', 'sqlite_committed', 'delta_committed'],
  ['SQLite commit to queue start', 'sqlite_committed', 'queue_started'],
  ['queue start to provider pipeline', 'queue_started', 'provider_pipeline_start'],
  ['provider pipeline to first adapter setup', 'provider_pipeline_start', 'provider_setup_start'],
  ['adapter setup to ready', 'provider_setup_start', 'provider_ready', true],
  ['adapter ready to inference dispatch', 'provider_ready', 'inference_dispatch', true],
  ['inference dispatch to first provider delta', 'inference_dispatch', 'provider_first_delta', true],
  ['first provider delta to durable delta', 'provider_first_delta', 'delta_committed'],
];

function percentiles(values) {
  values.sort((a, b) => a - b);
  const rank = q => values.length ? Math.round(values[Math.ceil(values.length * q) - 1] * 1000) / 1000 : null;
  return { n: values.length, p50: rank(0.50), p95: rank(0.95) };
}

function collectIntervals(process, start, end, matchAttempt) {
  const starts = process.filter(row => row.stage === start);
  const ends = process.filter(row => row.stage === end);
  if (!matchAttempt) return starts.length && ends.length && ends[0].monotonicMs >= starts[0].monotonicMs
    ? [ends[0].monotonicMs - starts[0].monotonicMs] : [];
  const attempts = new Map(starts.filter(row => row.attempt !== undefined).map(row => [row.attempt, row.monotonicMs]));
  return ends.flatMap(row => {
    const at = attempts.get(row.attempt);
    return at !== undefined && row.monotonicMs >= at ? [row.monotonicMs - at] : [];
  });
}

export async function summarizeCodeTurnTrace(lines) {
  const requests = new Map();
  let invalidLines = 0, limitMarkers = 0;
  for await (const line of lines) {
    const i = line.indexOf(CODE_TURN_TRACE_PREFIX);
    if (i === -1) continue;
    const payload = line.slice(i + CODE_TURN_TRACE_PREFIX.length).trim();
    if (payload === 'limit reached') { limitMarkers++; continue; }
    let row;
    try { row = JSON.parse(payload); } catch { invalidLines++; continue; }
    if (!valid(row)) { invalidLines++; continue; }
    const { requestId, process, stage, monotonicMs, attempt } = row;
    if (!requests.has(requestId)) requests.set(requestId, new Map());
    const groups = requests.get(requestId);
    if (!groups.has(process)) groups.set(process, new Map());
    groups.get(process).set(JSON.stringify([stage, monotonicMs, attempt]), { stage, monotonicMs, attempt });
  }
  const sample = [...requests.values()]
    .map(groups => [...groups.values()].map(records => [...records.values()].sort((a, b) => a.monotonicMs - b.monotonicMs)))
    .filter(groups => groups.some(records => records.some(row => row.stage === 'submit' || row.stage === 'submit_received')));
  const coverage = Object.fromEntries(codeTurnStages.map(stage => {
    const observed = sample.filter(groups => groups.some(records => records.some(row => row.stage === stage))).length;
    return [stage, { observed, missing: sample.length - observed }];
  }));
  const milliseconds = Object.fromEntries(intervals.map(([label, start, end, matchAttempt]) => [
    label, percentiles(sample.flatMap(groups => groups.flatMap(rows => collectIntervals(rows, start, end, matchAttempt)))),
  ]));
  const observations = Object.fromEntries(codeTurnStages.map(stage => [
    stage, sample.reduce((n, groups) => n + groups.flat().filter(row => row.stage === stage).length, 0),
  ]));
  return { submitted: sample.length, unmatchedRequestIds: requests.size - sample.length, invalidLines, limitMarkers, coverage, observations, milliseconds };
}

async function* readLines(paths) {
  for (const path of paths) {
    const input = path === '-' ? process.stdin : createReadStream(path);
    yield* createInterface({ input, crlfDelay: Infinity });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const paths = process.argv.slice(2);
  try { console.log(JSON.stringify(await summarizeCodeTurnTrace(readLines(paths.length ? paths : ['-'])), null, 2)); }
  catch { console.error('Could not read trace input.'); process.exitCode = 1; }
}
