'use strict';

// A developer shell may export ELECTRON_RUN_AS_NODE=1.  That variable is
// needed only for the child Node service, never for Electron's own main
// process; remove it before Electron evaluates the rest of this entrypoint.
delete process.env.ELECTRON_RUN_AS_NODE;

const {
  app, BrowserWindow, WebContentsView, Menu, dialog, session, shell, screen,
} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { spawn } = require('node:child_process');
const {
  parseServerUrl, buildServerArgs, resolveDataDir, normalizeWindowState, validateUpdateUrl, confirmServerSaved, observeServiceInputErrors, serviceProcessIsRunning, awaitCleanServiceExit, guardWindowClose, deferQuitUntilWindowCloses,
} = require('./lib.cjs');

const APP_TITLE = '翎 · 写作工作台';
const isMac = process.platform === 'darwin';
if (process.env.LING_DESKTOP_USERDATA) {
  // Isolated profile for automated tests or portable installs.
  const customProfile = path.resolve(process.env.LING_DESKTOP_USERDATA);
  fs.mkdirSync(customProfile, { recursive: true });
  app.setPath('userData', customProfile);
}
let mainWindow = null;
let serverProcess = null;
let serverUrl = null;
let appOrigin = null;
let logPath = null;
let cleanupStarted = false;
let stoppingForUpdate = false;
let updateTimer = null;
const cloudContents = new WeakSet();
let cloudView = null;

function detachCloudView(win) {
  const current = cloudView;
  if (!current) return;
  cloudView = null;
  win.removeListener('resize', current.resize);
  if (!win.isDestroyed()) {
    win.contentView.removeChildView(current.view);
    win.setMenu(null);
    win.setAutoHideMenuBar(true);
    win.setTitle(APP_TITLE);
    win.webContents.focus();
  }
  if (!current.contents.isDestroyed()) current.contents.close();
  current.gateway.close();
}

async function returnToLocalBookroom(win) {
  const current = cloudView;
  if (!current || bookroomConnecting) return;
  bookroomConnecting = true;
  try {
    win.setEnabled(false);
    if (await flushBookroomContents(current.contents, current.navigation.allows)) detachCloudView(win);
    else await dialog.showMessageBox(win, { type: 'warning', message: '云端稿件保存未确认，已保留当前书房。请确认保存后再返回。' });
  } finally {
    bookroomConnecting = false;
    if (!win.isDestroyed()) win.setEnabled(true);
  }
}

function log(message) {
  if (!logPath) return;
  try {
    fs.appendFileSync(logPath, `[${new Date().toISOString()}] ${message}\n`, 'utf8');
  } catch {
    // Logging must never take down the editor.
  }
}

// ELECTRON_RUN_AS_NODE cannot execute a script from inside app.asar, so the
// server, static frontend and plugins are shipped unpacked alongside it.
function getServerRuntimeRoot() {
  const appPath = app.getAppPath();
  return appPath.endsWith('.asar')
    ? path.join(process.resourcesPath, 'app.asar.unpacked')
    : appPath;
}

function showFatal(message) {
  log(`fatal: ${message}`);
  try {
    dialog.showErrorBox(`${APP_TITLE} · 启动失败`, String(message));
  } catch {
    // ignore when no window station is available
  }
}

function windowStateFile() {
  return path.join(app.getPath('userData'), 'window-state.json');
}

function loadWindowState() {
  try {
    return normalizeWindowState(JSON.parse(fs.readFileSync(windowStateFile(), 'utf8')));
  } catch {
    return normalizeWindowState(null);
  }
}

function saveWindowState() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try {
    const bounds = mainWindow.getNormalBounds();
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    fs.writeFileSync(windowStateFile(), JSON.stringify({
      width: bounds.width,
      height: bounds.height,
      maximized: mainWindow.isMaximized(),
    }), 'utf8');
  } catch (error) {
    log(`window state save failed: ${error.message}`);
  }
}

