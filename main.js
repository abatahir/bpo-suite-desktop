// BPO Suite desktop shell. Loads the LIVE sites; contains no app code.
const { app, BrowserWindow, WebContentsView, ipcMain, shell, session, Menu, Tray, nativeImage, safeStorage } = require('electron');
const path = require('path');
const fs = require('fs');
const { autoUpdater } = require('electron-updater');

const BAR_H = 36; // slim top bar: Back/Forward, New session, Reload, Sign out
const MAX_SESSIONS = 8;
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
function originOf(u) { try { return new URL(u).origin; } catch { return ''; } }

// ---------- sessions (one window each, each with its OWN sign-in) ----------
const sessions = []; // { num, partition, win, view, pending, prompt }
let tray = null, quitting = false, updateVersion = null;

// Every window shares ONE profile, so the same user is signed in in all windows.
const partitionFor = () => 'persist:bpo';
const byShell = (wc) => sessions.find(s => s.win && !s.win.isDestroyed() && s.win.webContents === wc);
const byView = (wc) => sessions.find(s => s.view && s.view.webContents === wc);
const bySender = (wc) => byShell(wc) || byView(wc);
const primary = () => sessions.find(s => s.num === 1) || sessions[0];

function layout(s) {
  if (!s.win || s.win.isDestroyed()) return;
  const [w, h] = s.win.getContentSize();
  s.view.setBounds({ x: 0, y: BAR_H, width: w, height: Math.max(0, h - BAR_H) });
}

function openApp(s, id, url) {
  const a = APPS.find(x => x.id === id) || APPS[0];
  s.view.webContents.loadURL(url || a.url);
}

// bpoapps://erp  or  bpoapps://erp/some/path  -> https://erp.bpoapps.io/some/path
function handleDeepLink(link) {
  try {
    const x = new URL(link);
    const a = APPS.find(a => a.id === x.hostname.toLowerCase());
    if (!a) return;
    const target = new URL(a.url);
    target.pathname = x.pathname || '/';
    target.search = x.search;
    const s = BrowserWindow.getFocusedWindow() && byShell(BrowserWindow.getFocusedWindow().webContents) || primary();
    if (!s) return;
    if (s.win.isMinimized()) s.win.restore();
    s.win.show(); s.win.focus();
    openApp(s, a.id, target.toString());
  } catch {}
}

// ---------- saved passwords (encrypted with Windows DPAPI via safeStorage) ----------
let store = null;
const credFile = () => path.join(app.getPath('userData'), 'creds.bin');
function loadStore() {
  if (store) return store;
  store = { saved: {}, never: {} };
  try {
    if (safeStorage.isEncryptionAvailable() && fs.existsSync(credFile())) {
      const d = JSON.parse(safeStorage.decryptString(fs.readFileSync(credFile())));
      store = { saved: d.saved || {}, never: d.never || {} };
    }
  } catch {}
  return store;
}
function saveStore() {
  try { if (safeStorage.isEncryptionAvailable()) fs.writeFileSync(credFile(), safeStorage.encryptString(JSON.stringify(store))); } catch {}
}
const ckey = (s, origin) => s.partition + '|' + origin;

