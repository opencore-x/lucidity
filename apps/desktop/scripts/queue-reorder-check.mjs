// Run with node scripts/queue-reorder-check.mjs. No app profile, room or daemon.
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const output = join(root, '../../.context/queue-reorder');
const fixture = `
import { createRoot } from 'react-dom/client';
import './renderer/styles.css';
import './renderer/agentHandoff.css';
window.lucidityCode = { platform: 'darwin', subscribe: () => () => {}, request: async () => { throw Error('Unexpected IPC'); } };
import('./renderer/QueuedMessages').then(({ QueuedMessages }) => {
  const root = createRoot(document.getElementById('root'));
  const items = ['Check the release notes against the latest changes and flag anything missing.',
    'Review the updated onboarding flow at narrow widths.', 'Run the desktop queue tests.'];
  window.moves = [];
  window.queueActions = [];
  window.renderQueue = (order = [1, 2, 3], mixed = false, linkedReply = false, notice = false, scheduled = false) => {
    const queue = order.map((n, queuePosition) => ({ id: '01900000-0000-7000-8000-' + String(n).padStart(12, '0'),
      text: items[n-1] ?? 'Follow-up ' + n, queuePosition, imageCount: n === 2 ? 2 : undefined }));
    if (scheduled) {
      queue[0].text = 'Review the overnight dependency updates.';
      queue[0].separateTurn = 'scheduled-task';
      queue[1].imageCount = 0;
    }
    if (mixed) {
      const continuationOf = '01900000-0000-7000-8000-000000000099';
      queue[0].text = notice ? 'Another agent replied: "Review", request ' + continuationOf + '.' : 'Merge the review once it passes.';
      queue[0].agentHandoff = { sender: 'Lucidity', message: queue[0].text, continuationOf };
      queue[1].text = 'Check the release notes first.';
      queue[1].imageCount = 0;
    }
    const workspace = { id: 'fixture', writable: true, hasActiveTurn: true, queue, canPauseQueue: true,
      canReorderQueue: true, canBatch: true, canSteerQueued: !linkedReply, canEditQueued: true,
      queueSteeringBlocked: linkedReply ? 'linked-reply' : undefined };
    root.render(<QueuedMessages workspace={workspace} batchMode onBatchMode={async () => {}} onQueuePaused={async () => {}}
      onAction={async (action, id) => { window.queueActions.push([action, id]); }} onReorder={async move => { window.moves.push(move); }} />);
  };
  window.renderQueue();
});
`;
const { outputFiles } = await build({
  stdin: { contents: fixture, resolveDir: root, loader: 'tsx' }, platform: 'browser', bundle: true,
  write: false, outfile: 'queue.js', jsx: 'automatic', loader: { '.woff2': 'dataurl', '.ttf': 'dataurl' },
});
await mkdir(output, { recursive: true });
const profile = await mkdtemp(join(tmpdir(), 'lucidity-queue-'));
const chrome = spawn(process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ['--headless=new', '--disable-background-networking', '--disable-gpu', '--use-mock-keychain', '--no-first-run',
    '--no-default-browser-check', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], { stdio: 'ignore' });
