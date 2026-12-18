/** Production Tasks in Electron, with synthetic account responses through TaskService. */
import { app, BrowserWindow, ipcMain, Menu } from 'electron';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir, writeFile, access } from 'node:fs/promises';
import path from 'node:path';
import { uuidv7 } from 'uuidv7';
import { applicationMenu } from '../src/menu.ts';
import { TaskService } from '../src/taskService.ts';
import { checkProfileContext } from './profile-context-check.mjs';
import { chatFixture } from './chat-fixture.mjs';
const [root, directory, phase = 'after'] = process.argv.slice(2);
app.setPath('userData', path.join(directory, 'profile'));
app.setName('Lucidity Tasks review');
const owner = uuidv7(),
  projectId = uuidv7(),
  milestoneId = uuidv7();
let projectsAvailable = true;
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
rows[0].description = [
  'Run the Tasks workspace on a large monitor and a laptop. Start in **All tasks**, open this item, and check that the list stays useful alongside the task.',
  'Resize both dividers with the mouse and arrow keys. Enter focus mode, make a draft edit, then return to the split view and confirm the draft is still there.',
  'At 130% zoom, close the task from the keyboard and check where focus returns.',
].join('\n\n');
rows[0].assigneeId = owner;
rows[0].assignee = { id: owner, name: 'Alex Rivera', handle: 'alex', avatarUrl: null };
rows[0].reminderAt = '2026-11-23T10:00:00.000Z';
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
  {
    id: uuidv7(),
    taskId: rows[0].id,
    userId: owner,
    source: 'claude',
    authorKind: 'agent',
    authorName: 'Alex Rivera',
    authorHandle: 'alex',
    agentProvider: 'codex',
    agentClient: 'Desktop',
    content: 'Reproduced the split at 130% zoom. The list and editor still fit when both are visible.',
    createdAt: '2026-11-20T09:30:00.000Z',
    updatedAt: '2026-11-20T09:30:00.000Z',
  },
];
const activityEvent = {
  id: uuidv7(),
  taskId: rows[0].id,
  actorId: owner,
  actorKind: 'agent',
  actorName: 'Alex Rivera',
  actorHandle: 'alex',
  agentProvider: 'codex',
  agentModel: null,
  agentClient: 'Desktop',
  type: 'updated',
  changes: [{ field: 'description', from: 'Check the layout.', to: rows[0].description }],
  createdAt: '2026-11-20T09:15:00.000Z',
};
const createdEvent = {
  ...activityEvent,
  id: uuidv7(),
  actorKind: 'human',
  agentProvider: null,
  agentClient: null,
  type: 'created',
  changes: [],
  createdAt: '2026-11-20T08:45:00.000Z',
};
let failActivity = false,
  failComments = false,
  failCreate = false,
  failList = false,
  failGet = false;
