'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const invoke = (ch) => (...a) => ipcRenderer.invoke(ch, ...a);
contextBridge.exposeInMainWorld('reelix', {
  init: invoke('init'),
  saveSettings: invoke('save-settings'),
  resetSettings: invoke('reset-settings'),
  pickFolder: invoke('pick-folder'),
  pickImage: invoke('pick-image'),
  openPath: invoke('open-path'),
  showInFolder: invoke('show-in-folder'),
  trash: invoke('trash'),
  copyImage: invoke('copy-image'),
  screenshot: invoke('screenshot'),
  recStart: invoke('rec-start'),
  recPause: invoke('rec-pause'),
  recStop: invoke('rec-stop'),
  recent: invoke('recent'),
  disk: invoke('disk'),
  updateCheck: invoke('update-check'),
  updateDownload: invoke('update-download'),
  updateInstall: invoke('update-install'),
  openExternal: invoke('open-external'),
  audioChunk: (buf) => ipcRenderer.send('audio-chunk', buf),
  audioClosed: () => ipcRenderer.send('audio-closed'),
  win: (a) => ipcRenderer.send('win', a),
  hud: (a) => ipcRenderer.send('hud', a),
  regionDone: (rect) => ipcRenderer.send('region-done', rect),
  theme: invoke('theme'),
  licenseStatus: invoke('license-status'),
  activate: invoke('license-activate'),
  deactivate: invoke('license-deactivate'),
  listWindows: invoke('list-windows'),
  listWebcams: invoke('list-webcams'),
  replaySave: invoke('replay-save'),
  replayStatus: invoke('replay-status'),
  trim: invoke('trim'),
  gif: invoke('gif'),
  saveEdited: invoke('save-edited'),
  hotkeysSuspend: (on) => ipcRenderer.send('hotkeys-suspend', on),
  padAction: (a) => ipcRenderer.send('pad-action', a),
  padInput: (d) => ipcRenderer.send('pad-input', d),
  on: (ch, fn) => {
    const allowed = ['captured', 'toast', 'rec-state', 'rec-tick', 'update', 'encoders', 'log', 'win-state', 'audio-stop',
      'theme', 'pad-config', 'pad-input', 'replay-state', 'need-activation'];
    if (allowed.includes(ch)) ipcRenderer.on(ch, (_e, d) => fn(d));
  }
});
