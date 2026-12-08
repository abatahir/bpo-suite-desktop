const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('suite', {
  openApp: (id) => ipcRenderer.send('open-app', id),
  reload: () => ipcRenderer.send('reload'),
  installUpdate: () => ipcRenderer.send('install-update'),
  signOut: () => ipcRenderer.send('sign-out'),
  on: (ch, cb) => ipcRenderer.on(ch, (_e, data) => cb(data)),
});
