'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('loaderSetup', {
  getState: () => ipcRenderer.invoke('setup:state'),
  chooseWorkdir: () => ipcRenderer.invoke('setup:choose-workdir'),
  autoInstall: () => ipcRenderer.invoke('setup:auto-install'),
  launchConfigured: () => ipcRenderer.invoke('setup:launch-configured'),
  openDocs: () => ipcRenderer.invoke('setup:open-docs'),
  quit: () => ipcRenderer.invoke('setup:quit'),
  onProgress: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('setup:progress', listener);
    return () => ipcRenderer.removeListener('setup:progress', listener);
  }
});
