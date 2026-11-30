const { contextBridge, ipcRenderer, webUtils } = require('electron');
const listeners = {};
ipcRenderer.on('cr-event', (_, ev, data) => (listeners[ev] || []).forEach(cb => { try { cb(data); } catch (e) { console.error(e); } }));
contextBridge.exposeInMainWorld('cr', {
  call: (name, payload) => ipcRenderer.invoke('cr', name, payload),
  input: events => ipcRenderer.send('cr-input', events),
  pathForFile: f => { try { return webUtils.getPathForFile(f); } catch (_) { return null; } },
  on: (ev, cb) => { (listeners[ev] = listeners[ev] || []).push(cb); },
});
