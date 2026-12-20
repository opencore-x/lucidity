import { ChatAttachmentCache } from './chatAttachments.js';
import { ChatImageConnectionError, isChatImage, type ChatImageDownload } from './chatImageDownload.js';
import { ChatAttachmentSchema, DESKTOP_LINK_SCHEME, HOSTED_API_URL, PAIRING_WEB_ORIGIN } from '@lucidity/shared';
import { copyFile } from 'node:fs/promises';
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  nativeTheme,
  net,
  protocol,
  safeStorage,
  shell,
} from 'electron';
import { appendFile, mkdir } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { hostname, homedir } from 'node:os';
import { startDesktopAppUpdates } from './desktopAppUpdates.js';
import type { AppUpdateState, AppUpdateStatus } from './appUpdates.js';
import { DesktopConnection } from './connection.js';
import { readWebhookRows } from './automations.js';
import { AutomationChatTransport } from './automationChat.js';
import { RemoteWorkbench } from './workbench.js';
import { TaskService, taskMethods } from './taskService.js';
import { ChatService, chatMethods } from './chatService.js';
import { PeopleService } from './peopleService.js';
import { RepositoryRequestService } from './repositoryRequestService.js';
import { NotesService, noteMethods } from './notesService.js';
import { ComputerSettingsService, computerSettingsMethods } from './computerSettings.js';
import { applyWindowAppearance } from './appearance.js';
import type { HostEvent } from './protocol.js';
import { applicationMenu } from './menu.js';
import { FileDeliveryStore } from './deliveryStore.js';
import { developmentOrigin } from './development.js';
import { browserLink } from './messageLinks.js';
import { applicationIdentity, desktopDisplayName } from './applicationIdentity.js';
import { popupApplicationMenu, windowChrome } from './windowsChrome.js';
import { RepositoryFolders } from './repositoryFolders.js';
import { LocalWorkspaceReader } from './localWorkspace.js';
import { ComputerSetup } from './computerSetup.js';
import { LocalPairing } from './localPairing.js';
import { DesktopDaemonSetup } from './daemonSetup.js';

declare const __LUCIDITY_CODE_RELEASE_ID__: string | null;
const packageName = app.isPackaged
  ? JSON.parse(readFileSync(path.join(app.getAppPath(), 'package.json'), 'utf8')).name
  : undefined;
const identity = applicationIdentity(app.isPackaged, app.getName(), packageName);
app.setName(process.platform === 'win32' ? desktopDisplayName : identity.name);
if (process.env.LUCIDITY_CODE_DATA)
  app.setPath('userData', path.resolve(process.env.LUCIDITY_CODE_DATA));
else
  app.setPath('userData', path.join(app.getPath('appData'), identity.profile));
