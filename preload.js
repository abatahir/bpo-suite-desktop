const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('suite', {
  openApp: (id) => ipcRenderer.send('open-app', id),
  reload: () => ipcRenderer.send('reload'),
  installUpdate: () => ipcRenderer.send('install-update'),
  back: () => ipcRenderer.send('back'),
  forward: () => ipcRenderer.send('forward'),
  newSession: () => ipcRenderer.send('new-session'),
  forgetPasswords: () => ipcRenderer.send('forget-passwords'),
  credSave: () => ipcRenderer.send('cred-save'),
  credNever: () => ipcRenderer.send('cred-never'),
  credDismiss: () => ipcRenderer.send('cred-dismiss'),
  checkUpdate: () => ipcRenderer.invoke('check-update'),
  version: () => ipcRenderer.invoke('app-version'),
  signOut: () => ipcRenderer.send('sign-out'),
  on: (ch, cb) => ipcRenderer.on(ch, (_e, data) => cb(data)),
});
