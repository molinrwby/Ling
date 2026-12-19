'use strict';
const { contextBridge, ipcRenderer } = require('electron');
if (process.isMainFrame) {
  contextBridge.exposeInMainWorld('lingCloud', { info: () => ipcRenderer.invoke('ling:bookroom-cloud-info') });
  contextBridge.exposeInMainWorld('lingBookroom', {
    getAddress: () => ipcRenderer.invoke('ling:bookroom-address'),
    connect: (address, autoConnect) => ipcRenderer.invoke('ling:bookroom-connect', address, autoConnect),
    disableAutoConnect: () => ipcRenderer.invoke('ling:bookroom-disable-auto')
  });
  contextBridge.exposeInMainWorld('lingMusic', {
    getVolume: () => ipcRenderer.invoke('ling:music-volume-read'),
    setVolume: (percent, remember) => ipcRenderer.invoke('ling:music-volume', percent, remember)
  });
}