const until = async check => {
  for (let i = 0; i < 100; i++) { const value = await check(); if (value) return value; await delay(40); }
  throw Error('Timed out waiting for ' + check);
};
let socket;
try {
  const port = await until(() => readFile(join(profile, 'DevToolsActivePort'), 'utf8').then(s => s.split('\n')[0], () => null));
  const pages = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
  socket = new WebSocket(pages.find(p => p.type === 'page').webSocketDebuggerUrl);
  await once(socket, 'open');
  let id = 0;
  const call = (method, params = {}) => new Promise((resolve, reject) => {
    const serial = ++id;
    const receive = ({ data }) => {
      const message = JSON.parse(data);
      if (message.id !== serial) return;
      socket.removeEventListener('message', receive);
      if (message.error) reject(message.error); else resolve(message.result);
    };
    socket.addEventListener('message', receive);
    socket.send(JSON.stringify({ id: serial, method, params }));
  });
  const evaluate = async expression => {
    const r = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  const key = async key => {
    for (const type of ['keyDown', 'keyUp']) await call('Input.dispatchKeyEvent', { type, key });
  };
  const mouse = (type, x, y, buttons = 0) => call('Input.dispatchMouseEvent', { type, x, y, buttons, button: 'left', clickCount: 1 });
  const checkGripPosition = async () => {
    assert.ok(await evaluate(`rows().every(row => {
      const grip = row.querySelector('.queue-grip').getBoundingClientRect();
      return [...row.querySelectorAll('.queue-actions button:not(.queue-grip)')]
        .every(button => button.getBoundingClientRect().right <= grip.left);
    })`), 'the grip sits to the right of all other row actions');
  };
  const shot = async name => {
    await delay(165);
    const clip = await evaluate('({x: 0, y: 0, width: innerWidth, height: Math.ceil(document.querySelector(".queue").getBoundingClientRect().bottom) + 16, scale: 1})');
    const { data } = await call('Page.captureScreenshot', { format: 'png', clip });
    await writeFile(join(output, name + '.png'), Buffer.from(data, 'base64'));
  };
  await evaluate(`document.body.innerHTML='<div id="root" style="padding:16px;background:#202020;min-height:100vh"></div>';
    document.head.appendChild(document.createElement('style')).textContent=${JSON.stringify(outputFiles.find(f => f.path.endsWith('.css')).text)};
    window.rows = () => [...document.querySelectorAll('.queue-message')];
    window.grip = () => document.querySelector('.queue-grip');
    void 0`);
  await evaluate(outputFiles.find(f => f.path.endsWith('.js')).text);
  await until(() => evaluate('rows().length === 3'));
  for (const width of [760, 360]) {
    await call('Emulation.setDeviceMetricsOverride', { width, height: 272, deviceScaleFactor: 1, mobile: false });
    await evaluate('renderQueue(); moves.length = 0; document.activeElement.blur(); void 0');
    await mouse('mouseMoved', 5, 5);
    await evaluate('document.fonts.ready.then(() => true)');
    await shot(width + '-normal');
    const [x, y, bottom] = await evaluate(`(() => {
      const g = grip().getBoundingClientRect(), last = rows().at(-1).getBoundingClientRect();
      return [g.left + g.width/2, g.top + g.height/2, last.bottom - 4];
    })()`);
    await mouse('mouseMoved', 60, y);
    await shot(width + '-hover');
    await checkGripPosition();
    const hits = await evaluate(`[...rows()[0].querySelectorAll('button')].map(button => {
      const r = button.getBoundingClientRect();
      return [button.ariaLabel, r.width, r.height, [2, 13, 24].every(dx => [2, 13, 24].every(dy =>
        button.contains(document.elementFromPoint(r.left + dx, r.top + dy))))];
    })`);
    assert.deepEqual(hits, ['Edit queued message', 'Remove queued message',
      'Send to current turn', 'Reorder queued message'].map(label => [label, 26, 26, true]));
    await mouse('mouseMoved', x, y);
    await mouse('mousePressed', x, y, 1);
    await mouse('mouseMoved', x - 80, bottom, 1);
    await shot(width + '-drag');
    assert.equal(await evaluate('rows()[2].dataset.drop'), 'after');
    await mouse('mouseReleased', x - 80, bottom);
    await until(() => evaluate('moves.length === 1'));
    assert.deepEqual(await evaluate('moves[0]'), { targetId: '01900000-0000-7000-8000-000000000001',
      expectedOrder: [1, 2, 3].map(n => '01900000-0000-7000-8000-00000000000' + n) });
    assert.ok(await evaluate('rows()[0].textContent.startsWith("Check")'), 'wait for the daemon');
    await evaluate('grip().focus()');
    await key(' '); await key('ArrowDown'); await key('Escape');
    assert.equal(await evaluate('moves.length'), 1);
    await key('Enter'); await key('ArrowDown'); await key('Enter');
    await until(() => evaluate('moves.length === 2'));
    assert.equal(await evaluate('moves[1].beforeId'), '01900000-0000-7000-8000-000000000003');
    await mouse('mouseMoved', x, y);
    await mouse('mousePressed', x, y, 1);
    await mouse('mouseMoved', x, bottom, 1);
    await evaluate('renderQueue([2, 1, 3])');
    await until(() => evaluate('!document.querySelector("[data-moving]") && rows()[0].innerText.includes("Review")'));
    await mouse('mouseReleased', x, bottom);
    assert.equal(await evaluate('moves.length'), 2, 'stale drag cancelled');
    await evaluate('renderQueue([1,2,3,4,5,6,7,8,9])');
    await until(() => evaluate('rows().length === 9'));
    await mouse('mouseMoved', x, y);
    await mouse('mousePressed', x, y, 1);
    const edge = await evaluate('document.querySelector(".queue").getBoundingClientRect().bottom - 8');
    await mouse('mouseMoved', x, edge, 1);
    await until(() => evaluate('rows().at(-1).dataset.drop === "after"'));
    await key('Escape');
    await mouse('mouseReleased', x, edge);
    assert.equal(await evaluate('moves.length'), 2, 'Escape cancels a captured drag after scrolling');
    await evaluate('document.querySelector(".queue").scrollTop = 0');
    await evaluate('renderQueue([1,2], true); document.activeElement.blur(); moves.length = 0');
    await until(() => evaluate('rows().length === 2 && rows()[0].hasAttribute("data-linked")'));
    const [left, start, end] = await evaluate(`(() => {
      const rect = grip().getBoundingClientRect();
      return [rect.left + 13, rect.top + 13, rows()[1].getBoundingClientRect().bottom - 4];
    })()`);
    await mouse('mouseMoved', 60, start);
    await shot(width + '-linked-hover');
    await checkGripPosition();
    assert.deepEqual(await evaluate('[...rows()[0].querySelectorAll("button")].map(b => [b.ariaLabel, b.disabled])'),
      [['View full agent message', false], ['Remove queued message', false], ['Send to current turn', true], ['Reorder queued message', false]]);
    await mouse('mouseMoved', left, start);
    await mouse('mousePressed', left, start, 1);
    await mouse('mouseMoved', left, end, 1);
    await shot(width + '-linked-drag');
    assert.equal(await evaluate('rows()[1].dataset.drop'), 'after');
    await mouse('mouseReleased', left, end);
    await until(() => evaluate('moves.length === 1'));
    assert.deepEqual(await evaluate('moves[0]'), { targetId: '01900000-0000-7000-8000-000000000001',
      expectedOrder: [1, 2].map(n => '01900000-0000-7000-8000-00000000000' + n) });
    await mouse('mouseMoved', 5, 5);
    // A notice that only delivers a reply is hidden, but the computer still gets the whole order.
    await evaluate('renderQueue([1,2,3], true, false, true); moves.length = 0; document.activeElement.blur()');
    await until(() => evaluate('rows().length === 2 && !document.querySelector(".queue [data-linked]")'));
    assert.match(await evaluate('document.querySelector(".queue-heading-status").textContent'), / · 2$/);
    await shot(width + '-notice-hidden');
    await evaluate('rows()[1].querySelector(".queue-grip").focus(); void 0');
    for (const pressed of [' ', 'ArrowUp', ' ']) await key(pressed);
    await until(() => evaluate('moves.length === 1'));
    assert.deepEqual(await evaluate('moves[0]'), { targetId: '01900000-0000-7000-8000-000000000003', beforeId: '01900000-0000-7000-8000-000000000002',
      expectedOrder: [1, 2, 3].map(n => '01900000-0000-7000-8000-00000000000' + n) });
    await evaluate('renderQueue([1,2], true, false, true); void 0');
    await until(() => evaluate('rows().length === 1 && rows()[0].querySelector(".queue-grip").disabled'));
    await evaluate('renderQueue([1], false, false); void 0');
    await evaluate('renderQueue([1,2], false, true); queueActions.length = 0; void 0');
    await until(() => evaluate('document.querySelector(".queue-steering-notice")?.textContent.includes("runs after it")'));
    assert.ok(await evaluate(`rows().every(row => row.querySelector('[aria-label="Send to current turn"]').disabled &&
      !row.querySelector('[aria-label="Remove queued message"]').disabled)`));
    await shot(width + '-linked-reply');
    await evaluate(`rows()[0].querySelector('[aria-label="Send to current turn"]').click(); void 0`);
    assert.equal(await evaluate('queueActions.length'), 0);
    await evaluate(`rows()[0].querySelector('[aria-label="Remove queued message"]').click(); void 0`);
    assert.deepEqual(await evaluate('queueActions'), [['dropQueued', '01900000-0000-7000-8000-000000000001']]);
    await evaluate('renderQueue([1,2]); queueActions.length = 0; void 0');
    await until(() => evaluate('!document.querySelector(".queue-steering-notice") && !rows()[0].querySelector(\'[aria-label="Send to current turn"]\').disabled'));
    await shot(width + '-ordinary-turn');
    await evaluate(`rows()[0].querySelector('[aria-label="Send to current turn"]').click(); void 0`);
    assert.deepEqual(await evaluate('queueActions'), [['steerQueued', '01900000-0000-7000-8000-000000000001']]);
    await evaluate('renderQueue([1,2], false, false, false, true); document.activeElement.blur(); void 0');
    await until(() => evaluate('rows()[0].textContent.includes("overnight dependency")'));
    await mouse('mouseMoved', 5, 5);
    const scheduledBounds = await evaluate('rows().map(row => { const { top, height } = row.getBoundingClientRect(); return { top, height }; })');
    await mouse('mouseMoved', 60, scheduledBounds[0].top + 10);
    await shot(width + '-scheduled');
    assert.equal(await evaluate('rows()[0].querySelector(".queue-message-note").textContent'), 'Scheduled task · runs on its own');
    assert.deepEqual(await evaluate('[...rows()[0].querySelectorAll("button")].map(b => [b.ariaLabel, b.disabled])'),
      [['Remove queued message', false], ['Reorder queued message', false]]);
    assert.deepEqual(await evaluate('rows().map(row => { const { top, height } = row.getBoundingClientRect(); return { top, height }; })'),
      scheduledBounds, 'revealing the remaining controls keeps both rows in place');
    assert.ok(await evaluate(`rows()[0].querySelector('.queue-message-content').getBoundingClientRect().right
      <= rows()[0].querySelector('.queue-actions').getBoundingClientRect().left`),
    'the status and prompt stay clear of the remaining controls');
    await checkGripPosition();
    console.log(width, 'passed', hits);
  }
} finally {
  socket?.close();
  chrome.kill();
  if (chrome.exitCode === null && !chrome.signalCode) await once(chrome, 'exit');
  await rm(profile, { recursive: true, force: true, maxRetries: 3 });
}
