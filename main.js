// BPO Suite desktop shell. Loads the LIVE sites; contains no app code.
const { app, BrowserWindow, WebContentsView, ipcMain, shell, session, Menu, Tray, nativeImage } = require('electron');
const path = require('path');
const { autoUpdater } = require('electron-updater');

const BAR_H = 36; // slim top bar: Reload + Sign out (apps switch via the suite bar inside the sites)
const APPS = [
  { id: 'dir', name: 'Directory',    url: 'https://bpoapps.io/' },
  { id: 'erp', name: 'ERP',          url: 'https://erp.bpoapps.io/' },
  { id: 'crm', name: 'CRM',          url: 'https://crm.bpoapps.io/' },
  { id: 'hr',  name: 'HR',           url: 'https://hr.bpoapps.io/' },
  { id: 'ms',  name: 'MS',           url: 'https://ms.bpoapps.io/' },
  { id: 'sd',  name: 'Service Desk', url: 'https://sd.bpoapps.io/' },
];
const UA_MARK = 'BPOSuiteDesktop/1.0'; // lets the Directory hide its "open in app" banner

function allowedHost(u) {
  try {
    const x = new URL(u);
    return x.protocol === 'https:' && (x.hostname === 'bpoapps.io' || x.hostname.endsWith('.bpoapps.io'));
  } catch { return false; }
}
function appIdForUrl(u) {
  try { const h = new URL(u).hostname; const a = APPS.find(a => new URL(a.url).hostname === h); return a && a.id; } catch { return null; }
}

let win, view, tray, quitting = false, currentId = 'dir';

function layout() {
  if (!win || !view) return;
  const [w, h] = win.getContentSize();
  view.setBounds({ x: 0, y: BAR_H, width: w, height: Math.max(0, h - BAR_H) });
}

function openApp(id, url) {
  const a = APPS.find(x => x.id === id) || APPS[0];
  currentId = a.id;
  view.webContents.loadURL(url || a.url);
  win.webContents.send('active', a.id);
}

// bpoapps://erp  or  bpoapps://erp/some/path  -> https://erp.bpoapps.io/some/path
function handleDeepLink(link) {
  try {
    const x = new URL(link);
    const id = x.hostname.toLowerCase();
    const a = APPS.find(a => a.id === id);
    if (!a) return;
    const target = new URL(a.url);
    target.pathname = x.pathname || '/';
    target.search = x.search;
    if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); openApp(a.id, target.toString()); }
  } catch {}
}

