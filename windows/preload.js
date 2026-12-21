'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const invoke = (channel, ...args) => ipcRenderer.invoke('ebaatli:' + channel, ...args);

contextBridge.exposeInMainWorld('ebaatli', {
  getState: () => invoke('getState'),
  setReceive: (on) => invoke('setReceive', on === true || on === 'true'),
  setName: (name) => invoke('setName', name),
  setPin: (on) => invoke('setPin', on === true || on === 'true'),
  pickAndSend: (deviceId) => invoke('pickAndSend', deviceId),
  pickFolderAndSend: (deviceId) => invoke('pickFolderAndSend', deviceId),
  answer: (session, accept) => invoke('answer', session, accept === true || accept === 'true'),
  cancel: (id) => invoke('cancel', id),
  openItem: (idx) => invoke('openItem', idx),
  openFolder: () => invoke('openFolder'),
  addDevice: (ip) => invoke('addDevice', ip)
});

ipcRenderer.on('ebaatli:event', (_e, payload) => {
  if (typeof window.__ebaatliEvent === 'function') window.__ebaatliEvent(payload);
});