function startServer() {
  return new Promise((resolve, reject) => {
    const userData = app.getPath('userData');
    fs.mkdirSync(userData, { recursive: true });
    logPath = path.join(userData, 'desktop.log');
    try {
      if (fs.existsSync(logPath) && fs.statSync(logPath).size > 1048576) {
        fs.renameSync(logPath, `${logPath}.old`);
      }
    } catch {
      // ignore log rotation failures
    }

    const defaultData = path.join(userData, 'data');
    const dataDir = resolveDataDir(defaultData, process.env);
    fs.mkdirSync(dataDir, { recursive: true });
    const serverEntry = path.join(getServerRuntimeRoot(), 'src', 'server.mjs');
    const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1', LING_DESKTOP: '1', LING_PARENT_PIPE: '1' };
    // Do not let an inherited Node mode confuse a packaged child process.
    log(`starting local server; data=${dataDir}; packaged=${app.isPackaged}`);

    const child = spawn(process.execPath, buildServerArgs(serverEntry, dataDir), {
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    observeServiceInputErrors(child, log);
    serverProcess = child;
    let stdout = '';
    let stderr = '';
    let settled = false;

    const finishError = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error);
    };
    const timer = setTimeout(() => {
      finishError(new Error(`本地写作服务启动超时。\n${(stderr || stdout).slice(-800)}`));
    }, 20000);

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (text) => {
      stdout += text;
      if (stdout.length > 20000) stdout = stdout.slice(-12000);
      if (!settled) {
        const found = parseServerUrl(stdout);
        if (found) {
          settled = true;
          clearTimeout(timer);
          resolve(found);
        }
      }
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
      if (stderr.length > 12000) stderr = stderr.slice(-8000);
    });
    child.on('error', (error) => {
      log(`local server spawn error: ${error.message}`);
      finishError(error);
    });
    child.on('exit', (code, signal) => {
      log(`local server exited code=${code} signal=${signal || ''}`);
      if (!settled) {
        finishError(new Error(`本地写作服务未能启动（退出码 ${code}）。\n${(stderr || stdout).slice(-800)}`));
        return;
      }
      if (cleanupStarted || stoppingForUpdate) return;
      // Unexpected exit while the editor window is open.
      serverProcess = null;
      if (mainWindow && !mainWindow.isDestroyed()) {
        const win = mainWindow;
        win.setEnabled(true);
        win.setTitle(`${APP_TITLE} · 书库连接中断`);
        // The editor may still hold text that never reached disk. Keep it
        // available to copy instead of quitting or claiming it was saved.
        void dialog.showMessageBox(win, {
          type: 'warning', title: '翎 · 书库连接中断',
          message: '本机书库服务已停止，无法确认最后的修改已保存。',
          detail: '请先保留此窗口，复制尚未确认保存的正文到另一个文件，再关闭并重启翎。',
          buttons: ['留在书房'],
        }).catch(error => log(`service exit notice failed: ${error.message}`));
      }
    });
  });
}

function isHttpUrl(value) {
  try {
    return ['http:', 'https:'].includes(new URL(value).protocol);
  } catch {
    return false;
  }
}

function configureContentSecurity() {
  app.on('web-contents-created', (_event, contents) => {
    contents.on('will-attach-webview', (event) => event.preventDefault());
    contents.setWindowOpenHandler(({ url }) => {
      if (isHttpUrl(url)) void shell.openExternal(url);
      return { action: 'deny' };
    });
    contents.on('will-navigate', (event, url) => {
      if (cloudContents.has(contents)) return;
      let origin = null;
      try {
        origin = new URL(url).origin;
      } catch {
        // ignore malformed URL
      }
      if (origin !== appOrigin) {
        event.preventDefault();
        if (isHttpUrl(url)) void shell.openExternal(url);
      }
    });
  });

  const allowed = new Set(['notifications', 'clipboard-sanitized-write', 'clipboard-read']);
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback, details) => {
    let origin = '';
    try {
      origin = new URL(details.requestingUrl || '').origin;
    } catch {
      // malformed requesting URL is denied
    }
    callback(origin === appOrigin && allowed.has(permission));
  });
  session.defaultSession.setPermissionCheckHandler((_webContents, permission, requestingOrigin) => (
    requestingOrigin === appOrigin && allowed.has(permission)
  ));
}

function bookroomAddressFile() {
  return path.join(app.getPath('userData'), 'cloud-bookroom.json');
}

function readBookroomSettings() {
  return require('./lib.cjs').readCloudBookroomSettings(bookroomAddressFile(), process.env.LING_DESKTOP_CLOUD_URL);
}

