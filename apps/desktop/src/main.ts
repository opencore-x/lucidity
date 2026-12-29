import { ChatAttachmentCache } from './chatAttachments.js';
import { SavedChatAttachments } from './savedChatAttachments.js';
import { AttachmentQuickLook, inside, matchingAttachmentFile } from './attachmentFiles.js';
import { nativePreviewExtension } from './attachmentPreviewTypes.js';
import { attachmentFileError, ChatImageConnectionError, isChatImage, type ChatImageDownload } from './chatImageDownload.js';
import { ChatAttachmentIdSchema, DESKTOP_LINK_SCHEME, HOSTED_API_URL, PAIRING_WEB_ORIGIN } from '@lucidity/shared';
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  nativeTheme,
  net,
  powerMonitor,
  protocol,
  safeStorage,
  shell,
} from 'electron';
import { appendFile, mkdir, readFile, realpath } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { hostname, homedir } from 'node:os';
import { startDesktopAppUpdates } from './desktopAppUpdates.js';
import type { AppUpdateState, AppUpdateStatus } from './appUpdates.js';
import { DesktopConnection } from './connection.js';
import { readWebhookRows } from './automations.js';
import { postAutomationGrant } from './automationApproval.js';
import { AutomationChatTransport } from './automationChat.js';
import { RemoteWorkbench } from './workbench.js';
import { snapshotPushes } from './snapshotPush.js';
import { TaskService, taskMethods } from './taskService.js';
import { ChatService, chatMethods } from './chatService.js';
import { PeopleService } from './peopleService.js';
import { RepositoryRequestService } from './repositoryRequestService.js';
import { NotesService, noteMethods } from './notesService.js';
import { ComputerSettingsService, computerSettingsMethods } from './computerSettings.js';
import { keepSameHostWrites, sameHostReadDirectory, sameHostWriteDirectory } from './sameHostReads.js';
import { pairedLanHelperPath } from './pairedLanDesktop.js';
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
import { GITHUB_CALLBACK_SCHEME, GitHubContributionsService } from './githubContributions.js';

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
let github: GitHubContributionsService;
let repositoryRequests: RepositoryRequestService;
let notes: NotesService;
let computerSettings: ComputerSettingsService;
let daemonSetup: DesktopDaemonSetup;
let computerSetup: ComputerSetup;
let desktopUpdates: ReturnType<typeof startDesktopAppUpdates>;
let restartForUpdate = false;
let quitting = false;
let closingServices = false;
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
app.on('open-url', (event, url) => {
  event.preventDefault();
  void github?.finishCallback(url);
  bringToFront(true);
});
app.on('second-instance', (_event, argv) => {
  const callback = argv.find(arg => arg.startsWith(`${GITHUB_CALLBACK_SCHEME}://github-connect?`));
  if (callback) void github?.finishCallback(callback);
  bringToFront();
});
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
  'conversationSearch',
  'cancelConversationSearch',
  'newTask',
  'archiveWorkspace',
  'renameWorkspace',
  'setOrchestrationMode',
  'refreshWorkspaceName',
  'conversationOverview',
  'updateWorktreePlan',
  'notificationHealth',
  'automationJobs',
  'automationPlan',
  'automationChats',
  'automationSetChat',
  'automationApprove',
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
let attachmentWorkspace: string | undefined;
let attachmentWorkspaceRevision = 0;
const pushes = snapshotPushes();
function broadcast(event: HostEvent) {
  if (event.type === 'snapshot') {
    if (attachmentWorkspace !== event.snapshot.activeId) {
      attachmentWorkspace = event.snapshot.activeId;
      attachmentWorkspaceRevision++;
    }
    quickLook?.invalidate(true);
  }
  if (window && !window.isDestroyed())
    window.webContents.send('code:event', event.type === 'snapshot' ? pushes.next(event.snapshot) : event);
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
    if (closingServices || quitting || !window || window.isDestroyed()) return;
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
    quickLook?.invalidate();
    window = undefined;
  });
  await window.loadURL(APP_URL);
  diagnostic('window-ready');
}