let beforeCreate;
const completions = [];
const taskService = new TaskService({
  apiUrl: 'https://fixture.invalid',
  session: () =>
    connection.auth === 'signed-in'
      ? { accountId: connection.account.id, credential: 'fixture-only' }
      : undefined,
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
      return Response.json(projectsAvailable ? projects : []);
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
    if (u.pathname.endsWith('/activity')) {
      if (failActivity) return Response.json({ error: 'Activity is offline.' }, { status: 503 });
      const cursor = u.searchParams.get('cursor');
      return Response.json(id !== rows[0].id ? { events: [], nextCursor: null }
        : cursor ? { events: [activityEvent, createdEvent], nextCursor: null }
          : { events: [activityEvent], nextCursor: 'earlier' });
    }
    if (u.pathname.endsWith('/comments')) {
      if (failComments && method === 'GET') return Response.json({ error: 'Comments are offline.' }, { status: 503 });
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
      await beforeCreate?.();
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
let sidebarComparisons = 0;
const output = path.resolve(root, '../../.context/tasks-check');
const connection = {
  auth: 'signed-in',
  account: { id: owner, name: 'Alex' },
  connected: true,
  presence: {
    daemonConnected: true,
    readOnly: false,
    computer: { id: 'fixture', name: 'Paired Mac' },
    runtime: {
      protocol: 1, features: [], permissions: [],
      defaults: { chat: 'claude', code: 'codex' },
      providers: {
        claude: { auth: 'authenticated', allowance: 'unknown' },
        codex: { auth: 'authenticated', allowance: 'unknown' },
      },
    },
  },
};
const chat = chatFixture(owner, (event) =>
  window?.webContents.send('code:event', event),
);
project.organizationId = chat.organizations[0].id;
chat.sharedProjects.splice(0, chat.sharedProjects.length, ...[project, readonly].map(p => ({ id: p.id, name: p.name, color: p.color, access: p.userAccess })));
chat.history.push({
  ...chat.history[0],
  id: uuidv7(),
  content: 'Review the linked task',
  taskId: rows[0].id,
  commentId: comments[0].id,
  createdAt: now,
});
const evaluate = (expression) =>
  window.webContents.executeJavaScript(expression, true).catch(cause => { throw new Error(`Renderer action failed: ${expression}`, { cause }); });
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
    `[...document.querySelectorAll('.mode-switcher button')].find(b=>b.querySelector('span')?.textContent===${JSON.stringify(name)}).click()`,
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
      if (method === 'computerSetupInfo')
        return { status: 'connected', computerId: connection.presence.computer.id, verifiedLocal: true, localName: 'Fixture', platform: process.platform };
      if (method === 'appUpdateState')
        return { version: '0.5.0', status: { kind: 'unavailable' } };
      if (method === 'snapshot')
        return { version: 1, revision: 1, workspaces: [], approvals: [] };
      if (method === 'repositoryInbox') return { requests: [], destinations: [], projects: [] };
      if (method === 'automationJobs' || method === 'webhookAutomations') return [];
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
    assert.equal(await evaluate(`document.querySelector('.mode-switcher [aria-pressed="true"] span')?.textContent`), 'Code');
    await mode('Tasks');
    await until(`document.querySelector('.tasks-heading h1')?.textContent === 'All tasks' && document.querySelector('.tasks-count')?.textContent === '14 tasks'`);
    await until(
      `document.querySelector('.personal-sidebar')?.textContent.includes('Studio')`,
    );
    await button('Studio');
    await until(`document.querySelectorAll('.task-row').length===8`);
    assert.equal(
      await evaluate("getComputedStyle(document.querySelector('.personal-sidebar .selected .project-color')).backgroundColor"),
      'rgb(167, 139, 250)',
      'the selected project keeps its own color',
    );
    await click('.task-row-body');
    await until(`!!document.querySelector('[aria-label="Task title"]')`);
    for (const [width, height, zoom] of [
      [1480, 960, 1],
      [1480, 960, 1.3],
      [1000, 650, 1],
      [1000, 650, 1.3],
      [760, 620, 1.3],
      [1280, 560, 1],
      [1280, 560, 1.3],
    ]) {
      await resize(width, height, zoom);
      await screenshot(`${width}-${height}-${zoom}`);
      if (phase !== 'before') {
        const bounds = await evaluate(
          `(()=>{const footer=document.querySelector('.tasks-editor-footer').getBoundingClientRect(), close=document.querySelector('[aria-label="Close task"]').getBoundingClientRect(), content=document.querySelector('.tasks-detail-content');return {footer:footer.bottom,top:close.top,right:close.right,width:innerWidth,height:innerHeight,overflow:document.documentElement.scrollWidth>innerWidth,contentOverflow:content.scrollWidth>content.clientWidth};})()`,
        );
        assert.equal(bounds.overflow, false);
        assert.equal(bounds.contentOverflow, false);
        assert.equal(await evaluate(`(() => {
          const toolbar = document.querySelector('.tasks-list-tools').getBoundingClientRect();
          const action = document.querySelector('.tasks-new-task').getBoundingClientRect();
          return action.width > 0 && action.right > toolbar.right + 1;
        })()`), false, 'quick add fits the split list toolbar');
        assert.ok(
          bounds.footer <= bounds.height + 1 &&
            bounds.top >= 0 &&
            bounds.right <= bounds.width + 1,
          JSON.stringify(bounds),
        );
      }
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
        sidebarComparisons++;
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
    await resize(1920, 1000, 1);
    const paneWidth = (selector) => evaluate(`document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect().width`);
    const list = '.task-list-panel', detail = '.tasks-mode .tasks-detail-panel';
    const sidebar = '.tasks-mode .personal-sidebar';
    assert.ok(await paneWidth(detail) >= 900);
    assert.ok(await paneWidth(list) >= 320);
    await until(`document.querySelectorAll('.task-activity-list li').length === 3`);
    const activityItems = () => evaluate(`[...document.querySelectorAll('.task-activity-list li')].map(item => item.textContent)`);
    const recentActivity = await activityItems();
    assert.match(recentActivity[0], /via Codex.*Reproduced the split/);
    assert.match(recentActivity[1], /@alex.*via Codex.*updated description/);
    assert.match(recentActivity[2], /Morgan.*Keep the navigation/);
    failActivity = true;
    await button('Load older activity');
    await until(`document.querySelector('.task-activity-error')?.innerText.includes('Activity is offline')`);
    assert.deepEqual(await activityItems(), recentActivity);
    failActivity = false;
    await button('Retry activity');
    await until(`document.querySelectorAll('.task-activity-list li').length === 4`);
    assert.match((await activityItems()).at(-1), /@alex.*created this task/);
    await click('.task-more-details summary');
    await evaluate(`document.querySelector('.task-activity').scrollIntoView({block:'end'})`);
    await screenshot('wide-activity');
    await click('.task-more-details summary');
    await evaluate(`document.querySelector('.tasks-detail-content').scrollTop=0`);
    await screenshot('wide-selected');
    assert.ok(await paneWidth('.tasks-detail-document') <= 700);
    assert.equal(await evaluate(`document.querySelector('.task-description-copy strong')?.textContent`), 'All tasks');
    const description = '[aria-label="Task description"]';
    await button('Edit description');
    assert.equal(await evaluate(`document.activeElement?.getAttribute('aria-label')`), 'Task description');
    const longDescription = `${rows[0].description}\n\n${'Review wrapping and keep the full task readable at laptop width. '.repeat(48)}`;
    await text(description, longDescription);
    const editorSize = await evaluate(`(() => {
      const editor = document.querySelector('[aria-label="Task description"]');
      return { client: editor.clientHeight, content: editor.scrollHeight };
    })()`);
    assert.ok(editorSize.client > 240 && editorSize.content <= editorSize.client + 1, JSON.stringify(editorSize));
    await button('Done editing');
    assert.ok(await evaluate(`document.querySelector('.task-description-copy').clientHeight > 240`));
    await button('Save changes');
    await until(`document.querySelector('.tasks-save-state')?.textContent === 'No unsaved changes'`);
    assert.equal(rows[0].description, longDescription);
    await button('Edit description');
    await text(description, longDescription.split('\n\n').slice(0, 3).join('\n\n'));
    await evaluate(`document.querySelector('[aria-label="Task description"]').focus()`);
    await button('Done editing');
    await button('Save changes');
    await until(`document.querySelector('.tasks-save-state')?.textContent === 'No unsaved changes'`);
    await evaluate(`document.querySelector('.tasks-detail-content').scrollTop=0`);
    const navHandle = '[aria-label="Resize task navigation"]';
    const listHandle = '[aria-label="Resize task list"]';
    const press = (keyCode) => {
      window.webContents.sendInputEvent({ type: 'keyDown', keyCode });
      window.webContents.sendInputEvent({ type: 'keyUp', keyCode });
    };
    for (const [handle, pane] of [[navHandle, sidebar], [listHandle, list]]) {
      const before = await paneWidth(pane);
      await evaluate(`document.querySelector(${JSON.stringify(handle)}).focus()`);
      press('Right');
      await until(`document.querySelector(${JSON.stringify(pane)}).getBoundingClientRect().width === ${before + 15}`);
    }
    const beforeDrag = await paneWidth(list);
    const handlePoint = await evaluate(`(() => {
      const rect = document.querySelector(${JSON.stringify(listHandle)}).getBoundingClientRect();
      return { x: Math.floor(rect.x + rect.width / 2), y: Math.floor(rect.y + rect.height / 2) };
    })()`);
    window.webContents.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, ...handlePoint });
    window.webContents.sendInputEvent({ type: 'mouseMove', button: 'left', modifiers: ['leftButtonDown'], ...handlePoint, x: handlePoint.x + 55 });
    window.webContents.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, ...handlePoint, x: handlePoint.x + 55 });
    await until(`document.querySelector('.task-list-panel').getBoundingClientRect().width === ${beforeDrag + 55}`);
    const focusToggle = '[aria-label="Task focus mode"]';
    await text('[aria-label="Task title"]', 'Draft held during focus mode');
    await evaluate(`document.querySelector(${JSON.stringify(focusToggle)}).focus()`);
    press('Space');
    await until(`document.querySelector('.tasks-mode').dataset.view === 'focus'`);
    assert.equal(await paneWidth(list), 0);
    assert.equal(await paneWidth(sidebar), 0);
    assert.equal(await evaluate(`document.activeElement.getAttribute('aria-label')`), 'Task focus mode');
    assert.equal(await evaluate(`document.querySelector('[aria-label="Task title"]').value`), 'Draft held during focus mode');
    await button('Reset changes');
    await screenshot('wide-focus');
    await click(focusToggle);
    await until(`document.querySelector('.tasks-mode').dataset.view === 'split'`);
    assert.equal(await paneWidth(list), beforeDrag + 55);
    await click('[aria-label="Close task"]');
    await button('All tasks');
    await until(`document.querySelector('.tasks-row-project')?.textContent === 'Studio'`);
    await screenshot('wide-list');
    const quickAdd = '.tasks-new-task', newTaskInput = '[aria-label="New task"]';
    const quickDraft = 'Write the first onboarding checklist';
    for (const [name, width, height, zoom] of [
      ['wide', 1920, 1000, 1],
      ['laptop', 1480, 960, 1],
      ['narrow', 1000, 650, 1.3],
      ['compact', 760, 620, 1.3],
    ]) {
      await resize(width, height, zoom);
      const measure = () => evaluate(`(() => {
        const list = document.querySelector('.task-list-panel').getBoundingClientRect();
        const items = [...document.querySelectorAll('.tasks-list-tools > *, [aria-label="Quick add task"] > *')];
        return {
          overflow: items.some(item => {
            const rect = item.getBoundingClientRect();
            return rect.left < list.left || rect.right > list.right;
          }),
          firstRowY: document.querySelector('.task-row').getBoundingClientRect().top,
        };
      })()`);
      assert.equal(await evaluate(`!!document.querySelector(${JSON.stringify(newTaskInput)})`), false);
      const collapsed = await measure();
      assert.equal(collapsed.overflow, false, name);
      await screenshot(`quick-add-${name}-collapsed`);
      await evaluate(`document.querySelector(${JSON.stringify(quickAdd)}).focus()`);
      press('Space');
      await until(`document.activeElement.matches(${JSON.stringify(newTaskInput)})`);
      assert.equal(await evaluate(`document.querySelector(${JSON.stringify(quickAdd)}).getAttribute('aria-expanded')`), 'true');
      if (name === 'wide') await text(newTaskInput, quickDraft);
      else assert.equal(await evaluate(`document.querySelector(${JSON.stringify(newTaskInput)}).value`), quickDraft);
      const expanded = await measure();
      assert.equal(expanded.overflow, false, name);
      assert.ok(expanded.firstRowY > collapsed.firstRowY, name);
      await screenshot(`quick-add-${name}-expanded`);
      if (name === 'wide') press('Escape');
      else await button('Cancel');
      await until(`document.activeElement.matches(${JSON.stringify(quickAdd)})`);
      assert.equal(await evaluate(`document.querySelector(${JSON.stringify(quickAdd)}).getAttribute('aria-expanded')`), 'false');
      assert.deepEqual(await measure(), collapsed);
    }
    await resize(1480, 960, 1);
    await button('Studio');
    await until(`document.querySelector('.task-row-body')?.textContent.includes('Review the desktop task workflow')`);
    await click('.task-row-body');
    await until(`!!document.querySelector('[aria-label="Task title"]')`);
    await resize(1480, 960, 1);
    await click('[aria-label="Close task"]');
    await button('Load more');
    await until(`document.querySelectorAll('.task-row').length===13`);
    assert.equal(
      await evaluate(`document.querySelectorAll('.tasks-row-status').length`),
      2,
    );
    await button('New task');
    assert.equal(await evaluate(`document.querySelector('[aria-label="New task"]').value`), quickDraft);
    await text('[aria-label="Search all tasks"]', 'keyboard');
    await until(`document.querySelectorAll('.task-row').length===1`);
    assert.equal(await evaluate(`!!document.querySelector('.tasks-new-task, [aria-label="New task"]')`), false);
    await click('[aria-label="Clear search"]');
    await until(`document.querySelectorAll('.task-row').length===8`);
    assert.equal(await evaluate(`document.querySelector('.tasks-new-task')?.getAttribute('aria-expanded')`), 'false');
    assert.equal(
      await evaluate(`document.activeElement?.getAttribute('aria-label')`),
      'Search all tasks',
    );
    await button('Reference library');
    await until(
      `document.querySelector('.task-row')?.textContent.includes('Shared research')`,
    );
    assert.equal(
      await evaluate(`!!document.querySelector('.tasks-new-task, [aria-label="New task"]')`),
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
    await mode('Code');
    await mode('Tasks');
    assert.equal(await evaluate(`document.querySelector('.tasks-heading h1')?.textContent`), 'Inbox');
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
    await button('New task');
    assert.equal(await evaluate(`document.querySelector('[aria-label="New task"]').value`), quickDraft);
    await text(
      '[aria-label="New task"]',
      'Draft retained after failed creation',
    );
    await until(`document.activeElement.matches('[aria-label="New task"]')`);
    await button('Add');
    await until(
      `document.querySelector('.personal-error')?.textContent.includes('Offline fixture')`,
    );
    assert.equal(
      await evaluate(`document.querySelector('[aria-label="New task"]').value`),
      'Draft retained after failed creation',
    );
    await until(`document.activeElement.matches('[aria-label="New task"]')`);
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
    assert.equal(await evaluate(`document.activeElement.matches('.tasks-new-task')`), true);
    await button('Studio');
    await until(`document.querySelectorAll('.task-row').length===8`);
    await evaluate(
      `(()=>{const e=document.querySelector('[aria-label="Milestone"]');e.value=${JSON.stringify(milestoneId)};e.dispatchEvent(new Event('change',{bubbles:true}));})()`,
    );
    await until(
      `document.querySelector('.tasks-count').textContent==='12 tasks'`,
    );
    await evaluate(
      `(()=>{const e=document.querySelector('[aria-label="Milestone"]');e.value='';e.dispatchEvent(new Event('change',{bubbles:true}));})()`,
    );
    await until(
      `document.querySelector('.tasks-count').textContent==='13 tasks'`,
    );
    await screenshot('list');
    await click('.task-row-body');
    await until(
      `document.querySelector('[aria-label="Task title"]')?.value === ${JSON.stringify(rows[0].title)}`,
    );
    assert.equal(
      await evaluate(`document.activeElement?.getAttribute('aria-label')`),
      'Close task',
    );
    const originalTitle = rows[0].title;
    await text('[aria-label="Task title"]', 'A retained task draft');
    await text('[aria-label="New comment"]', 'A retained comment');
    await text('[aria-label="New subtask"]', 'A retained subtask');
    await mode('Code');
    await mode('Tasks');
    assert.equal(
      await evaluate(
        `document.querySelector('[aria-label="Task title"]').value`,
      ),
      'A retained task draft',
    );
    await click('[aria-label="Close task"]');
    assert.equal(
      await evaluate(`document.activeElement?.className`),
      'task-row-body',
    );
    await click('.task-row-body');
    await until(
      `document.querySelector('[aria-label="Task title"]')?.value==='A retained task draft'`,
    );
    assert.equal(
      await evaluate(
        `document.querySelector('[aria-label="New comment"]').value`,
      ),
      'A retained comment',
    );
    assert.equal(
      await evaluate(
        `document.querySelector('[aria-label="New subtask"]').value`,
      ),
      'A retained subtask',
    );
    await button('Save changes');
    await until(
      `document.querySelector('.tasks-save-state')?.textContent==='No unsaved changes'`,
    );
    assert.equal(rows[0].title, 'A retained task draft');
    await text('[aria-label="Task title"]', 'Discard this change');
    await button('Reset changes');
    assert.equal(
      await evaluate(
        `document.querySelector('[aria-label="Task title"]').value`,
      ),
      rows[0].title,
    );
    failComments = true;
    await button('Post comment');
    await until(`document.querySelector('.task-activity-error')?.innerText.includes('Comments are offline')`);
    assert.ok((await activityItems()).some(item => item.includes('updated description')));
    failComments = false;
    await button('Retry comments');
    await until(`document.querySelector('.task-activity-list')?.innerText.includes('A retained comment')`);
    await until(
      `document.querySelector('[aria-label="New comment"]').value===''`,
    );
    assert.equal(
      comments.filter((c) => c.content === 'A retained comment').length,
      1,
    );
    await evaluate(
      `document.querySelector('[aria-label="New subtask"]').form.requestSubmit()`,
    );
    await until(
      `document.querySelector('[aria-label="New subtask"]').value===''`,
    );
    assert.equal(
      rows.filter(
        (t) =>
          t.title === 'A retained subtask' && t.parentTaskId === rows[0].id,
      ).length,
      1,
    );
    await click('.subtask-link');
    await until(
      `document.querySelector('[aria-label="Task title"]')?.value==='Check the compact layout'`,
    );
    assert.equal(
      await evaluate(
        `document.querySelector('.task-property-fields [aria-label=Project]').disabled`,
      ),
      true,
      'child project cannot change',
    );
    assert.equal(await evaluate(`document.querySelector('.task-more-details').open`), false);
    await click('.task-more-details summary');
    assert.equal(await evaluate(`document.querySelector('.task-more-details').open`), true);
    await button('Open parent task');
    await until(
      `document.querySelector('[aria-label="Task title"]')?.value==='A retained task draft'`,
    );
    // Status changes save immediately, while field edits remain an explicit save.
    await evaluate(
      `(()=>{const e=document.querySelector('[aria-label="Task status"]');e.value='blocked';e.dispatchEvent(new Event('change',{bubbles:true}));})()`,
    );
    await until(
      `document.querySelector('[aria-label="Task status"]').value==='blocked'`,
    );
    assert.equal(rows[0].status, 'blocked');
    await evaluate(
      `(()=>{const e=document.querySelector('[aria-label="Task status"]');e.value='pending';e.dispatchEvent(new Event('change',{bubbles:true}));})()`,
    );
    await until(
      `document.querySelector('[aria-label="Task status"]').value==='pending'`,
    );
    // The same field edited elsewhere must keep the local draft and show the conflict.
    await text('[aria-label="Task title"]', 'Local conflicting title');
    await click('[aria-label="Close task"]');
    rows[0].title = 'Updated by a teammate';
    await click('.task-row-body');
    await until(
      `document.querySelector('[aria-label="Task title"]')?.value==='Local conflicting title'`,
    );
    await button('Save changes');
    await until(
      `document.querySelector('.task-detail .personal-error')?.textContent.includes('changed since the draft')`,
    );
    assert.equal(rows[0].title, 'Updated by a teammate');
    await evaluate(
      `document.querySelector('.tasks-detail-content').scrollTop=100000`,
    );
    await button('Action failed. View error');
    assert.equal(
      await evaluate(`document.activeElement?.className`),
      'personal-error',
    );
    await button('Reset changes');
    assert.equal(
      await evaluate(
        `document.querySelector('[aria-label="Task title"]').value`,
      ),
      'Updated by a teammate',
    );
    await text('[aria-label="Task title"]', originalTitle);
    await evaluate(
      `document.querySelector('[aria-label="Task title"]').focus()`,
    );
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' });
    window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' });
    await until(
      `document.querySelector('.tasks-save-state')?.textContent==='No unsaved changes'`,
    );
    assert.equal(rows[0].title, originalTitle, 'Enter still saves the title');
    // Sidebar navigation must reveal its destination even when narrow details replace the list.
    await resize(1000, 650, 1.3);
    await text(
      '[aria-label="Task title"]',
      'Draft retained across sidebar navigation',
    );
    await text(
      '[aria-label="New comment"]',
      'Comment retained across sidebar navigation',
    );
    await button('Reference library');
    await until(
      `!document.querySelector('.task-detail') && document.querySelector('.task-list-panel').getBoundingClientRect().width>0`,
    );
    await until(
      `document.querySelector('.tasks-heading').textContent.includes('Reference library') && document.querySelector('.task-row')?.textContent.includes('Shared research notes')`,
    );
    await click('.task-row-body');
    await until(
      `document.querySelector('[aria-label="Task title"]')?.value==='Shared research notes'`,
    );
    await button('Inbox');
    await until(
      `!document.querySelector('.task-detail') && document.querySelector('.task-list-panel').getBoundingClientRect().width>0`,
    );
    await until(
      `document.querySelector('.tasks-heading').textContent.includes('Inbox') && document.querySelector('.task-row')?.textContent.includes('Draft retained after failed creation')`,
    );
    await button('Studio');
    await until(`document.querySelectorAll('.task-row').length===8`);
    await click('.task-row-body');
    await until(
      `document.querySelector('[aria-label="Task title"]')?.value==='Draft retained across sidebar navigation'`,
    );
    assert.equal(
      await evaluate(
        `document.querySelector('[aria-label="New comment"]').value`,
      ),
      'Comment retained across sidebar navigation',
    );
    await button('Reset changes');
    await text('[aria-label="New comment"]', '');
    // Search and close commands return to a visible list at narrow native zoom.
    await resize(1000, 650, 1.3);
    menu('search');
    await until(
      `document.activeElement?.getAttribute('aria-label')==='Search all tasks'`,
    );
    assert.equal(
      await evaluate(
        `document.querySelector('.task-list-panel').getBoundingClientRect().width>0`,
      ),
      true,
    );
    await screenshot('narrow-list');
    await click('.task-row-body');
    await until(`!!document.querySelector('[aria-label="Task title"]')`);
    await evaluate(
      `document.querySelector('.tasks-detail-content').scrollTop=100000`,
    );
    await until(`document.querySelector('.tasks-detail-content').scrollTop>0`);
    await screenshot('narrow-comments');
    const footer = await evaluate(
      `(()=>{const r=document.querySelector('.tasks-editor-footer').getBoundingClientRect();return {bottom:r.bottom,height:innerHeight};})()`,
    );
    assert.ok(footer.bottom <= footer.height + 1);
    menu('closeTab');
    await until(`!document.querySelector('.task-detail')`);
    assert.equal(
      await evaluate(`document.activeElement?.className`),
      'task-row-body',
    );
    // Failed reads can retry without dismissing the panel.
    failGet = true;
    await click('.task-row-body');
    await until(
      `document.querySelector('.tasks-detail-error')?.textContent.includes('Could not load')`,
    );
    failGet = false;
    await button('Retry task');
    await until(`!!document.querySelector('[aria-label="Task title"]')`);
    await click('[aria-label="Close task"]');
    await resize(1480, 960, 1);
    await button('Load more');
    await until(`document.querySelectorAll('.task-row').length===13`);
    await evaluate(
      `[...document.querySelectorAll('.task-row-body')].find(b=>b.textContent.includes('Weekly release review')).click()`,
    );
    await until(
      `document.querySelector('[aria-label="Task title"]')?.value==='Weekly release review'`,
    );
    await button('Complete occurrence');
    await until(
      `document.querySelector('.task-detail').textContent.includes('Reopen task')`,
    );
    assert.equal(
      completions.at(-1).occurrenceId,
      recurring.currentOccurrenceId,
    );
    await click('[aria-label="Close task"]');
    await button('Reference library');
    await until(
      `document.querySelector('.task-row')?.textContent.includes('Shared research')`,
    );
    await click('.task-row-body');
    await until(
      `document.querySelector('.tasks-save-state')?.textContent==='Read-only'`,
    );
    assert.equal(
      await evaluate(
        `document.querySelector('[aria-label="Task title"]').matches(':disabled')`,
      ),
      true,
    );
    assert.equal(
      await evaluate(`!!document.querySelector('[aria-label="New comment"]')`),
      false,
    );
    // New project/milestone workflows remain reachable, including while details were open.
    await resize(1000, 650, 1.3);
    await click('[aria-label="New project"]');
    await until(
      `document.querySelector('[aria-label="New project name"]')?.getBoundingClientRect().width>0`,
    );
    await text('[aria-label="New project name"]', 'Small experiments');
    await button('Create');
    await until(
      `document.querySelector('.tasks-heading')?.textContent.includes('Small experiments')`,
    );
    await click('[aria-label="New milestone"]');
    await text('[aria-label="New milestone name"]', 'Iteration one');
    await button('Create');
    await until(`!document.querySelector('[aria-label="New milestone name"]')`);
    await button('New task');
    const scopedTaskTitle = 'Review the first experiment';
    await text(newTaskInput, scopedTaskTitle);
    let releaseCreate, markStarted;
    const blocked = new Promise(resolve => { releaseCreate = resolve; });
    const started = new Promise(resolve => { markStarted = resolve; });
    beforeCreate = () => { markStarted(); return blocked; };
    try {
      await button('Add');
      await started;
      await button('Inbox');
    } finally {
      beforeCreate = undefined;
      releaseCreate();
    }
    await until(`document.querySelector('.tasks-new-task')?.disabled === false`);
    const experimentProject = projects.find(item => item.name === 'Small experiments');
    assert.ok(experimentProject);
    assert.equal(rows.find(task => task.title === scopedTaskTitle)?.projectId, experimentProject.id);
    assert.equal(await evaluate(`document.querySelector('.tasks-heading h1').textContent`), 'Inbox');
    assert.equal(await evaluate(`!!document.querySelector('.task-detail, [aria-label="Quick add task"]')`), false);
    await until(
      `document.querySelector('.task-row')?.textContent.includes('Draft retained after failed creation')`,
    );
    await click('.task-row-body');
    await until(`!!document.querySelector('[aria-label="Task title"]')`);
    await button('Complete task');
    await until(
      `document.querySelector('.task-detail').textContent.includes('Reopen task')`,
    );
    await click('[aria-label="Close task"]');
    await until(`document.querySelectorAll('.task-row').length===0`);
    await click('.tasks-list-filters input[type=checkbox]');
    await until(`document.querySelectorAll('.task-row').length===1`);
    await click('.task-row-body');
    await until(`!!document.querySelector('[aria-label="Task title"]')`);
    await button('Move to Trash…');
    await button('Cancel');
    assert.equal(
      rows.some((t) => t.title === 'Draft retained after failed creation'),
      true,
    );
    await button('Move to Trash…');
    await button('Move to Trash');
    await until(`!document.querySelector('.task-detail')`);
    assert.equal(
      rows.some((t) => t.title === 'Draft retained after failed creation'),
      false,
    );
    await click('.tasks-list-filters input[type=checkbox]');
    // Account changes remount Tasks and keep the previous account's draft private.
    await button('Studio');
    await until(`document.querySelectorAll('.task-row').length===8`);
    await click('.task-row-body');
    await until(`!!document.querySelector('[aria-label="Task title"]')`);
    await text('[aria-label="Task title"]', 'Private draft for Alex');
    connection.auth = 'signed-out';
    connection.account = undefined;
    window.webContents.send('code:event', { type: 'connection', connection });
    await until(`!document.querySelector('.tasks-mode')`);
    connection.auth = 'signed-in';
    connection.account = { id: uuidv7(), name: 'Jordan' };
    await evaluate(`localStorage.setItem('desktop-onboarding:${connection.account.id}', 'done')`);
    window.webContents.send('code:event', { type: 'connection', connection });
    await until(`!!document.querySelector('.mode-switcher')`);
    await mode('Tasks');
    await until(
      `document.querySelector('.personal-sidebar')?.textContent.includes('Studio')`,
    );
    await button('Studio');
    await until(`document.querySelectorAll('.task-row').length===8`);
    await click('.task-row-body');
    await until(`!!document.querySelector('[aria-label="Task title"]')`);
    assert.equal(
      await evaluate(
        `document.querySelector('[aria-label="Task title"]').value`,
      ),
      rows[0].title,
    );
    connection.account = { id: owner, name: 'Alex' };
    window.webContents.send('code:event', { type: 'connection', connection });
    await until(`!!document.querySelector('.personal-sidebar')`);
    await button('Studio');
    await until(`document.querySelectorAll('.task-row').length===8`);
    await click('.task-row-body');
    await until(
      `document.querySelector('[aria-label="Task title"]')?.value==='Private draft for Alex'`,
    );
    await button('Reset changes');

    // The same task can be mounted in Tasks and in Chat; each save targets its own form.
    await mode('Chat');
    await until(`!!document.querySelector('.chat-conversation')`);
    await click('.chat-conversation');
    await text('.chat-composer textarea', 'Draft retained with profile open');
    await evaluate(`document.querySelector('.chat-profile-link').focus()`);
    await button('Profile');
    await until(`document.querySelector('.chat-profile-panel')?.textContent.includes('Example Studio')`);
    assert.equal(await evaluate(`!!document.querySelector('dialog[open]')`), false);
    for (const [width, height, zoom] of [[1480,960,1],[1480,960,1.3],[1000,650,1],[1000,650,1.3],[1280,560,1],[1280,560,1.3]]) {
      await resize(width, height, zoom);
      const bounds = await evaluate(`(()=>{const p=document.querySelector('.chat-profile-panel'), c=p.querySelector('.chat-context-content'), r=p.getBoundingClientRect();return {right:r.right,bottom:r.bottom,width:innerWidth,height:innerHeight,overflow:c.scrollWidth>c.clientWidth,thread:document.querySelector('.chat-thread').getBoundingClientRect().width};})()`);
      assert.ok(bounds.right<=bounds.width+1 && bounds.bottom<=bounds.height+1 && !bounds.overflow, JSON.stringify(bounds));
      assert.equal(bounds.thread>0, bounds.width>1100);
      await screenshot(`chat-profile-${width}-${height}-${zoom}`);
    }
    const profileReads = chat.reads;
    chat.incoming('An update while the profile is open');
    await new Promise(r=>setTimeout(r,1700));
    assert.equal(chat.reads, profileReads, 'hidden thread does not mark profile-time messages read');
    await mode('Code'); await mode('Chat');
    assert.equal(await evaluate(`!!document.querySelector('.chat-profile-panel')`), true);
    menu('closeTab');
    await until(`!document.querySelector('.chat-profile-panel')`);
    assert.equal(await evaluate(`document.activeElement.className`), 'chat-profile-link');
    assert.equal(await evaluate(`document.querySelector('.chat-composer textarea').value`), 'Draft retained with profile open');
    await resize(1480,960,1);
    await click('.chat-message:not(.mine) .person-button');
    await until(`!!document.querySelector('.chat-profile-panel')`);
    await evaluate(`document.querySelector('[aria-label="Close profile"]').focus()`);
    window.webContents.sendInputEvent({type:'keyDown',keyCode:'Escape'});
    window.webContents.sendInputEvent({type:'keyUp',keyCode:'Escape'});
    await until(`!document.querySelector('.chat-profile-panel')`);
    await evaluate(`document.querySelector('.chat-history').scrollTop=document.querySelector('.chat-history').scrollHeight`);
    await until(`!!document.querySelector('.chat-task-link')`);
    await click('.chat-task-link');
    await until(
      `!!document.querySelector('.chat-task-panel [aria-label="Task title"]')`,
    );
    assert.equal(
      await evaluate(
        `document.querySelector('.chat-task-panel [aria-label="Task title"]').tagName`,
      ),
      'TEXTAREA',
      'Chat uses the same task editor as Tasks',
    );
    assert.equal(
      await evaluate(
        `document.querySelector('.chat-task-panel form').id !== document.querySelector('.tasks-mode .task-detail form').id`,
      ),
      true,
    );
    await text(
      '.chat-task-panel [aria-label="Task title"]',
      'Edited from the linked task',
    );
    await evaluate(
      `[...document.querySelectorAll('.chat-task-panel button')].find(b=>b.textContent==='Save changes').click()`,
    );
    await until(
      `document.querySelector('.chat-task-panel [aria-label="Task title"]').value==='Edited from the linked task' && document.querySelector('.chat-task-panel .primary').disabled`,
    );
    assert.equal(rows[0].title, 'Edited from the linked task');
    await text(
      '.chat-task-panel [aria-label="Task title"]',
      'Draft kept when closing Chat task',
    );
    await text(
      '.chat-task-panel [aria-label="New comment"]',
      'Unposted Chat task comment',
    );
    await until(
      `document.querySelector('.task-referenced-comment')?.textContent.includes('Keep the navigation')`,
    );
    assert.equal(
      await evaluate(`!!document.querySelector('dialog[open]')`),
      false,
      'linked tasks are not modal',
    );
    await resize(1480, 960, 1);
    await click('.chat-task-panel .subtask-link');
    await until(
      `document.querySelector('.chat-task-panel [aria-label="Task title"]')?.value==='Check the compact layout'`,
    );
    await click('.chat-task-link');
    await until(
      `document.querySelector('.chat-task-panel [aria-label="Task title"]')?.value==='Draft kept when closing Chat task'`,
    );
    for (const [width, height, zoom] of [
      [1480, 960, 1],
      [1480, 960, 1.3],
      [1000, 650, 1],
      [1000, 650, 1.3],
      [1280, 560, 1],
      [1280, 560, 1.3],
    ]) {
      await resize(width, height, zoom);
      const layout = await evaluate(
        `(() => { const panel=document.querySelector('.chat-task-panel'), thread=document.querySelector('.chat-thread'), footer=panel.querySelector('.tasks-editor-footer').getBoundingClientRect(); return {width:innerWidth,height:innerHeight,right:panel.getBoundingClientRect().right,footer:footer.bottom,thread:thread.getBoundingClientRect().width,overflow:document.documentElement.scrollWidth>innerWidth}; })()`,
      );
      assert.equal(layout.overflow, false);
      assert.ok(
        layout.right <= layout.width + 1 && layout.footer <= layout.height + 1,
      );
      assert.equal(
        layout.thread > 0,
        layout.width > 1100,
        'thread and task share wide windows',
      );
      await screenshot(`chat-task-${width}-${height}-${zoom}`);
    }
    await resize(1000, 650, 1.3);
    menu('closeTab');
    await until(
      `!document.querySelector('.chat-task-panel') && document.querySelector('.chat-thread').getBoundingClientRect().width>0`,
    );
    assert.equal(
      await evaluate(
        `document.activeElement.classList.contains('chat-task-link')`,
      ),
      true,
      'close restores the link focus',
    );
    await text('.chat-composer textarea', 'Unsent conversation draft');
    await click('.chat-task-link');
    await until(
      `document.querySelector('.chat-task-panel [aria-label="Task title"]')?.value==='Draft kept when closing Chat task'`,
    );
    assert.equal(
      await evaluate(
        `document.querySelector('.chat-task-panel [aria-label="New comment"]').value`,
      ),
      'Unposted Chat task comment',
    );
    const readsBeforeHiddenMessage = chat.reads;
    chat.incoming('An update while the task is open');
    await until(
      `document.querySelector('.chat-history').textContent.includes('An update while the task is open')`,
    );
    assert.equal(
      chat.reads,
      readsBeforeHiddenMessage,
      'hidden thread does not mark incoming messages read',
    );
    await mode('Code');
    await mode('Chat');
    assert.equal(
      await evaluate(
        `document.querySelector('.chat-task-panel [aria-label="Task title"]').value`,
      ),
      'Draft kept when closing Chat task',
    );
    await click('.chat-task-panel [aria-label="Close task"]');
    assert.equal(
      await evaluate(`document.querySelector('.chat-composer textarea').value`),
      'Unsent conversation draft',
    );
    await until(
      `(() => { const history=document.querySelector('.chat-history'); return history.scrollHeight-history.scrollTop-history.clientHeight<2; })()`,
    );
    // A failed task request remains closable and retryable in the shared panel.
    failGet = true;
    await click('.chat-task-link');
    await until(
      `document.querySelector('.chat-task-panel [role="alert"]')?.textContent.includes('Could not load')`,
    );
    failGet = false;
    await button('Retry task');
    await until(
      `!!document.querySelector('.chat-task-panel [aria-label="Task title"]')`,
    );
    await evaluate(
      `document.querySelector('.chat-task-panel [aria-label="Close task"]').focus()`,
    );
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
    await until(`!document.querySelector('.chat-task-panel')`);
    await click('.chat-task-link');
    await until(
      `!!document.querySelector('.chat-task-panel [aria-label="Task title"]')`,
    );
    menu('search');
    await until(
      `!document.querySelector('.chat-task-panel') && document.querySelector('.chat-sidebar').getBoundingClientRect().width>0`,
    );

    assert.equal(
      await evaluate(`document.activeElement.getAttribute('aria-label')`),
      'Search conversations',
    );
    await checkProfileContext({ evaluate, click, button, text, until, mode, resize, screenshot, chat, project, readonly, setProjectsAvailable: value => { projectsAvailable = value; } });
    await writeFile(
      path.join(output, 'result.json'),
      JSON.stringify(
        {
          passed: true,
          sidebarComparisons,
          chatTaskPanel: true,
          profileContextNavigation: true,
          nativeZoom: [1, 1.3],
          windows: [
            [1920, 1000],
            [1480, 960],
            [1000, 650],
            [760, 620],
            [1280, 560],
          ],
          syntheticAccounts: 2,
        },
        null,
        2,
      ),
    );
    console.log(
      'PASS: Tasks native layout matrix, pane resizing and focus, description editing, activity and comments with attribution and retry, list scanning, search, pagination, read-only access, empty/error recovery retained creation drafts, save/reset/conflicts, native keyboard/focus, comments/subtasks, recurrence IDs, project/milestone creation account-scoped drafts, and shared Chat task panel navigation, comments, focus, retries and draft retention.',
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