if (!app.requestSingleInstanceLock()) app.exit(0);
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'lucidity-code',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
    },
  },
]);
const APP_URL = 'lucidity-code://app/index.html';
const API_URL = (!app.isPackaged && process.env.LUCIDITY_CODE_API) || HOSTED_API_URL;
const DEV_ORIGIN = developmentOrigin(app.isPackaged, process.env.LUCIDITY_CODE_DEV_ORIGIN);
const DIST = path.resolve(__dirname, '../dist');
const icon = path.join(__dirname, process.platform === 'win32' ? '../assets/icon.ico' : '../assets/icon.png');
let window: BrowserWindow | undefined;
let connection: DesktopConnection;
let workbench: RemoteWorkbench;
let automationChat: AutomationChatTransport;
let repositoryFolders: RepositoryFolders;
let tasks: TaskService;
let people: PeopleService;
let chat: ChatService;
let repositoryRequests: RepositoryRequestService;
let notes: NotesService;
let computerSettings: ComputerSettingsService;
let daemonSetup: DesktopDaemonSetup;
let computerSetup: ComputerSetup;
let desktopUpdates: ReturnType<typeof startDesktopAppUpdates>;
let restartForUpdate = false;
let quitting = false;
let closeRequested = false;
let closeTimer: NodeJS.Timeout | undefined;
let devRendererReady = false;
let devClosePending = false;
function diagnostic(event: string, details: Record<string, unknown> = {}) {
  const directory = app.getPath('userData');
  void mkdir(directory, { recursive: true })
    .then(() =>
      appendFile(
        path.join(directory, 'desktop.log'),
        `${JSON.stringify({ at: new Date().toISOString(), event, ...details })}\n`,
      ),
    )
    .catch(() => {});
}
function bringToFront(steal = false) {
  if (!window || window.isDestroyed()) return;
  if (window.isMinimized()) window.restore();
  window.show();
  if (steal) app.focus({ steal: true });
  window.focus();
}
// A lucidity-build:// link (the setup page's Open Lucidity Build button) only
// brings the app forward. On Windows it arrives as a second instance.
if (app.isPackaged) app.setAsDefaultProtocolClient(DESKTOP_LINK_SCHEME);
app.on('open-url', (event) => {
  event.preventDefault();
  bringToFront(true);
});
app.on('second-instance', () => bringToFront());
const rendererMethods = new Set([
  'windowState',
  'commit',
  'push',
  'pullRequest',
  'providerModels',
  'providerMcpStatus',
  'readAccountUsage',
  'readUsage',
  'cloneRepository',
  'createFile',
  'createFolder',
  'renameFile',
  'deleteFile',
  'restoreFile',
  'search',
  'snapshot',
  'publishDesktopNavigation',
  'announcementTargets',
  'sendAnnouncement',
  'activate',
  'olderHistory',
  'newTask',
  'archiveWorkspace',
  'renameWorkspace',
  'setOrchestrationMode',
  'refreshWorkspaceName',
  'conversationOverview',
  'updateWorktreePlan',
  'notificationHealth',
  'automationJobs',
  'overviewSource',
  'files',
  'read',
  'imagePreview',
  'prepareImages',
  'stageDocument',
  'messageImage',
  'pastedText',
  'save',
  'changes',
  'diff',
  'workspaceSettings',
  'settings',
  'send',
  'steer',
  'stop',
  'approve',
  'reorderQueued',
  'setQueuePaused',
  'setBatchMode',
  'dropQueued',
  'editQueued',
  'steerQueued',
  'terminalOpen',
  'terminalRead',
  'terminalWrite',
  'terminalResize',
  'terminalRestart',
  'run',
  'stopRun',
  'retryDelivery',
  'discardDelivery',
  'shellStart',
  'shellStop',
]);
function broadcast(event: HostEvent) {
  if (window && !window.isDestroyed())
    window.webContents.send('code:event', event);
}
function appUpdateState(status: AppUpdateStatus = desktopUpdates?.status ?? { kind: 'unavailable' }): AppUpdateState {
  return { version: app.getVersion(), status };
}
function checkAppUpdate() {
  if (!desktopUpdates) return;
  void desktopUpdates.check();
}
async function callHost(method: string, input?: unknown): Promise<unknown> {
  return workbench.call(method, input);
}
async function openRepository() {
  return callHost('chooseRepository');
}
async function openExternal(url: unknown) {
  await shell.openExternal(browserLink(url));
}
async function createWindow() {
  window = new BrowserWindow({
    width: 1480,
    height: 960,
    minWidth: 1000,
    minHeight: 650,
    title: desktopDisplayName,
    show: process.env.LUCIDITY_CODE_TEST_HIDE !== '1',
    backgroundColor: '#202020',
    // Vibrancy needs an alpha-backed window from creation. Changing only the
    // background later leaves stale Chromium pixels in the translucent sidebar.
    transparent: process.platform === 'darwin',
    icon,
    ...windowChrome(process.platform),
    trafficLightPosition: { x: 17, y: 17 },
    visualEffectState: 'followWindow',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });
  const currentWindow = window;
  if (process.platform === 'win32') currentWindow.setMenuBarVisibility(false);
  const updateWindowState = () => broadcast({ type: 'windowState', fullscreen: currentWindow.isFullScreen() });
  currentWindow.on('enter-full-screen', updateWindowState);
  currentWindow.on('leave-full-screen', updateWindowState);
  const updateAppearance = () => applyWindowAppearance(currentWindow, nativeTheme);
  updateAppearance();
  nativeTheme.on('updated', updateAppearance);
  currentWindow.once('closed', () => nativeTheme.removeListener('updated', updateAppearance));
  window.webContents.setWindowOpenHandler(({ url }) => {
    void openExternal(url).catch(() => {});
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event, url) => {
    if (url !== APP_URL) event.preventDefault();
  });
  window.webContents.session.setPermissionRequestHandler(
    (_contents, _permission, callback) => callback(false),
  );
  window.webContents.session.setPermissionCheckHandler(() => false);
  window.webContents.on('render-process-gone', (_event, details) => {
    diagnostic('renderer-exit', {
      reason: details.reason,
      exitCode: details.exitCode,
    });
    if (quitting || !window || window.isDestroyed()) return;
    clearTimeout(closeTimer);
    closeRequested = false;
    void dialog
      .showMessageBox(window, {
        type: 'error',
        message: 'The editor stopped unexpectedly.',
        detail: 'You can reload to recover drafts saved on this computer.',
        buttons: ['Reload editor', 'Close'],
        defaultId: 0,
        cancelId: 1,
      })
      .then(({ response }) =>
        response === 0 ? window?.webContents.reload() : finishClose(),
      );
  });
  window.on('unresponsive', () => diagnostic('window-unresponsive'));
  window.on('responsive', () => diagnostic('window-responsive'));
  window.on('close', (event) => {
    if (!quitting) {
      event.preventDefault();
      requestClose();
    }
  });
  window.on('closed', () => {
    window = undefined;
  });
  await window.loadURL(APP_URL);
  diagnostic('window-ready');
}

