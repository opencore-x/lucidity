/** Production Tasks in Electron, with synthetic account responses through TaskService. */
import { app, BrowserWindow, ipcMain, Menu } from 'electron';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir, writeFile, access } from 'node:fs/promises';
import path from 'node:path';
import { uuidv7 } from 'uuidv7';
import { applicationMenu } from '../src/menu.ts';
import { TaskService } from '../src/taskService.ts';
import { chatFixture } from './chat-fixture.mjs';
const [root, directory, phase = 'after'] = process.argv.slice(2);
app.setPath('userData', path.join(directory, 'profile'));
app.setName('Lucidity Tasks review');
const owner = uuidv7(),
  projectId = uuidv7(),
  milestoneId = uuidv7();
const now = '2026-11-20T09:00:00.000Z';
const project = {
  id: projectId,
  userId: owner,
  name: 'Studio',
  organizationId: null,
  key: 'STUDIO',
  previousKeys: [],
  color: '#A78BFA',
  description: null,
  aiReviewDepth: 'light',
  isArchived: false,
  visibility: 'private',
  userAccess: 'owner',
  createdAt: now,
  updatedAt: now,
};
const milestone = {
  id: milestoneId,
  userId: owner,
  projectId,
  name: 'First release',
  description: null,
  dueDate: null,
  createdAt: now,
  updatedAt: now,
};
const makeTask = (value = {}) => ({
  id: uuidv7(),
  userId: owner,
  title: 'Sketch the landing page',
  projectId: null,
  milestoneId: null,
  parentTaskId: null,
  assigneeId: null,
  description: 'Keep the first version simple.',
  status: 'pending',
  priority: 500,
  position: null,
  taskNumber: 1,
  previousIdentifiers: [],
  completedAt: null,
  dueDate: null,
  reminderAt: null,
  recurringFrequency: null,
  reviewedAt: null,
  activeTimerStartedAt: null,
  totalElapsedSeconds: 0,
  createdAt: now,
  updatedAt: now,
  ...value,
});
const rows = [
  'Review the desktop task workflow',
  'Prepare release notes for the team',
  'Check keyboard navigation in narrow windows',
  'Collect feedback on the new composer',
  'Update onboarding copy',
  'Review accessibility labels',
  'Plan the next design review',
  'Write acceptance criteria',
  'Verify the offline recovery flow',
  'Review shared project permissions',
  'Clean up completed work',
  'Publish the weekly team update',
].map((title, index) =>
  makeTask({
    title,
    taskNumber: index + 1,
    projectId,
    milestoneId,
    status: index === 1 ? 'in_progress' : index === 4 ? 'blocked' : 'pending',
    dueDate: index < 3 ? '2026-11-23T12:00:00.000Z' : null,
  }),
);
rows[0].description =
  'Give the task list a clear rhythm and keep editing close to the work.\n\nReview the main area and details together, including short windows and keyboard navigation.';
rows[0].subtaskTotal = 2;
rows[0].subtaskCompleted = 1;
rows.push(
  makeTask({
    title: 'Check the compact layout',
    parentTaskId: rows[0].id,
    projectId,
    taskNumber: 13,
  }),
  makeTask({
    title: 'Review action placement',
    parentTaskId: rows[0].id,
    projectId,
    status: 'completed',
    taskNumber: 14,
  }),
);
const recurring = makeTask({
  title: 'Weekly release review',
  projectId,
  recurringFrequency: 'weekly',
  currentOccurrenceId: uuidv7(),
  taskNumber: 15,
});
rows.push(recurring);
const readonly = {
  ...project,
  id: uuidv7(),
  name: 'Reference library',
  userAccess: 'view',
};
const readonlyTask = makeTask({
  title: 'Shared research notes',
  projectId: readonly.id,
  taskNumber: 16,
});
rows.push(readonlyTask);
const projects = [project, readonly];

