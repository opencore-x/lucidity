import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const identifiers = ['runId', 'requestId', 'provider', 'model'];
const tokenFields = [
  'inputTokens', 'cachedInputTokens', 'cacheWriteInputTokens',
  'outputTokens', 'reasoningOutputTokens',
];
const countFields = ['requestCount', ...tokenFields, 'ordinaryInputTokens', 'totalTokens'];
const emptyCounts = () => Object.fromEntries(countFields.map((field) => [field, 0]));

function safeAdd(a, b) {
  const sum = a + b;
  if (!Number.isSafeInteger(sum)) throw new RangeError('Token count exceeds safe integer range');
  return sum;
}

function validate(record, index) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    throw new TypeError(`Record ${index + 1} must be an object`);
  }
  for (const field of identifiers) {
    if (typeof record[field] !== 'string' || !record[field].trim()) {
      throw new TypeError(`Record ${index + 1}: ${field} must be a nonempty string`);
    }
  }
  for (const field of tokenFields) {
    if (!Number.isSafeInteger(record[field]) || record[field] < 0) {
      throw new TypeError(`Record ${index + 1}: ${field} must be a nonnegative safe integer`);
    }
  }
  if (safeAdd(record.cachedInputTokens, record.cacheWriteInputTokens) > record.inputTokens) {
    throw new RangeError(`Record ${index + 1}: cached and cache-write tokens exceed input`);
  }
  if (record.reasoningOutputTokens > record.outputTokens) {
    throw new RangeError(`Record ${index + 1}: reasoning tokens exceed output`);
  }
}

/** Summarize completed requests. Cached input and reasoning are subsets, not extra tokens. */
export function summarize(records) {
  if (!Array.isArray(records)) throw new TypeError('records must be an array');
  const totals = emptyCounts();
  const groups = new Map();
  const seen = new Map();
  for (const [index, record] of records.entries()) {
    validate(record, index);
    const requestKey = JSON.stringify([record.runId, record.provider, record.requestId]);
    const fingerprint = JSON.stringify([record.model, ...tokenFields.map((field) => record[field])]);
    if (seen.has(requestKey)) {
      if (seen.get(requestKey) !== fingerprint) throw new Error(`Conflicting duplicate request: ${requestKey}`);
      continue;
    }
    seen.set(requestKey, fingerprint);
    const groupKey = JSON.stringify([record.runId, record.provider, record.model]);
    if (!groups.has(groupKey)) {
      groups.set(groupKey, { runId: record.runId, provider: record.provider, model: record.model, ...emptyCounts() });
    }
    const counts = {
      requestCount: 1,
      ...Object.fromEntries(tokenFields.map((field) => [field, record[field]])),
      ordinaryInputTokens: record.inputTokens - record.cachedInputTokens - record.cacheWriteInputTokens,
      totalTokens: safeAdd(record.inputTokens, record.outputTokens),
    };
    for (const target of [totals, groups.get(groupKey)]) {
      for (const field of countFields) target[field] = safeAdd(target[field], counts[field]);
    }
  }
  return { totals, groups: [...groups.keys()].sort().map((key) => groups.get(key)) };
}

function main(args) {
  if (args.length > 1) throw new Error('Usage: node usage-summary.mjs [FILE|-]');
  const input = readFileSync(!args.length || args[0] === '-' ? 0 : args[0], 'utf8');
  const records = [];
  for (const [index, line] of input.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    try {
      records.push(JSON.parse(line));
    } catch {
      throw new SyntaxError(`Invalid JSON on line ${index + 1}`);
    }
  }
  process.stdout.write(`${JSON.stringify(summarize(records))}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