function saveBookroomSettings(address, autoConnect) {
  const file = bookroomAddressFile();
  fs.writeFileSync(`${file}.tmp`, JSON.stringify({ address, autoConnect }), 'utf8');
  fs.renameSync(`${file}.tmp`, file);
}

let bookroomConnecting = false;
async function connectBookroom(address, autoConnect = false) {
  if (bookroomConnecting) return false;
  const win = mainWindow;
  bookroomConnecting = true;
  try { return await openCloudBookroom(address, autoConnect); }
  finally {
    bookroomConnecting = false;
    if (win && !win.isDestroyed()) win.setEnabled(true);
  }
}

async function openCloudBookroom(address, autoConnect) {
      if (!mainWindow || cleanupStarted || stoppingForUpdate) return false;
      const { createCloudBookroomNavigation, cloudBookroomPartition } = require('./lib.cjs');
      const navigation = createCloudBookroomNavigation(address, { allowHttp: true });
      autoConnect = autoConnect === true && new URL(navigation.startUrl).protocol === 'https:';
      if (cloudView) return false;
      const win = mainWindow;
      const unencrypted = new URL(navigation.startUrl).protocol === 'http:';
      if (unencrypted && dialog.showMessageBoxSync(mainWindow, {
        type: 'warning', title: '未加密连接', message: `此服务器使用 HTTP：${new URL(navigation.startUrl).host}`,
        detail: '密码和稿件可能被窃听或篡改。只建议在可信网络使用测试账号和测试稿件。',
        buttons: ['取消', '仍然连接'], defaultId: 0, cancelId: 0,
      }) !== 1) return false;
      const previous = readBookroomSettings();
      const previousPartition = previous.address && cloudBookroomPartition(previous.address);
      const nextPartition = cloudBookroomPartition(navigation.startUrl);
      if (!mainWindow || mainWindow.isDestroyed() || cleanupStarted || stoppingForUpdate) return false;
      if (!await saveDesktopWindow(win)) return false;
      if (win.isDestroyed() || cleanupStarted || stoppingForUpdate || cloudView) return false;
      // Neither legacy persistent API cookies nor browser session cookies reach disk.
      const partition = session.fromPartition(`ling-cloud-${require('node:crypto').randomUUID()}`);
      const deviceCookies = nextPartition ? session.fromPartition(nextPartition).cookies : undefined;
      partition.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
      partition.setPermissionCheckHandler(() => false);
      const { createCloudApi } = require('./cloud-api.cjs');
      const { startCloudGateway } = require('./cloud-gateway.cjs');
      const api = createCloudApi(navigation.startUrl, { fetch: partition.fetch.bind(partition), sessionCookies: partition.cookies, deviceCookies, allowHttp: true });
      const health = await api.request('/api/health');
      if (health.status !== 200 || health.data?.ok !== true || health.data?.name !== '翎' || health.data?.authMode !== 'multi') throw Error('该地址不是可用的翎多人书房。');
      if (win.isDestroyed() || cleanupStarted || stoppingForUpdate) return false;
      const portFile = path.join(app.getPath('userData'), 'cloud-ui-port.json');
      let port = 0;
      try { port = JSON.parse(fs.readFileSync(portFile, 'utf8')); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      if (!Number.isInteger(port) || (port !== 0 && (port < 1024 || port > 65535))) throw Error('云端界面端口配置无效');
      const runtimeRoot = getServerRuntimeRoot();
      const { createDesktopPluginAssets } = await import(pathToFileURL(path.join(runtimeRoot, 'src', 'desktop-plugin-assets.mjs')).href);
      const pluginAssets = createDesktopPluginAssets(path.join(runtimeRoot, 'plugins'));
      const gateway = await startCloudGateway(api, serverUrl, undefined, port, pluginAssets);
      try { if (!port) fs.writeFileSync(portFile, new URL(gateway.origin).port, { flag: 'wx' }); }
      catch (error) { gateway.close(); throw error; }
      // Keep the UI origin and IndexedDB stable; remote login cookies live in a separate session.
      const roomId = require('node:crypto').createHash('sha256').update(navigation.startUrl).digest('hex');
      const rendererSession = session.fromPartition(`persist:ling-cloud-ui-${roomId}`);
      rendererSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
      rendererSession.setPermissionCheckHandler(() => false);
      const view = new WebContentsView({ webPreferences: { session: rendererSession, sandbox: true,
        contextIsolation: true, nodeIntegration: false, preload: path.join(__dirname, 'music-preload.cjs') } });
      const contents = view.webContents;
      const filter = { urls: [`${gateway.origin}/*`, `${gateway.origin.replace('http:', 'ws:')}/*`] };
      rendererSession.webRequest.onBeforeSendHeaders(filter, (details, callback) => {
        if (details.webContentsId !== contents.id) { callback({ cancel: true }); return; }
        callback({ requestHeaders: { ...details.requestHeaders, 'X-Ling-Cloud-Key': gateway.key } });
      });
      const trustedUi = createCloudBookroomNavigation(gateway.origin, { allowHttp: true });
      require('./music-volume.cjs').bindMusicVolume(contents, gateway.origin, require('./music-volume.cjs').musicVolumePreference(app.getPath('userData')));
      contents.ipc.handle('ling:bookroom-cloud-info', event => event.senderFrame && event.senderFrame === contents.mainFrame && trustedUi.allows(event.senderFrame.url)
        ? { address: navigation.startUrl } : null);
      cloudContents.add(contents);
      contents.on('page-title-updated', event => event.preventDefault());
      require('./lib.cjs').bindCloudBookroomNavigation(contents, trustedUi);
      const resize = () => { const [width, height] = win.getContentSize(); view.setBounds({ x: 0, y: 0, width, height }); };
      try {
        // Keep the local page mounted; only reveal the new view after navigation succeeds.
        let timeout;
        try {
          await Promise.race([contents.loadURL(`${gateway.origin}/`), new Promise((_, reject) => {
            timeout = setTimeout(() => reject(Error('连接超时')), 15000);
          })]);
        } finally { clearTimeout(timeout); }
        if (win.isDestroyed() || cleanupStarted || stoppingForUpdate || !trustedUi.allows(contents.getURL())) return false;
        if (previousPartition && previousPartition !== nextPartition) {
          await session.fromPartition(previousPartition).clearStorageData({ storages: ['cookies'] });
        }
        if (win.isDestroyed() || cleanupStarted || stoppingForUpdate) return false;
        saveBookroomSettings(navigation.startUrl, autoConnect);
        cloudView = { view, contents, resize, navigation: trustedUi, gateway };
        win.setAutoHideMenuBar(false);
        win.setMenu(Menu.buildFromTemplate([{ label: '返回本机书房', click: () => { void returnToLocalBookroom(win).catch(error => log(error.message)); } }]));
        win.setMenuBarVisibility(true);
        win.setTitle(unencrypted ? '翎 · 云端书房（HTTP 未加密）' : '翎 · 云端书房');
        win.contentView.addChildView(view);
        win.on('resize', resize);
        resize();
        contents.focus();
        return true;
      } catch (error) {
        if (cloudView?.view === view) detachCloudView(win);
        throw Error('无法连接云端书房，请检查地址、网络和 HTTPS 证书。', { cause: error });
      } finally {
        if (cloudView?.view !== view) { if (!contents.isDestroyed()) contents.close(); gateway.close(); }
      }
}

function createMainWindow() {
  const saved = loadWindowState();
  const area = screen.getPrimaryDisplay().workAreaSize;
  const width = Math.min(saved.width, Math.max(960, area.width - 40));
  const height = Math.min(saved.height, Math.max(640, area.height - 40));
  const iconPath = path.join(app.getAppPath(), 'build', 'icon.png');
  mainWindow = new BrowserWindow({
    width,
    height,
    minWidth: 960,
    minHeight: 640,
    show: false,
    center: true,
    title: APP_TITLE,
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    backgroundColor: '#12201b',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'music-preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
      backgroundThrottling: false,
    },
  });
  const { bindMusicVolume, musicVolumePreference } = require('./music-volume.cjs');
  bindMusicVolume(mainWindow.webContents, appOrigin, musicVolumePreference(app.getPath('userData')));
  if (saved.maximized) mainWindow.maximize();
  mainWindow.once('ready-to-show', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.show();
  });
  mainWindow.webContents.once('did-finish-load', () => {
    const { address, autoConnect } = readBookroomSettings();
    if (autoConnect && address.startsWith('https://')) void connectBookroom(address, true).catch(() => {
      if (mainWindow && !mainWindow.isDestroyed()) void dialog.showMessageBox(mainWindow, {
        type: 'warning', message: '未能自动打开云端书房。你仍可使用本机书房，或从侧栏手动连接。',
      });
    });
  });
  const win = mainWindow;
  const contents = win.webContents;
  contents.ipc.handle('ling:bookroom-cloud-info', () => null);
  const trustedBookroom = event => {
    try { return Boolean(event.senderFrame && event.senderFrame === contents.mainFrame && new URL(event.senderFrame.url).origin === appOrigin); }
    catch { return false; }
  };
  contents.ipc.handle('ling:bookroom-address', event => trustedBookroom(event) ? readBookroomSettings() : { address: '', autoConnect: false });
  contents.ipc.handle('ling:bookroom-connect', (event, address, autoConnect) => trustedBookroom(event) && connectBookroom(address, autoConnect));
  contents.ipc.handle('ling:bookroom-disable-auto', async event => {
    if (!trustedBookroom(event) || cleanupStarted || stoppingForUpdate || bookroomConnecting) return false;
    bookroomConnecting = true;
    try {
      const { address, autoConnect } = readBookroomSettings();
      if (!autoConnect) return true;
      // Starting the UI and remembering an account are independent choices.
      saveBookroomSettings(address, false);
      return true;
    } finally { bookroomConnecting = false; }
  });
  guardWindowClose(win, {
    isStopping: () => cleanupStarted || stoppingForUpdate,
    onClose: saveWindowState,
    save: async () => {
      if (bookroomConnecting) return false;
      win.setEnabled(false);
      if (cloudView && !await flushBookroomContents(cloudView.contents, cloudView.navigation.allows)) return false;
      return saveDesktopWindow(win);
    },
    async confirmDiscard() {
      win.setEnabled(true);
      const choice = await dialog.showMessageBox(win, {
        type: 'warning', title: '翎 · 保存未确认', message: '仍要关闭书房吗？',
        detail: '建议留在书房，复制正文另存后再重试。',
        buttons: ['留在书房', '仍然关闭'], defaultId: 0, cancelId: 0,
      });
      return choice.response === 1;
    },
  });
  mainWindow.on('closed', () => { detachCloudView(win); mainWindow = null; });
  mainWindow.webContents.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
    if (isMainFrame && code !== -3) {
      showFatal(`页面加载失败（${code} ${description}）：${url}`);
      app.quit();
    }
  });
  mainWindow.loadURL(serverUrl).catch((error) => {
    showFatal(`无法打开写作界面：${error.message}`);
    app.quit();
  });
}