const comments = [
  {
    id: uuidv7(),
    taskId: rows[0].id,
    userId: owner,
    source: 'user',
    authorKind: 'human',
    authorName: 'Morgan',
    content:
      'Keep the navigation as it is. Focus the changes on the work area.',
    createdAt: now,
    updatedAt: now,
  },
];
let failCreate = false,
  failList = false,
  failGet = false;
const completions = [];
const taskService = new TaskService({
  apiUrl: 'https://fixture.invalid',
  session: () => ({ accountId: owner, credential: 'fixture-only' }),
  fetch: async (url, init) => {
    const u = new URL(url),
      body = init.body ? JSON.parse(init.body) : undefined,
      method = init.method;
    if (u.pathname === '/api/projects') {
      if (method === 'POST') {
        const created = { ...project, id: uuidv7(), name: body.name };
        projects.push(created);
        return Response.json(created);
      }
      return Response.json(projects);
    }
    if (u.pathname === '/api/milestones')
      return Response.json(
        method === 'POST'
          ? { ...milestone, id: uuidv7(), name: body.name }
          : [milestone],
      );
    if (u.pathname === '/api/search')
      return Response.json({
        tasks: rows.filter((t) =>
          t.title.toLowerCase().includes(u.searchParams.get('q').toLowerCase()),
        ),
      });
    const id = u.pathname.split('/')[3],
      row = rows.find((t) => t.id === id);
    if (u.pathname.endsWith('/comments')) {
      if (method === 'POST')
        comments.push({
          ...body,
          id: body.id,
          taskId: id,
          userId: owner,
          source: 'user',
          authorKind: 'human',
          authorName: 'You',
          createdAt: now,
          updatedAt: now,
        });
      return Response.json(
        method === 'POST'
          ? comments.at(-1)
          : comments.filter((c) => c.taskId === id),
      );
    }
    if (u.pathname.endsWith('/complete')) {
      completions.push(body);
      row.status = body.state;
      return Response.json(row);
    }
    if (id) {
      if (failGet && method === 'GET')
        return Response.json(
          { error: 'Could not load this task.' },
          { status: 503 },
        );
      if (method === 'PATCH') Object.assign(row, body);
      if (method === 'DELETE') {
        rows.splice(rows.indexOf(row), 1);
        return new Response(null, { status: 204 });
      }
      return Response.json(row);
    }
    if (method === 'POST') {
      if (failCreate)
        return Response.json(
          { error: 'Offline fixture. Your draft is kept.' },
          { status: 503 },
        );
      const existing = rows.find((t) => t.id === body.id);
      if (existing) return Response.json(existing);
      const task = makeTask(body);
      rows.push(task);
      return Response.json(task);
    }
    if (failList)
      return Response.json(
        { error: 'Offline fixture. Try again.' },
        { status: 503 },
      );
    let tasks = rows.filter((t) =>
      u.searchParams.has('parent_task_id')
        ? t.parentTaskId === u.searchParams.get('parent_task_id')
        : !t.parentTaskId,
    );
    if (u.searchParams.has('project_id'))
      tasks = tasks.filter(
        (t) =>
          t.projectId ===
          (u.searchParams.get('project_id') === 'none'
            ? null
            : u.searchParams.get('project_id')),
      );
    if (u.searchParams.has('milestone_id'))
      tasks = tasks.filter(
        (t) => t.milestoneId === u.searchParams.get('milestone_id'),
      );
    if (u.searchParams.has('open'))
      tasks = tasks.filter((t) => t.status !== 'completed');
    if (u.searchParams.has('due_before'))
      tasks = tasks.filter(
        (t) => t.dueDate && t.dueDate <= u.searchParams.get('due_before'),
      );
    const offset = Number(u.searchParams.get('offset') ?? 0);
    return Response.json({
      tasks: tasks.slice(offset, offset + 8),
      total: tasks.length,
      hasMore: offset + 8 < tasks.length,
    });
  },
});

let window, server;
const output = path.resolve(root, '../../.context/tasks-check');
const connection = {
  auth: 'signed-in',
  account: { id: owner, name: 'Alex' },
  connected: true,
  presence: {
    daemonConnected: true,
    readOnly: false,
    computer: { id: 'fixture' },
  },
};
const chat = chatFixture(owner, () => {});
const evaluate = (expression) =>
  window.webContents.executeJavaScript(expression, true);