// ---------- window ----------
function createSession() {
  if (sessions.length >= MAX_SESSIONS) return null;
  let num = 1; while (sessions.some(x => x.num === num)) num++;
  const s = { num, partition: partitionFor(num), pending: null, prompt: null };
  s.win = new BrowserWindow({
    width: 1360, height: 860, minWidth: 900, minHeight: 600,
    title: num === 1 ? 'BPO Suite' : 'BPO Suite - Window ' + num,
    backgroundColor: '#0b1320', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  if (num > 1) { const b = s.win.getBounds(); s.win.setBounds({ x: b.x + 30 * (num - 1), y: b.y + 30 * (num - 1), width: b.width, height: b.height }); }

  const ses = session.fromPartition(s.partition);
  ses.setUserAgent(ses.getUserAgent().replace(/ BPOSuiteDesktop\/[\d.]+/, '') + ' ' + UA_MARK);

  s.view = new WebContentsView({ webPreferences: { session: ses, preload: path.join(__dirname, 'pagePreload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true } });
  s.win.contentView.addChildView(s.view);
  sessions.push(s);

  s.win.loadFile(path.join(__dirname, 'shell', 'index.html'));
  s.win.webContents.once('did-finish-load', () => {
    s.win.webContents.send('info', { num: s.num });
    if (updateVersion) s.win.webContents.send('update-ready', updateVersion);
    openApp(s, 'dir');
  });
  ['resize', 'maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen'].forEach(ev => s.win.on(ev, () => layout(s)));
  layout(s);

  const wc = s.view.webContents;
  wc.on('will-navigate', (e, url) => { if (!allowedHost(url)) { e.preventDefault(); shell.openExternal(url); } });
  wc.setWindowOpenHandler(({ url }) => {
    if (allowedHost(url)) { setImmediate(() => wc.loadURL(url)); } else { shell.openExternal(url); }
    return { action: 'deny' };
  });
  wc.on('did-fail-load', (_e, code, desc, url, isMain) => { if (isMain && code !== -3) s.win.webContents.send('offline'); });
  wc.on('did-finish-load', () => s.win.webContents.send('online'));
  const sendNav = () => { if (s.win.isDestroyed()) return; const h = wc.navigationHistory; s.win.webContents.send('nav', { back: h.canGoBack(), forward: h.canGoForward() }); };
  wc.on('did-navigate', sendNav); wc.on('did-navigate-in-page', sendNav); wc.on('did-finish-load', sendNav);
  // Alt+Left / Alt+Right and the mouse back/forward buttons
  wc.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && input.alt && input.key === 'ArrowLeft') { e.preventDefault(); if (wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack(); }
    if (input.type === 'keyDown' && input.alt && input.key === 'ArrowRight') { e.preventDefault(); if (wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward(); }
  });
  s.win.on('app-command', (_e, cmd) => {
    if (cmd === 'browser-backward' && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
    if (cmd === 'browser-forward' && wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward();
  });

  s.win.on('close', (e) => { if (num === 1 && !quitting && tray) { e.preventDefault(); s.win.hide(); } });
  s.win.on('closed', () => { const i = sessions.indexOf(s); if (i >= 0) sessions.splice(i, 1); });
  return s;
}

// ---------- IPC from the top bar ----------
ipcMain.on('open-app', (e, id) => { const s = bySender(e.sender); if (s) openApp(s, id); });
ipcMain.on('install-update', () => { quitting = true; autoUpdater.quitAndInstall(); });
ipcMain.on('back', (e) => { const s = bySender(e.sender); if (s) { const h = s.view.webContents.navigationHistory; if (h.canGoBack()) h.goBack(); } });
ipcMain.on('forward', (e) => { const s = bySender(e.sender); if (s) { const h = s.view.webContents.navigationHistory; if (h.canGoForward()) h.goForward(); } });
ipcMain.handle('check-update', async () => {
  if (!app.isPackaged) return 'Update check only works in the installed app.';
  try {
    const r = await autoUpdater.checkForUpdates();
    const v = r && r.updateInfo && r.updateInfo.version;
    if (updateVersion) return 'Update ' + updateVersion + ' is ready: click "Update ready: Restart".';
    if (v && v !== app.getVersion()) return 'Found version ' + v + ', downloading in the background...';
    return 'You are up to date (v' + app.getVersion() + ').';
  } catch (e) { return 'Update check failed: ' + String((e && e.message) || e).slice(0, 160); }
});
ipcMain.handle('app-version', () => app.getVersion());
ipcMain.on('reload', (e) => { const s = bySender(e.sender); if (s) s.view.webContents.reload(); });
ipcMain.on('new-session', () => { const s = createSession(); if (!s) { const p = primary(); if (p) p.win.webContents.send('toast', 'Maximum ' + MAX_SESSIONS + ' windows open.'); } });
ipcMain.on('sign-out', async (e) => {
  const s = bySender(e.sender); if (!s) return;
  await session.fromPartition(s.partition).clearStorageData({ storages: ['cookies', 'localstorage', 'sessionstorage', 'indexdb', 'cachestorage', 'serviceworkers'] });
  sessions.forEach(x => openApp(x, 'dir')); // shared sign-in: every window goes back to the sign-in page
});
ipcMain.on('forget-passwords', (e) => {
  const s = bySender(e.sender); if (!s) return;
  const st = loadStore();
  for (const k of Object.keys(st.saved)) if (k.startsWith(s.partition + '|')) delete st.saved[k];
  for (const k of Object.keys(st.never)) if (k.startsWith(s.partition + '|')) delete st.never[k];
  saveStore();
  s.win.webContents.send('toast', 'Saved passwords were removed.');
});

// ---------- IPC from the pages (password capture / autofill) ----------
ipcMain.handle('pw-get', (e) => {
  const s = byView(e.sender); if (!s) return null;
  const url = e.sender.getURL(); if (!allowedHost(url)) return null;
  const c = loadStore().saved[ckey(s, originOf(url))];
  return c ? { user: c.user, pass: c.pass } : null;
});
ipcMain.on('pw-submit', (e, d) => {
  const s = byView(e.sender); if (!s || !d || !d.pass) return;
  const url = e.sender.getURL(); if (!allowedHost(url) || !safeStorage.isEncryptionAvailable()) return;
  s.pending = { origin: originOf(url), user: String(d.user || ''), pass: String(d.pass), t: Date.now() };
});
ipcMain.on('pw-state', (e, d) => {
  const s = byView(e.sender); if (!s || !s.pending) return;
  const p = s.pending;
  if (Date.now() - p.t > 60000) { s.pending = null; return; }
  if (d && d.has) return;               // password field still on screen: login not finished (or failed)
  s.pending = null;                     // field is gone: the login went through
  const st = loadStore(), k = ckey(s, p.origin), prev = st.saved[k];
  if (st.never[k]) return;
  if (prev && prev.user === p.user && prev.pass === p.pass) return;
  s.prompt = p;
  s.win.webContents.send('save-prompt', { user: p.user, host: new URL(p.origin).host, update: !!prev });
});
ipcMain.on('cred-save', (e) => {
  const s = byShell(e.sender); if (!s || !s.prompt) return;
  const p = s.prompt; s.prompt = null;
  loadStore().saved[ckey(s, p.origin)] = { user: p.user, pass: p.pass };
  saveStore();
});
ipcMain.on('cred-never', (e) => {
  const s = byShell(e.sender); if (!s || !s.prompt) return;
  const p = s.prompt; s.prompt = null;
  loadStore().never[ckey(s, p.origin)] = true; saveStore();
});
ipcMain.on('cred-dismiss', (e) => { const s = byShell(e.sender); if (s) s.prompt = null; });

// ---------- single instance + bpoapps:// links ----------
if (!app.requestSingleInstanceLock()) { app.quit(); }
else {
  app.on('second-instance', (_e, argv) => {
    const link = argv.find(a => a.startsWith('bpoapps://'));
    const p = primary(); if (p) { if (p.win.isMinimized()) p.win.restore(); p.win.show(); p.win.focus(); }
    if (link) handleDeepLink(link);
  });
  app.on('open-url', (e, link) => { e.preventDefault(); handleDeepLink(link); }); // macOS
  if (process.defaultApp) { app.setAsDefaultProtocolClient('bpoapps', process.execPath, [path.resolve(process.argv[1])]); }
  else { app.setAsDefaultProtocolClient('bpoapps'); }

  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    createSession();
    try {
      tray = new Tray(nativeImage.createEmpty());
      tray.setToolTip('BPO Suite');
      tray.setContextMenu(Menu.buildFromTemplate([
        { label: 'Open BPO Suite', click: () => { const p = primary(); if (p) { p.win.show(); p.win.focus(); } } },
        { label: 'New window', click: () => createSession() },
        { label: 'Quit', click: () => { quitting = true; app.quit(); } },
      ]));
      tray.on('click', () => { const p = primary(); if (p) { p.win.show(); p.win.focus(); } });
    } catch { tray = null; }
    setupAutoUpdate();
    const link = process.argv.find(a => a.startsWith('bpoapps://'));
    if (link) { const p = primary(); p.win.webContents.once('did-finish-load', () => handleDeepLink(link)); }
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
  autoUpdater.on('update-downloaded', (info) => { updateVersion = info.version; sessions.forEach(s => s.win.webContents.send('update-ready', info.version)); });
  autoUpdater.on('error', () => {}); // silent in the background; the Check for updates button shows errors
  const check = () => autoUpdater.checkForUpdates().catch(() => {});
  setTimeout(check, 15000);
  setInterval(check, 4 * 60 * 60 * 1000);
}