async function flushBookroomContents(contents, allows) {
  let deadline;
  try {
    if (contents.isDestroyed() || !allows(contents.getURL())) return false;
    return await Promise.race([
      contents.executeJavaScript('Boolean(window.lingApp) && (!window.lingApp.getActiveChapter() || window.lingApp.saveCurrent())'),
      new Promise(resolve => { deadline = setTimeout(() => resolve(false), 5000); }),
    ]) === true;
  } catch { return false; }
  finally { clearTimeout(deadline); }
}

async function saveDesktopWindow(win) {
  if (!win || win.isDestroyed() || cleanupStarted || new URL(win.webContents.getURL()).origin !== appOrigin) return false;
  win.setEnabled(false);
  let deadline;
  try {
    const ok = await Promise.race([
      win.webContents.executeJavaScript('Boolean(window.lingApp) && (!window.lingApp.getActiveChapter() || window.lingApp.saveCurrent())'),
      new Promise(resolve => { deadline = setTimeout(() => resolve(false), 5000); }),
    ]);
    const child = serverProcess;
    if (ok === true && !cleanupStarted && !win.isDestroyed() && await confirmServerSaved(child) &&
        child === serverProcess && !cleanupStarted && !win.isDestroyed()) return true;
    throw Error('未确认书稿已保存');
  } catch (error) {
    if (!win.isDestroyed()) win.setEnabled(true);
    throw error;
  } finally { clearTimeout(deadline); }
}