const until = async (expression) => {
  for (let n = 0; n < 300; n++) {
    if (await evaluate(expression)) return;
    await new Promise((r) => setTimeout(r, 30));
  }
  throw Error('Timed out: ' + expression);
};
const click = (selector) =>
  evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
const button = (label) =>
  evaluate(
    `[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(label)} && b.getBoundingClientRect().width).click()`,
  );
const text = (selector, value) =>
  evaluate(
    `(()=>{const e=document.querySelector(${JSON.stringify(selector)}); Object.getOwnPropertyDescriptor(e.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}));})()`,
  );
const menu = (id) => {
  const item = Menu.getApplicationMenu().getMenuItemById(id);
  item.click(item, window);
};
const mode = (name) =>
  evaluate(
    `[...document.querySelectorAll('.mode-switcher button')].find(b=>b.textContent===${JSON.stringify(name)}).click()`,
  );
const screenshot = async (name) => {
  await new Promise((r) => setTimeout(r, 400));
  await writeFile(
    path.join(output, `${phase}-${name}.png`),
    (await window.webContents.capturePage()).toPNG(),
  );
};
const resize = async (width, height, zoom) => {
  window.setContentSize(width, height);
  window.webContents.setZoomFactor(zoom);
  await until(`Math.abs(innerWidth-${width / zoom})<2`);
  await new Promise((r) => setTimeout(r, 400));
};
async function run() {
  try {
    await app.whenReady();
    await mkdir(output, { recursive: true });
    ipcMain.handle('code:request', async (_event, method, input) => {
      if (method.startsWith('task')) return taskService.call(method, input);
      if (method.startsWith('chat')) return chat.service.call(method, input);
      if (method === 'connection') return connection;
      if (method === 'snapshot')
        return { version: 1, revision: 1, workspaces: [], approvals: [] };
      if (method === 'repositoryPendingCount') return { pending: 0 };
      if (method === 'conversationOverview') return { status: 'empty' };
      if (method === 'windowState') return { fullscreen: false };
      if (method === 'deviceActivity') return;
      throw Error('Unexpected request: ' + method);
    });
    server = createServer(async (request, response) => {
      try {
        const dist = path.join(root, 'dist'),
          file = path.resolve(
            dist,
            `.${request.url === '/' ? '/index.html' : request.url}`,
          );
        if (!file.startsWith(dist + path.sep)) throw Error('Invalid path');
        response.setHeader(
          'Content-Type',
          {
            '.html': 'text/html',
            '.js': 'text/javascript',
            '.css': 'text/css',
            '.svg': 'image/svg+xml',
          }[path.extname(file)] ?? 'application/octet-stream',
        );
        response.end(await readFile(file));
      } catch {
        response.writeHead(404);
        response.end();
      }
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    window = new BrowserWindow({
      width: 1480,
      height: 960,
      show: false,
      webPreferences: {
        preload: path.join(root, 'dist-main/preload.cjs'),
        sandbox: true,
        contextIsolation: true,
        backgroundThrottling: false,
      },
    });
    Menu.setApplicationMenu(
      Menu.buildFromTemplate(
        applicationMenu(process.platform, (command) =>
          window.webContents.send('code:event', { type: 'command', command }),
        ),
      ),
    );
    await window.loadURL(`http://127.0.0.1:${server.address().port}`);
    await until(`!!document.querySelector('.mode-switcher')`);
    await mode('Tasks');
    await until(
      `document.querySelector('.personal-sidebar')?.textContent.includes('Studio')`,
    );
    await button('Studio');
    await until(`document.querySelectorAll('.task-row').length===8`);
    await click('.task-row-body');
    await until(`!!document.querySelector('[aria-label="Task title"]')`);
    for (const [width, height, zoom] of [
      [1480, 960, 1],
      [1480, 960, 1.3],
      [1000, 650, 1],
      [1000, 650, 1.3],
      [1280, 560, 1],
      [1280, 560, 1.3],
    ]) {
      await resize(width, height, zoom);
      await screenshot(`${width}-${height}-${zoom}`);
      const sidebar = await evaluate(
        `(()=>{const e=document.querySelector('.personal-sidebar'),r=e.getBoundingClientRect();return {html:e.innerHTML,rect:{x:r.x,y:r.y,width:r.width,height:r.height},styles:[e,...e.querySelectorAll('*')].map(e=>{const s=getComputedStyle(e);return [s.font,s.color,s.backgroundColor,s.padding,s.margin,s.border,s.width,s.height]})};})()`,
      );
      const name = `sidebar-${width}-${height}-${zoom}.json`;
      if (phase === 'before')
        await writeFile(path.join(output, name), JSON.stringify(sidebar));
      else {
        try {
          await access(path.join(output, name));
        } catch {
          continue;
        }
        assert.deepEqual(
          sidebar,
          JSON.parse(await readFile(path.join(output, name), 'utf8')),
          'left sidebar unchanged',
        );
      }
    }
    if (phase === 'before') {
      console.log('Captured baseline Tasks matrix.');
      return;
    }
    await resize(1480, 960, 1);
    await click('[aria-label="Close task"]');
    await button('Load more');
    await until(`document.querySelectorAll('.task-row').length===13`);
    assert.equal(
      await evaluate(`document.querySelectorAll('.tasks-row-status').length`),
      13,
    );
    await text('[aria-label="Search all tasks"]', 'keyboard');
    await until(`document.querySelectorAll('.task-row').length===1`);
    await click('[aria-label="Clear search"]');
    await until(`document.querySelectorAll('.task-row').length===8`);
    assert.equal(
      await evaluate(`document.activeElement?.getAttribute('aria-label')`),
      'Search all tasks',
    );
    await button('Reference library');
    await until(
      `document.querySelector('.task-row')?.textContent.includes('Shared research')`,
    );
    assert.equal(
      await evaluate(`!!document.querySelector('[aria-label="New task"]')`),
      false,
    );
    assert.equal(
      await evaluate(`document.querySelector('.task-check').disabled`),
      true,
    );
    await button('Inbox');
    await until(`document.querySelectorAll('.task-row').length===0`);
    await until(
      `document.querySelector('.personal-empty')?.textContent.includes('No open tasks')`,
    );
    failList = true;
    await click('[aria-label="Refresh tasks"]');
    await until(
      `document.querySelector('.personal-error')?.textContent.includes('Offline fixture')`,
    );
    failList = false;
    await click('[aria-label="Refresh tasks"]');
    await until(
      `!document.querySelector('.personal-error') && !document.querySelector('[aria-busy=true]')`,
    );
    failCreate = true;
    await text(
      '[aria-label="New task"]',
      'Draft retained after failed creation',
    );
    await button('Add');
    await until(
      `document.querySelector('.personal-error')?.textContent.includes('Offline fixture')`,
    );
    assert.equal(
      await evaluate(`document.querySelector('[aria-label="New task"]').value`),
      'Draft retained after failed creation',
    );
    failCreate = false;
    await button('Add');
    await until(
      `document.querySelector('[aria-label="Task title"]')?.value==='Draft retained after failed creation'`,
    );
    assert.equal(
      rows.filter((t) => t.title === 'Draft retained after failed creation')
        .length,
      1,
    );
    await click('[aria-label="Close task"]');
    await button('Studio');
    await until(`document.querySelectorAll('.task-row').length===8`);
    await screenshot('list');
    console.log(
      'PASS: Tasks native layout matrix, available baseline sidebar comparisons, list scanning, search, pagination, read-only access, empty/error recovery and retained creation drafts.',
    );
  } catch (error) {
    console.error(error);
    if (window && !window.isDestroyed())
      console.error(await evaluate(`document.body.innerText.slice(-1800)`));
    process.exitCode = 1;
  } finally {
    window?.destroy();
    server?.close();
    app.exit(process.exitCode || 0);
  }
}
void run();
