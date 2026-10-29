// Opt-in live requests over the real mobile client + daemon. Only the relay/auth API
// and evidence corpus are synthetic; this does not verify hosted Clerk or release routing.
// Build shared/runtime/daemon, then:
// node --import ./apps/daemon/node_modules/tsx/dist/loader.mjs apps/daemon/scripts/recall-client-smoke.mjs OUTPUT.json --live
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket, { WebSocketServer } from 'ws';
import { ClaudeAgentExecutor, CodexExecutor, ProviderRouter, createLucidHarness, decodeSession } from '../../../packages/runtime/dist/index.js';
import mobileClient from '../../mobile/lib/roomClient.ts';
import mobileSources from '../../mobile/lib/recallSources.ts';
import { startRoomClient } from '../dist/room/client.js';
import { TurnLogStore } from '../dist/turnLog.js';
import { ConversationRecall } from '../dist/recall/conversations.js';
import { ProjectRecall } from '../dist/recall/projects.js';
import { RecallService } from '../dist/recall/service.js';
import { recallContext } from '../dist/recall/context.js';

const { LucidRoomClient } = mobileClient;
const { parseRecallLink, readRecallSource } = mobileSources;

const output = process.argv[2];
if (!output || !process.argv.includes('--live')) throw Error('Provide OUTPUT.json and --live. This makes billable provider requests with synthetic evidence.');
const root = mkdtempSync(join(tmpdir(), 'lucidity-recall-client-'));
const turns = new TurnLogStore({ dir: join(root, 'turns') });
const computerId = randomUUID(), daemonToken = 'luc_synthetic_recall', phoneToken = 'synthetic-phone';
const receipt = { scope: 'local relay with fixture authentication; real mobile client, daemon, SQLite and providers',
  exclusions: 'Hosted auth, native navigation and provider health probes are not exercised. Fixture health permits live requests; their success verifies usable provider credentials.',
  startedAt: new Date().toISOString(), checks: [], answers: [], providerInputs: [], sessionEvents: { claude: [], codex: [] } };
const save = () => writeFileSync(output, JSON.stringify(receipt, null, 2) + '\n');
const passed = name => { receipt.checks.push(name); save(); console.log(`PASS ${name}`); };
const limit = (promise, ms = 150000) => {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(Error('Smoke check timed out')), ms); })])
    .finally(() => clearTimeout(timer));
};
let generation = 1;
const document = text => ({ id: 'weekly', revision: createHash('sha256').update(text).digest('hex'),
  title: 'Reporting cadence / user', kind: 'message', authority: 'original', text,
  conversationId: 'synthetic-reporting', repoId: 'fixture/reports', location: {}, recordedAt: new Date().toISOString() });
let documents = [document('Use weekly reports because the pilot team requested that cadence.')];
let daemonSocket, phoneSocket, presence, phone, daemon;
const server = createServer((req, res) => {
  res.setHeader('Content-Type', 'application/json');
  if (req.headers.authorization !== `Bearer ${daemonToken}`) { res.writeHead(401).end('{}'); return; }
  if (req.url === '/api/tasks/today') res.end('[]');
  else if (req.url === '/api/users/me') res.end(JSON.stringify({ name: 'Synthetic Tester' }));
  else res.writeHead(404).end('{}');
});
const wss = new WebSocketServer({ noServer: true });
server.on('upgrade', (req, socket, head) => {
  const role = new URL(req.url, 'http://localhost').searchParams.get('role');
  const token = role === 'daemon' ? daemonToken : role === 'phone' ? phoneToken : undefined;
  if (!token || req.headers.authorization !== `Bearer ${token}`) {
    socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n'); return;
  }
  wss.handleUpgrade(req, socket, head, ws => {
    if (role === 'daemon') daemonSocket = ws;
    else { phoneSocket = ws; if (presence) ws.send(JSON.stringify(presence)); }
    ws.on('message', raw => {
      const frame = JSON.parse(raw.toString());
      if (frame.t === 'ka') { ws.send(JSON.stringify({ t: 'kb' })); return; }
      if (role === 'daemon' && frame.type === 'computer_hello') {
        const now = new Date().toISOString();
        presence = { type: 'presence', daemonConnected: true, machine: frame.name,
          computer: { id: frame.id, name: frame.name, pairedAt: now, lastSeenAt: now }, runtime: frame.runtime };
        if (phoneSocket?.readyState === WebSocket.OPEN) phoneSocket.send(JSON.stringify(presence));
        return;
      }
      const peer = role === 'daemon' ? phoneSocket : daemonSocket;
      if (peer?.readyState === WebSocket.OPEN) peer.send(raw.toString());
    });
  });
});
const executors = {
  claude: new ClaudeAgentExecutor({ onSessionEvent: e => receipt.sessionEvents.claude.push(e) }),
  codex: new CodexExecutor({ onSessionEvent: e => receipt.sessionEvents.codex.push(e) }),
};
const providers = Object.fromEntries(Object.entries(executors).map(([provider, executor]) => [provider, {
  name: executor.name, strictResume: executor.strictResume,
  async *runStream(input) {
    receipt.providerInputs.push({ provider, resumed: !!input.resume, prompt: input.userPrompt });
    yield* executor.runStream({ ...input, cwd: root, noTools: true, timeoutMs: 120000 });
  },
}]));
const harness = createLucidHarness({ executor: new ProviderRouter(providers, () => ({ provider: 'claude', model: 'haiku' })),
  persona: 'This is a synthetic acceptance check. Answer only from supplied evidence in at most 100 words. Cite the supplied source.' });

