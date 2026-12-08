const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('suite', {
  openApp: (id) => ipcRenderer.send('open-app', id),
  reload: () => ipcRenderer.send('reload'),
  installUpdate: () => ipcRenderer.send('install-update'),
  back: () => ipcRenderer.send('back'),
  forward: () => ipcRenderer.send('forward'),
  signOut: () => ipcRenderer.send('sign-out'),
  on: (ch, cb) => ipcRenderer.on(ch, (_e, data) => cb(data)),
});