let chatAttachments: ChatAttachmentCache | undefined;
let quickLook: AttachmentQuickLook | undefined;
app.whenReady().then(async () => {
  const userData = app.getPath('userData'), daemonData = path.join(homedir(), '.lucidity');
  const savedAttachments = new SavedChatAttachments([userData, daemonData]);
  quickLook = new AttachmentQuickLook(path.join(await realpath(userData).catch(() => userData), 'Cache', 'quick-look'));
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
      if (method === 'resendSnapshot') {
        pushes.reset();
        broadcast({ type: 'snapshot', snapshot: workbench.snapshot });
        return;
      }
      if (method === 'connection') {
        devRendererReady = true;
        if (devClosePending) setImmediate(requestClose);
        return connection.view;
      }
      if (method === 'signIn') return connection.signIn();
      if (method === 'connectionHealth') return connection.connectionHealth(input as import('./protocol.js').Requests['connectionHealth']['input']);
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
      if (method === 'prepareChatAttachment' || method === 'saveChatAttachment' || method === 'loadChatImage' ||
          method === 'revealChatAttachment' || method === 'copyChatImage' || method === 'quickLookAttachment' ||
          method === 'chatAttachmentFileMenu' || method === 'dragChatAttachment') {
        const value = input as import('./protocol.js').Requests['prepareChatAttachment']['input'];
        if (typeof value?.workspaceId !== 'string' || typeof value?.requestId !== 'string' || !chatAttachments) throw Error('Invalid attachment request.');
        const { workspaceId, requestId } = value;
        const id = ChatAttachmentIdSchema.parse(value.attachment?.id);
        const attachment = workbench.chatAttachment(workspaceId, requestId, id);
        const identity = workbench.attachmentIdentity, epoch = workbench.attachmentAccessEpoch;
        const authorize = () => {
          if (!identity || workbench.attachmentIdentity !== identity || workbench.attachmentAccessEpoch !== epoch)
            throw Error('The signed-in account or computer changed.');
          const current = workbench.chatAttachment(workspaceId, requestId, id);
          if (current.sha256 !== attachment.sha256 || current.deleted !== attachment.deleted)
            throw Error('The attachment changed. Reopen it from the conversation.');
        };
        authorize();
        const key = JSON.stringify([identity, epoch, workspaceId, requestId, id, attachment.sha256]);
        const prepare = () => chatAttachments!.prepare(workspaceId, requestId, attachment, authorize)
          .catch(error => { throw attachmentFileError(error, 'Could not prepare the attachment. Try again.'); });
        if (method === 'revealChatAttachment' || method === 'quickLookAttachment' ||
            method === 'chatAttachmentFileMenu' || method === 'dragChatAttachment') {
          if (attachment.deleted) return false;
          const target = window;
          const viewRevision = attachmentWorkspaceRevision;
          const inView = () => {
            authorize();
            if (target !== window || target.isDestroyed() || workbench.activeAttachmentWorkspace !== workspaceId ||
                attachmentWorkspaceRevision !== viewRevision)
              throw Error('The conversation changed. Reopen the attachment.');
          };
          const computerId = connection.view.localComputerId;
          const local = !!computerId && computerId === connection.view.presence?.computer?.id;
          const checkedSource = async () => {
            if (!local || attachment.origin !== 'generated') return;
            const source = await connection.localAttachmentSource(computerId, { requestId, attachmentId: id });
            inView();
            if (!source) return;
            const [desktopRoot, daemonRoot] = await Promise.all(
              [userData, daemonData].map(root => realpath(root).catch(() => root)));
            if ([userData, desktopRoot].some(root => inside(root, source.path))) return;
            if ([daemonData, daemonRoot].some(root => inside(root, source.path) && !inside(path.join(root, 'worktrees'), source.path))) return;
            return matchingAttachmentFile(source, attachment);
          };
          const verifiedFile = async () => {
            const file = await checkedSource() ?? await savedAttachments.matching(key, attachment.sha256, attachment.size);
            inView();
            return file;
          };
          inView();
          const preview = () => {
            if (process.platform !== 'darwin' || !local) return false;
            return quickLook!.show(attachment, () => chatAttachments!.previewPath(workspaceId, requestId, attachment, inView, checkedSource),
              inView, file => target.previewFile(file, attachment.name), () => {
                if (!target.isDestroyed()) target.closeFilePreview();
              }).catch(error => { throw attachmentFileError(error, 'Could not preview the attachment. Try again.'); });
          };
          if (method === 'quickLookAttachment') return preview();
          const file = await verifiedFile();
          if (!file) return false;
          if (method === 'revealChatAttachment') {
            shell.showItemInFolder(file);
            return true;
          }
          if (method === 'dragChatAttachment') {
            const fileIcon = await app.getFileIcon(file).catch(() => nativeImage.createFromPath(icon));
            const current = await verifiedFile();
            if (current !== file) return false;
            if (fileIcon.isEmpty() || !target.isFocused()) throw Error('Could not start dragging the attachment. Try again.');
            target.webContents.startDrag({ file, icon: fileIcon });
            return true;
          }
          type Action = 'reveal' | 'preview' | 'open' | 'copy-path' | 'copy-file';
          const chosen = await new Promise<Action | undefined>(resolve => {
            let action: Action | undefined;
            const item = (label: string, value: Action) => ({ label, click: () => { action = value; } });
            const menu = Menu.buildFromTemplate([
              item(process.platform === 'darwin' ? 'Show in Finder' : 'Show in folder', 'reveal'),
              ...(local && process.platform === 'darwin' && nativePreviewExtension(attachment.name, attachment.mediaType)
                ? [item('Quick Look', 'preview')] : []),
              ...(nativePreviewExtension(file, attachment.mediaType) ? [item('Open file', 'open')] : []),
              ...(process.platform === 'darwin' ? [item('Copy file', 'copy-file')] : []),
              item('Copy path', 'copy-path'),
            ]);
            menu.popup({ window: target, callback: () => resolve(action) });
          });
          if (!chosen) return true;
          if (chosen === 'preview') return preview();
          if (await verifiedFile() !== file) return false;
          if (chosen === 'reveal') shell.showItemInFolder(file);
          if (chosen === 'copy-path') clipboard.writeText(file);
          if (chosen === 'copy-file') clipboard.writeBuffer('public.file-url', Buffer.from(pathToFileURL(file).href));
          if (chosen === 'open' && await shell.openPath(file)) throw Error('Could not open the file. Try Save As.');
          return true;
        }
        if (method === 'loadChatImage') {
          if (!isChatImage(attachment.mediaType)) throw Error('Invalid image attachment.');
          return prepare().then(
            ({ url }): ChatImageDownload => ({ url }),
            (error): ChatImageDownload => ({
              message: error instanceof Error ? error.message : 'Could not download this image.',
              retryable: error instanceof ChatImageConnectionError,
            }),
          );
        }
        if (method === 'prepareChatAttachment') return (await prepare()).url;
        if (method === 'copyChatImage') {
          if (!isChatImage(attachment.mediaType)) throw Error('Invalid image attachment.');
          const ready = await prepare();
          const bytes = await readFile(ready.path)
            .catch(error => { throw attachmentFileError(error, 'Could not read the image. Try again.'); });
          authorize();
          const image = nativeImage.createFromBuffer(bytes);
          if (image.isEmpty()) throw Error('This image could not be copied.');
          clipboard.writeImage(image);
          return;
        }
        if (attachment.deleted) throw Error('This attachment was deleted.');
        const chosen = await dialog.showSaveDialog(window!, { title: 'Save attachment', defaultPath: path.basename(attachment.name) });
        if (chosen.canceled || !chosen.filePath) return false;
        const ready = await prepare();
        await savedAttachments.save(key, ready.path, chosen.filePath, authorize)
          .catch(error => { throw attachmentFileError(error, 'Could not save the attachment. Choose another location.'); });
        return true;
      }
      if (method === 'exportMessageImage') {
        const value = input as import('./protocol.js').Requests['exportMessageImage']['input'];
        if (!value || typeof value.workspaceId !== 'string' || typeof value.requestId !== 'string' ||
            (value.steeringId !== undefined && typeof value.steeringId !== 'string') ||
            !Number.isInteger(value.index) || value.index < 0 || value.index > 11 ||
            !['save', 'copy'].includes(value.action)) throw Error('Invalid image request.');
        const { workspaceId, requestId, index, steeringId, action } = value;
        const saved = () => workbench.legacyMessageImage(workspaceId, requestId, index, steeringId);
        const identity = workbench.attachmentIdentity, epoch = workbench.attachmentAccessEpoch;
        const authorize = () => {
          if (!identity || workbench.attachmentIdentity !== identity || epoch !== workbench.attachmentAccessEpoch)
            throw Error('The signed-in account or computer changed.');
          if (!saved()) workbench.assertChatAttachmentOwner(workspaceId, requestId);
        };
        authorize();
        const source = saved()?.dataUrl ?? await workbench.call('messageImage', { workspaceId, requestId, steeringId, index })
          .catch(error => { throw attachmentFileError(error, 'Could not read the image. Try again.'); });
        authorize();
        if (typeof source !== 'string') throw Error('This image is unavailable.');
        const image = /^data:image\/(png|jpeg|webp|gif|avif);base64,([A-Za-z0-9+/=]+)$/.exec(source);
        if (!image) throw Error('This image is unavailable.');
        if (action === 'copy') {
          const bitmap = nativeImage.createFromDataURL(source);
          if (bitmap.isEmpty()) throw Error('This image could not be copied.');
          clipboard.writeImage(bitmap);
          return true;
        }
        const chosen = await dialog.showSaveDialog(window!, { title: 'Save image',
          defaultPath: path.basename(saved()?.name || `Image ${index + 1}.${image[1]}`) });
        if (chosen.canceled || !chosen.filePath) return false;
        const key = JSON.stringify([identity, epoch, workspaceId, requestId, steeringId, index]);
        await savedAttachments.save(key, Buffer.from(image[2]!, 'base64'), chosen.filePath, authorize)
          .catch(error => { throw attachmentFileError(error, 'Could not save the image. Choose another location.'); });
        return true;
      }
      if (method === 'openExternal')
        return openExternal((input as { url?: unknown })?.url);
      if (method === 'githubConnection' || method === 'githubContributions' || method === 'githubConnect') {
        const { accountId, refresh } = (input ?? {}) as { accountId?: unknown; refresh?: unknown };
        if (typeof accountId !== 'string') throw Error('Sign in to use Contributions.');
        if (method === 'githubConnection') return github.connection(accountId);
        if (method === 'githubContributions') return github.contributions(accountId, refresh === true);
        return github.connect(accountId);
      }
      if (typeof method === 'string' && taskMethods.has(method)) return tasks.call(method, input);
      if (method === 'webhookAutomations') return readWebhookRows(
        API_URL, () => {
          const { account, auth } = connection.view;
          const credential = connection.auth.credential;
          return auth === 'signed-in' && account && credential ? { accountId: account.id, credential } : undefined;
        });
      if (method === 'automationApprove') {
        // The grant goes to the API from here, then the computer is told to collect it.
        const grant = await postAutomationGrant(API_URL, () => ({ credential: connection.auth.credential }), input);
        return workbench.call('automationApprove', grant);
      }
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
      // Off by default. Installed Keychain, startup and update checks are still required before enabling it.
      hostReadDirectory: sameHostReadDirectory(process.env, process.platform, homedir()),
      hostWriteDirectory: sameHostWriteDirectory(process.env, process.platform, homedir()),
      keepHostWrites: keepSameHostWrites(process.env),
      pairedLanHelper: pairedLanHelperPath(process.env, process.platform, process.resourcesPath),
      pairedLanWrites: process.env.LUCIDITY_DESKTOP_PAIRED_LAN_WRITES === '1',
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
          quickLook?.invalidate(true);
          if (app.isPackaged) computerSetup?.onConnection();
        }
      },
    });
    const resumeCode = () => connection.resume();
    powerMonitor.on('resume', resumeCode);
    app.once('will-quit', () => powerMonitor.removeListener('resume', resumeCode));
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
    computerSettings = new ComputerSettingsService(connection, connection.hostReads);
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
    github = new GitHubContributionsService({
      apiUrl: API_URL,
      session: () => {
        const accountId = connection.view.account?.id, credential = connection.auth.credential;
        return connection.view.auth === 'signed-in' && accountId && credential ? { accountId, credential } : undefined;
      },
      openBrowser: async url => {
        if (app.isPackaged && !app.isDefaultProtocolClient(GITHUB_CALLBACK_SCHEME) &&
            !app.setAsDefaultProtocolClient(GITHUB_CALLBACK_SCHEME))
          throw Error('Lucidity could not register the GitHub browser return.');
        await openExternal(url);
      },
      changed: (accountId, error) => broadcast({ type: 'githubConnectionChanged', accountId, error }),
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
async function closeServices() {
  workbench?.close();
  automationChat?.close();
  await connection?.close();
}
app.once('will-quit', () => { if (restartForUpdate) void closeServices(); });
function finishClose() {
  if (closingServices || quitting) return;
  clearTimeout(closeTimer);
  if (restartForUpdate) {
    if (desktopUpdates?.status.kind !== 'ready' && desktopUpdates?.status.kind !== 'install-failed') { cancelClose(); return; }
    quitting = true;
    desktopUpdates.install();
    return;
  }
  closingServices = true;
  closeRequested = true;
  void closeServices().catch(() => diagnostic('close-service-error')).finally(() => {
    quitting = true;
    app.quit();
  });
}
function requestClose(installUpdate = false) {
  if (closeRequested || closingServices) return;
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