let chatAttachments: ChatAttachmentCache | undefined;
app.whenReady().then(async () => {
  nativeTheme.themeSource = 'dark';
  app.setAboutPanelOptions({
    applicationName: identity.name,
    applicationVersion: app.getVersion(),
    iconPath: path.join(__dirname, '../assets/icon.png'),
  });
  protocol.handle('lucidity-code', async (request) => {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/__attachments/')) {
      const asset = chatAttachments?.asset(request.url);
      if (!asset || request.method !== 'GET') return new Response('Not found', { status: 404 });
      const response = await net.fetch(pathToFileURL(asset.path).href, { headers: request.headers });
      if (!chatAttachments?.asset(request.url)) return new Response('Not found', { status: 404 });
      const headers = new Headers(response.headers);
      headers.set('Content-Type', asset.mediaType); headers.set('Cache-Control', 'no-store');
      headers.set('X-Content-Type-Options', 'nosniff'); headers.set('Content-Security-Policy', "default-src 'none'; sandbox");
      return new Response(response.body, { status: response.status, headers });
    }
    if (DEV_ORIGIN) {
      if (url.hostname !== 'app' || request.method !== 'GET')
        return new Response('Not found', { status: 404 });
      return net.fetch(`${DEV_ORIGIN}${url.pathname}${url.search}`);
    }
    const pathname = decodeURIComponent(url.pathname);
    const target = path.resolve(DIST, `.${pathname}`);
    if (
      url.hostname !== 'app' ||
      request.method !== 'GET' ||
      !target.startsWith(DIST + path.sep)
    )
      return new Response('Not found', { status: 404 });
    return net.fetch(pathToFileURL(target).href);
  });
  ipcMain.handle(
    'code:request',
    async (event, method: unknown, input: unknown) => {
      if (
        !window ||
        event.sender !== window.webContents ||
        event.senderFrame !== window.webContents.mainFrame ||
        event.senderFrame.url !== APP_URL
      )
        throw new Error('Untrusted desktop request.');
      if (method === 'confirmClose') {
        if (!closeRequested) return;
        clearTimeout(closeTimer);
        if ((input as { saved?: boolean })?.saved === true) finishClose();
        else cancelClose();
        return;
      }
      if (method === 'appUpdateState') return appUpdateState();
      if (method === 'checkAppUpdate') return checkAppUpdate();
      if (method === 'downloadAppUpdate') {
        if (typeof input !== 'string') throw Error('Expected an update version.');
        void desktopUpdates?.download(input);
        return;
      }
      if (method === 'restartForAppUpdate') {
        if (desktopUpdates?.status.kind === 'ready' || desktopUpdates?.status.kind === 'install-failed') requestClose(true);
        return;
      }
      if (method === 'windowState') return { fullscreen: window?.isFullScreen() ?? false };
      if (method === 'applicationMenu') {
        if (process.platform !== 'win32') throw Error('Use the system menu on this platform.');
        return popupApplicationMenu(window, Menu.getApplicationMenu(), input);
      }
      if (method === 'connection') {
        devRendererReady = true;
        if (devClosePending) setImmediate(requestClose);
        return connection.view;
      }
      if (method === 'signIn') return connection.signIn();
      if (method === 'signOut') return connection.signOut();
      if (method === 'takeControl') return connection.takeControl();
      if (method === 'daemonSetupState') { await connection.refreshLocalComputer(); return daemonSetup.state(); }
      if (method === 'computerSetupInfo') return computerSetup.info();
      if (method === 'switchComputer' || method === 'disconnectComputer') return computerSetup.change(method, input);
      if (method === 'startDaemonSetup') return computerSetup.start();
      if (method === 'deviceActivity') {
        const state = (input as { state?: string })?.state;
        if (state === 'input' || state === 'foreground' || state === 'background') connection.activity(state);
        return;
      }
      if (method === 'listDevices') return connection.listDevices();
      if (method === 'renameAccountDevice') { const value = input as { id: string; name: string }; await connection.devices.rename(value.id, value.name); await connection.listDevices(); return; }
      if (method === 'removeAccountDevice') { await connection.devices.remove((input as { id: string }).id); return; }
      if (method === 'reviewDevices') {
        const { through, accountId } = input as import('./protocol.js').Requests['reviewDevices']['input'];
        if (accountId !== undefined && (connection.view.auth !== 'signed-in' || connection.view.account?.id !== accountId))
          throw Error('Your account changed. Open Notifications again.');
        await connection.devices.reviewed(through);
        await connection.listDevices();
        return;
      }
      if (method === 'renameDevice') return connection.renameDevice((input as { name: string })?.name);
      if (method === 'chooseRepository') return openRepository();
      if (method === 'repositoryFolderScan') return repositoryFolders.scan;
      if (method === 'addRepositoryFolders') {
        const result = await repositoryFolders.choose();
        if (result?.length) void workbench.refresh().catch(() => {});
        return result;
      }
      if (method === 'prepareChatAttachment' || method === 'saveChatAttachment' || method === 'loadChatImage') {
        const value = input as import('./protocol.js').Requests['prepareChatAttachment']['input'];
        const attachment = ChatAttachmentSchema.parse(value?.attachment);
        if (typeof value?.workspaceId !== 'string' || typeof value?.requestId !== 'string' || !chatAttachments) throw Error('Invalid attachment request.');
        if (isChatImage(attachment.mediaType)) workbench.assertChatAttachmentOwner(value.workspaceId, value.requestId);
        if (method === 'loadChatImage') {
          if (!isChatImage(attachment.mediaType)) throw Error('Invalid image attachment.');
          return chatAttachments.prepare(value.workspaceId, value.requestId, attachment).then(
            ({ url }): ChatImageDownload => ({ url }),
            (error): ChatImageDownload => ({
              message: error instanceof Error ? error.message : 'Could not download this image.',
              retryable: error instanceof ChatImageConnectionError,
            }),
          );
        }
        const ready = await chatAttachments.prepare(value.workspaceId, value.requestId, attachment);
        if (method === 'prepareChatAttachment') return ready.url;
        const chosen = await dialog.showSaveDialog(window!, { title: 'Save attachment', defaultPath: attachment.name });
        if (!chosen.canceled && chosen.filePath) {
          if (!chatAttachments.asset(ready.url)) throw Error('The signed-in account changed.');
          await copyFile(ready.path, chosen.filePath);
        }
        return;
      }
      if (method === 'openExternal')
        return openExternal((input as { url?: unknown })?.url);
      if (typeof method === 'string' && taskMethods.has(method)) return tasks.call(method, input);
      if (method === 'webhookAutomations') return readWebhookRows(
        API_URL, () => {
          const { account, auth } = connection.view;
          const credential = connection.auth.credential;
          return auth === 'signed-in' && account && credential ? { accountId: account.id, credential } : undefined;
        });
      if (method === 'automationChatSend') return automationChat.send(input);
      if (method === 'automationChatWatch') return automationChat.watch(input);
      if (method === 'automationChatApprove') return automationChat.approve(input);
      if (method === 'automationChatStop') return automationChat.stop(input);
      if (typeof method === 'string' && chatMethods.has(method)) return chat.call(method, input);
      if (method === 'personProfile') return people.profile(input);
      if (method === 'repositoryInbox') return repositoryRequests.inbox();
      if (method === 'repositoryRequestImages') return repositoryRequests.images(input);
      if (method === 'repositoryPendingCount') return repositoryRequests.pendingCount();
      if (method === 'repositoryRequestAction') return repositoryRequests.act(input);
      if (typeof method === 'string' && noteMethods.has(method)) return notes.call(method, input);
      if (typeof method === 'string' && computerSettingsMethods.has(method)) {
        const result = await computerSettings.call(method, input);
        if (method === 'providerAccounts' && (input as { command: { action: string } }).command.action !== 'list')
          workbench.invalidateModelCatalogs();
        if (method === 'saveComputerSettings' && !(result as { restarting?: boolean }).restarting)
          void workbench.refresh().catch(() => {});
        return result;
      }
      if (typeof method !== 'string' || !rendererMethods.has(method))
        throw new Error('Unsupported desktop operation.');
      return callHost(method, input);
    },
  );
  app.setAboutPanelOptions({ applicationName: desktopDisplayName });
  if (process.platform === 'darwin')
    app.dock?.setIcon(nativeImage.createFromPath(icon));
  try {
    const encryption = {
      available: () => safeStorage.isAsyncEncryptionAvailable(),
      encrypt: (value: string) => safeStorage.encryptStringAsync(value),
      decrypt: async (value: Buffer) => {
        const result = await safeStorage.decryptStringAsync(value);
        return result.result;
      },
    };
    connection = new DesktopConnection({
      directory: app.getPath('userData'),
      release: __LUCIDITY_CODE_RELEASE_ID__ ?? undefined,
      apiUrl: API_URL,
      webUrl: (!app.isPackaged && process.env.LUCIDITY_CODE_WEB) || PAIRING_WEB_ORIGIN,
      name: `Lucidity Build on ${hostname()}`.slice(0, 120),
      encryption,
      openBrowser: openExternal,
      approved: () => bringToFront(true),
      emit: (event) => {
        broadcast(event);
        if (event.type === 'connection') {
          workbench?.reconcile();
          if (app.isPackaged) computerSetup?.onConnection();
        }
      },
    });
    const localRepositories = new LocalWorkspaceReader();
    repositoryFolders = new RepositoryFolders({ view: () => connection.view,
      choose: async () => (await dialog.showOpenDialog(window!, { title: 'Choose folders to scan', buttonLabel: 'Scan folders', properties: ['openDirectory', 'multiSelections'] })).filePaths,
      add: (id, paths) => localRepositories.addRepositories(id, paths, true),
      changed: scan => broadcast({ type: 'repositoryFolderScan', scan }) });
    daemonSetup = new DesktopDaemonSetup({ payload: path.join(process.resourcesPath, 'daemon-setup'),
      retained: path.join(homedir(), '.lucidity', 'desktop-bootstrap'), managed: path.join(homedir(), '.lucidity', 'managed'),
      apiUrl: API_URL, view: () => connection.view,
      finished: () => bringToFront(true) });
    computerSetup = new ComputerSetup({
      setup: daemonSetup, diagnostic, apiUrl: API_URL, view: () => connection.view,
      local: new LocalPairing(path.join(homedir(), '.lucidity'), API_URL),
      credential: () => connection.auth.credential, refresh: () => connection.refreshLocalComputer(),
    });
    workbench = new RemoteWorkbench(connection, broadcast,
      () => !!window && !window.isDestroyed() && window.isVisible() && !window.isMinimized(),
      { store: new FileDeliveryStore(app.getPath('userData'), encryption) });
    automationChat = new AutomationChatTransport(connection, broadcast);
    chatAttachments = new ChatAttachmentCache(path.join(app.getPath('userData'), 'Cache', 'chat-attachments'),
      () => workbench.attachmentIdentity ? JSON.stringify([API_URL, workbench.attachmentIdentity]) : undefined,
      (workspaceId, command) => workbench.call('readChatAttachment', { workspaceId, command }) as Promise<import('@lucidity/shared').AttachmentReadResult>);
    computerSettings = new ComputerSettingsService(connection);
    tasks = new TaskService({
      apiUrl: API_URL,
      session: () => {
        const accountId = connection.view.account?.id, credential = connection.auth.credential;
        return connection.view.auth === 'signed-in' && accountId && credential ? { accountId, credential } : undefined;
      },
    });
    chat = new ChatService({
      apiUrl: API_URL,
      session: () => {
        const accountId = connection.view.account?.id, credential = connection.auth.credential;
        return connection.view.auth === 'signed-in' && accountId && credential ? { accountId, credential } : undefined;
      },
    });
    await connection.start();
    repositoryRequests = new RepositoryRequestService({
      apiUrl: API_URL,
      session: () => {
        const accountId = connection.view.account?.id, credential = connection.auth.credential;
        return connection.view.auth === 'signed-in' && accountId && credential ? { accountId, credential } : undefined;
      },
    });
    people = new PeopleService({
      apiUrl: API_URL,
      session: () => {
        const accountId = connection.view.account?.id, credential = connection.auth.credential;
        return connection.view.auth === 'signed-in' && accountId && credential ? { accountId, credential } : undefined;
      },
    });
    notes = new NotesService({
      directory: app.getPath('userData'), account: () => connection.view.auth === 'signed-in' ? connection.view.account?.id : undefined,
      chooseDirectory: async () => (await dialog.showOpenDialog(window!, { title: 'Open your Lucidity Notes vault', properties: ['openDirectory'] })).filePaths[0],
      chooseImport: async attachment => (await dialog.showOpenDialog(window!, { title: attachment ? 'Add attachment' : 'Import Markdown note', properties: ['openFile'],
        filters: [{ name: attachment ? 'Attachments' : 'Markdown', extensions: attachment ? ['png', 'jpg', 'jpeg', 'gif', 'webp', 'pdf', 'txt', 'csv'] : ['md'] }] })).filePaths[0],
      chooseExport: async name => (await dialog.showSaveDialog(window!, { title: 'Export note', defaultPath: name, filters: [{ name: 'Markdown', extensions: ['md'] }] })).filePath,
      openAttachment: async file => { const error = await shell.openPath(file); if (error) throw Error(error); },
    });
    await createWindow();
    desktopUpdates = startDesktopAppUpdates(diagnostic, status => {
      broadcast({ type: 'appUpdate', state: appUpdateState(status) });
    }, () => {
      quitting = false;
      cancelClose();
    });
    Menu.setApplicationMenu(Menu.buildFromTemplate(applicationMenu(process.platform,
      command => broadcast({ type: 'command', command }),
      desktopUpdates && (() => {
        broadcast({ type: 'appUpdateCheckRequested', state: appUpdateState() });
        checkAppUpdate();
      }),
    )));
  } catch (error) {
    dialog.showErrorBox('Lucidity Build could not start', String(error));
    app.quit();
  }
});
app.on('window-all-closed', () => app.quit());
function cancelClose() {
  closeRequested = false;
  restartForUpdate = false;
}
function closeServices() {
  workbench?.close();
  automationChat?.close();
  connection?.close();
}
app.once('will-quit', () => { if (restartForUpdate) closeServices(); });
function finishClose() {
  clearTimeout(closeTimer);
  if (restartForUpdate) {
    if (desktopUpdates?.status.kind !== 'ready' && desktopUpdates?.status.kind !== 'install-failed') { cancelClose(); return; }
    quitting = true;
    desktopUpdates.install();
    return;
  }
  quitting = true;
  closeServices();
  app.quit();
}
function requestClose(installUpdate = false) {
  if (closeRequested) return;
  closeRequested = true;
  restartForUpdate = installUpdate;
  if (!window || window.isDestroyed()) {
    finishClose();
    return;
  }
  broadcast({ type: 'prepareClose' });
  closeTimer = setTimeout(() => {
    if (!closeRequested || quitting || !window || window.isDestroyed()) return;
    diagnostic('close-draft-timeout');
    void dialog
      .showMessageBox(window, {
        type: 'warning',
        message: 'The editor is not responding.',
        detail:
          'Lucidity Build could not confirm that the latest drafts were saved. You can keep waiting or close the app now.',
        buttons: ['Keep waiting', 'Close now'],
        defaultId: 0,
        cancelId: 0,
      })
      .then(({ response }) => {
        if (quitting) return;
        if (response === 1) finishClose();
        else cancelClose();
      });
  }, 8000);
}
if (DEV_ORIGIN) {
  process.on('message', (message) => {
    if (message !== 'lucidity:dev-close') return;
    devClosePending = true;
    // React subscribes to prepareClose before requesting its initial connection.
    if (devRendererReady) requestClose();
  });
}
app.on('before-quit', (event) => {
  if (quitting) { daemonSetup?.dispose(); return; }
  event.preventDefault();
  requestClose();
});