function createWindow() {
  win = new BrowserWindow({
    width: 1360, height: 860, minWidth: 900, minHeight: 600,
    title: 'BPO Suite', backgroundColor: '#0b1320', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  Menu.setApplicationMenu(null);

  // One shared profile for all six apps => sign in once (SSO), stays signed in.
  const ses = session.fromPartition('persist:bpo');
  ses.setUserAgent(ses.getUserAgent() + ' ' + UA_MARK);

  view = new WebContentsView({ webPreferences: { session: ses, contextIsolation: true, nodeIntegration: false, sandbox: true } });
  win.contentView.addChildView(view);

  win.loadFile(path.join(__dirname, 'shell', 'index.html'));
  win.webContents.once('did-finish-load', () => { win.webContents.send('apps', APPS); openApp('dir'); });
  win.on('resize', layout); win.on('maximize', layout); win.on('unmaximize', layout); win.on('enter-full-screen', layout); win.on('leave-full-screen', layout);
  layout();

  const wc = view.webContents;
  // Only *.bpoapps.io stays inside the app. Everything else opens in the normal browser.
  wc.on('will-navigate', (e, url) => { if (!allowedHost(url)) { e.preventDefault(); shell.openExternal(url); } });
  wc.setWindowOpenHandler(({ url }) => {
    if (allowedHost(url)) { setImmediate(() => wc.loadURL(url)); } else { shell.openExternal(url); }
    return { action: 'deny' };
  });
  wc.on('did-navigate', (_e, url) => { const id = appIdForUrl(url); if (id) { currentId = id; win.webContents.send('active', id); } });
  wc.on('did-fail-load', (_e, code, desc, url, isMain) => {
    if (isMain && code !== -3) win.webContents.send('offline', { url, desc });
  });
  wc.on('did-finish-load', () => win.webContents.send('online'));
  const sendNav = () => { const h = wc.navigationHistory; win.webContents.send('nav', { back: h.canGoBack(), forward: h.canGoForward() }); };
  wc.on('did-navigate', sendNav); wc.on('did-navigate-in-page', sendNav); wc.on('did-finish-load', sendNav);
  // Alt+Left / Alt+Right and the mouse back/forward buttons
  wc.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && input.alt && input.key === 'ArrowLeft') { e.preventDefault(); if (wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack(); }
    if (input.type === 'keyDown' && input.alt && input.key === 'ArrowRight') { e.preventDefault(); if (wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward(); }
  });
  win.on('app-command', (_e, cmd) => {
    if (cmd === 'browser-backward' && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
    if (cmd === 'browser-forward' && wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward();
  });

  win.on('close', (e) => { if (!quitting && tray) { e.preventDefault(); win.hide(); } });
}

ipcMain.on('open-app', (_e, id) => openApp(id));
ipcMain.on('install-update', () => { quitting = true; autoUpdater.quitAndInstall(); });
ipcMain.on('back', () => { const h = view.webContents.navigationHistory; if (h.canGoBack()) h.goBack(); });
ipcMain.on('forward', () => { const h = view.webContents.navigationHistory; if (h.canGoForward()) h.goForward(); });
ipcMain.on('reload', () => view.webContents.reload());
ipcMain.on('sign-out', async () => {
  await session.fromPartition('persist:bpo').clearStorageData({ storages: ['cookies', 'localstorage', 'sessionstorage', 'indexdb', 'cachestorage', 'serviceworkers'] });
  openApp('dir');
});

// Single instance + bpoapps:// links
if (!app.requestSingleInstanceLock()) { app.quit(); }
else {
  app.on('second-instance', (_e, argv) => {
    const link = argv.find(a => a.startsWith('bpoapps://'));
    if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
    if (link) handleDeepLink(link);
  });
  app.on('open-url', (e, link) => { e.preventDefault(); handleDeepLink(link); }); // macOS
  if (process.defaultApp) { app.setAsDefaultProtocolClient('bpoapps', process.execPath, [path.resolve(process.argv[1])]); }
  else { app.setAsDefaultProtocolClient('bpoapps'); }

  app.whenReady().then(() => {
    createWindow();
    try {
      tray = new Tray(nativeImage.createEmpty());
      tray.setToolTip('BPO Suite');
      tray.setContextMenu(Menu.buildFromTemplate([
        { label: 'Open BPO Suite', click: () => { win.show(); win.focus(); } },
        { label: 'Quit', click: () => { quitting = true; app.quit(); } },
      ]));
      tray.on('click', () => { win.show(); win.focus(); });
    } catch { tray = null; }
    setupAutoUpdate();
    const link = process.argv.find(a => a.startsWith('bpoapps://'));
    if (link) win.webContents.once('did-finish-load', () => handleDeepLink(link));
  });
  app.on('before-quit', () => { quitting = true; });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}

// Auto-update: checks on start and every 4 hours, downloads in the background,
// then the top bar offers "Restart to update". (Only in the installed app.)
function setupAutoUpdate() {
  if (!app.isPackaged) return;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('update-downloaded', (info) => { if (win) win.webContents.send('update-ready', info.version); });
  autoUpdater.on('error', () => {}); // never bother the user; try again later
  const check = () => autoUpdater.checkForUpdates().catch(() => {});
  setTimeout(check, 15000);
  setInterval(check, 4 * 60 * 60 * 1000);
}