async function configureAutoUpdate() {
  if (!app.isPackaged || process.platform !== 'win32' || process.env.LING_DESKTOP_USERDATA) return;
  const rawUrl = process.env.LING_UPDATE_URL;
  if (!rawUrl) {
    log('auto update: LING_UPDATE_URL is not configured; skipped');
    return;
  }
  let feedUrl;
  try {
    feedUrl = validateUpdateUrl(rawUrl);
  } catch (error) {
    log(`auto update config rejected: ${error.message}`);
    return;
  }
  if (!feedUrl) return;

  try {
    // electron-updater is only needed in packaged builds.
    const { autoUpdater } = require('electron-updater');
    autoUpdater.logger = {
      info: log, warn: log, error: log, debug: () => {},
    };
    autoUpdater.on('error', () => {
      if (mainWindow && !cleanupStarted) mainWindow.setEnabled(true);
    });
    const run = await require('./update.cjs').setupUpdates(autoUpdater, feedUrl, {
      log,
      async ask(message, action, detail) {
        if (!mainWindow || cleanupStarted) return false;
        const choice = await dialog.showMessageBox(mainWindow, {
          type: 'info', title: '翎 · 软件更新', message, detail,
          buttons: [action, '稍后'], defaultId: 1, cancelId: 1,
        });
        return choice.response === 0;
      },
      save: () => !cloudView && !bookroomConnecting && saveDesktopWindow(mainWindow),
      async stopService() {
        const child = serverProcess;
        if (!child || cleanupStarted || stoppingForUpdate) return false;
        stoppingForUpdate = true;
        const stopped = await awaitCleanServiceExit(child);
        if (stopped || child.exitCode !== null || child.signalCode) serverProcess = null;
        if (!stopped) stoppingForUpdate = false;
        return stopped;
      },
    });
    if (cleanupStarted) return;
    const check = () => run().catch(error => {
      stoppingForUpdate = false;
      log(`update stopped: ${error.message}`);
      if (mainWindow && !cleanupStarted) {
        mainWindow.setEnabled(true);
        void dialog.showMessageBox(mainWindow, {type:'warning', message: serverProcess
          ? '更新未完成，已保留当前版本。请检查书稿保存状态和网络连接。'
          : '更新未完成，已保留当前版本。本机书库已停止，请重启翎后再继续写作。'});
      }
    });
    const firstTimer = setTimeout(check, 8000);
    firstTimer.unref();
    updateTimer = setInterval(check, 6 * 60 * 60 * 1000);
    updateTimer.unref();
    log(`auto update: configured generic feed ${feedUrl}`);
  } catch (error) {
    log(`auto update unavailable: ${error.message}`);
  }
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });

  app.whenReady().then(async () => {
    app.setAppUserModelId('studio.ling.writing');
    try {
      serverUrl = await startServer();
      appOrigin = new URL(serverUrl).origin;
      log(`local server ready: ${serverUrl}`);
      console.log(`[ling-desktop] ready ${serverUrl}`);
      configureContentSecurity();
      Menu.setApplicationMenu(null);
      createMainWindow();
      configureAutoUpdate();
    } catch (error) {
      log(`startup failed: ${error.message || error}`);
      showFatal(error.message || String(error));
      app.quit();
    }
  }).catch((error) => {
    log(`app.whenReady failed: ${error.message || error}`);
    app.quit();
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0 && serverUrl) createMainWindow();
  });
  app.on('window-all-closed', () => {
    app.quit();
  });
  app.on('before-quit', (event) => {
    // App-level quit (e.g. a system menu) must not stop the book service before
    // the editor's window close guard has had a chance to save.
    if (deferQuitUntilWindowCloses(event, mainWindow, cleanupStarted || stoppingForUpdate)) return;
    if (updateTimer) {
      clearInterval(updateTimer);
      updateTimer = null;
    }
    // Spawn failures and signal exits may never yield a numeric exit code.
    // Do not prevent quitting while waiting for an exit that already happened.
    if (!serviceProcessIsRunning(serverProcess)) return;
    event.preventDefault();
    if (cleanupStarted) return;
    cleanupStarted = true;
    const child = serverProcess;
    const finish = () => {
      serverProcess = null;
      app.quit();
    };
    child.once('exit', finish);
    const deadline = setTimeout(() => { if (serviceProcessIsRunning(child)) child.kill(); }, 8000);
    child.once('exit', () => clearTimeout(deadline));
    child.stdin.end();
    log('local server stopping');
  });
}