try {
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const apiUrl = `http://127.0.0.1:${server.address().port}`;
  const config = { apiUrl, apiKey: daemonToken, machineName: 'Recall fixture', briefingTime: '08:00',
    chatProvider: 'claude', chatModel: 'haiku', chatEffort: 'low', codeModel: 'default', codeEffort: 'auto',
    delivery: 'stdout', vaultPath: root, reflect: false, chatPort: 4849, weeklyReview: false,
    weeklyReviewDay: 0, weeklyReviewTime: '18:00', repos: [], repoRoots: [], allowInPlace: true,
    capabilities: { tasks: false, memory: true, connected: false }, agentMode: 'off', shellCwd: root };
  const recall = new RecallService(new ConversationRecall(turns.runtime,
    { recallDocuments: () => documents, recallScope: () => `fixture-${generation}` }, () => ({ apiUrl, apiKey: daemonToken })),
  new ProjectRecall(async () => { throw Error('No projects in this synthetic corpus'); }), undefined, computerId);
  recall.enableMemory(turns.runtime, root);
  daemon = startRoomClient({ config, computerId, harness, turnLogs: turns, logger: () => {},
    providerHealth: () => ({ claude: { auth: 'authenticated', allowance: 'available' }, codex: { auth: 'authenticated', allowance: 'available' } }),
    vault: { path: root, readMemoryFacts: () => [], writeSessionLog: () => {} }, recallService: recall,
    recall: query => recallContext(recall, query, undefined, () => {}), memoryContext: () => recall.memoryContext() });
  const wsUrl = apiUrl.replace('http:', 'ws:') + '/api/room?role=phone';
  const unauthorized = new WebSocket(wsUrl, { headers: { Authorization: 'Bearer wrong-fixture-token' } });
  unauthorized.on('error', () => {});
  await limit(new Promise(resolve => unauthorized.once('unexpected-response', (_, response) => {
    assert.equal(response.statusCode, 401); response.resume(); unauthorized.terminate(); resolve();
  })), 10000);
  passed('fixture relay rejects wrong token');
  let ready;
  const connected = new Promise(resolve => { ready = resolve; });
  phone = new LucidRoomClient({ url: wsUrl, getToken: async () => phoneToken, autoIncident: false, firstTokenTimeoutMs: 120000,
    socketFactory: (url, options) => new WebSocket(url, { headers: options?.headers }),
    onComputer: value => { if (value.runtime?.features.includes('recall')) ready(); } });
  await phone.connect(); await limit(connected, 10000);
  passed('real client negotiates daemon recall capability');
  const search = () => phone.recall({ action: 'search', query: { query: 'reports' } });
  const firstHit = (await search()).hits[0];
  const source = parseRecallLink(Object.fromEntries(new URL(firstHit.href).searchParams));
  assert.ok(source); assert.equal(source.computer, computerId);
  const read = () => readRecallSource(source, 0, () => source.computer === computerId, command => phone.recall(command));
  assert.equal((await read()).document.text, documents[0].text);
  assert.equal((await phone.recall({ action: 'read', ...source, owner: '0'.repeat(64) })).status, 'unavailable');
  passed('mobile source reader resolves evidence and rejects another pairing');
  async function ask(id, resume, switchTo) {
    const answer = await limit(new Promise((resolve, reject) => phone.ask('What reporting cadence did we choose and why?', {
      onDelta: () => {}, onDone: (text, meta) => resolve({ id, text, ...meta }), onError: message => reject(Error(message)),
      onInterrupted: message => reject(Error(message)),
    }, resume, undefined, undefined, switchTo)));
    assert.ok(answer.sessionId);
    const citations = [...answer.text.matchAll(/\[[^\]]+\]\((lucidity:\/\/recall\/source\?[^\s)]+)\)/g)].map(match => match[1]);
    assert.ok(citations.length, 'answer has a source link the app can open');
    for (const href of citations) {
      const link = parseRecallLink(Object.fromEntries(new URL(href).searchParams));
      assert.ok(link); assert.equal(link.computer, computerId);
      const result = await readRecallSource(link, 0, () => true, command => phone.recall(command));
      assert.equal(result.status, 'available', 'answer cites current, readable evidence');
    }
    receipt.answers.push(answer); passed(id); return answer;
  }
  const claude = await ask('claude fresh');
  assert.equal(decodeSession(claude.sessionId).provider, 'claude');
  documents = [document('Correction: use monthly reports because the pilot team now requested monthly delivery. The weekly cadence is superseded.')]; generation++;
  assert.equal((await read()).status, 'changed');
  const resumedClaude = await ask('claude resumed with changed evidence', claude.sessionId);
  assert.equal(resumedClaude.sessionId, claude.sessionId);
  const codex = await ask('codex provider handoff', undefined, { provider: 'codex',
    handoff: { from: 'claude', transcript: `Claude: ${resumedClaude.text}` } });
  assert.equal(decodeSession(codex.sessionId).provider, 'codex');
  const resumedCodex = await ask('codex resumed', codex.sessionId);
  assert.equal(resumedCodex.sessionId, codex.sessionId);
  for (const provider of ['claude', 'codex']) {
    assert.deepEqual(receipt.sessionEvents[provider].filter(e => e.durationMs !== undefined).map(e => e.action),
      ['started', 'reused'], `${provider} must reuse its process, not only its conversation ID`);
  }
  passed('both providers reuse retained processes');
  const hit = (await search()).hits[0];
  const memory = async command => phone.recall({ action: 'memory', command });
  const saved = (await memory({ action: 'remember', operationId: randomUUID(), key: 'Reporting cadence', text: 'Monthly reports.',
    certainty: 'explicit', sources: [{ id: hit.id, revision: hit.revision }] })).memories[0];
  const corrected = (await memory({ action: 'correct', operationId: randomUUID(), id: saved.id, expectedVersion: saved.version,
    text: 'Monthly reports requested by the pilot team.', certainty: 'explicit', sources: saved.sources })).memories[0];
  assert.equal(corrected.history[0].text, saved.text);
  await memory({ action: 'forget', operationId: randomUUID(), id: corrected.id, expectedVersion: corrected.version });
  assert.equal((await search()).hits.length, 0);
  assert.equal(documents.length, 1, 'forgetting keeps the original');
  assert.equal((await read()).status, 'unavailable');
  passed('memory correction history and forgetting cross the real room transport');
  receipt.completedAt = new Date().toISOString();
} catch (error) {
  receipt.error = String(error); throw error;
} finally {
  phone?.close(); daemon?.stop(); await daemon?.drain();
  await Promise.all(Object.values(executors).map(executor => executor.dispose()));
  for (const socket of wss.clients) socket.terminate();
  await new Promise(resolve => wss.close(resolve));
  await new Promise(resolve => server.close(resolve));
  turns.close(); save(); rmSync(root, { recursive: true, force: true });
}
