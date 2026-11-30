// Local, per-computer settings. Secrets (device key, sign-in token, unattended key) are encrypted
// with the operating system's credential protection (Windows DPAPI via Electron safeStorage) when available.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { safeStorage } = require('electron');

const DEFAULTS = {
  serverUrl: 'https://carbon-remote-server.onrender.com',
  deviceId: null,
  deviceName: null,
  user: null,
  settings: {
    unattended: false,          // explicit owner opt-in
    allowMyAccount: false,      // auto-accept my own account's computers (only when unattended is on)
    allowFileTransfer: true,
    allowControl: true,
    syncClipboard: true,
    startWithWindows: true,
    rotateCodeAfterSession: true,
    autoUpdate: true,
  },
  trusted: [],     // [{ deviceId, name, addedAt }]
  recent: [],      // operator: [{ deviceId, name, lastConnected }]
  history: [],     // [{ id, role, peerId, peerName, peerUser, start, end, reason, mode }]
  secrets: {},     // encrypted blobs
};

class Config {
  constructor(dir) {
    this.file = path.join(dir, 'config.json');
    let data = {};
    try { data = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch (_) {}
    this.data = { ...DEFAULTS, ...data, settings: { ...DEFAULTS.settings, ...(data.settings || {}) } };
    if (process.env.CR_SERVER) this.data.serverUrl = process.env.CR_SERVER;
    if (!this.getSecret('deviceSecret')) this.setSecret('deviceSecret', crypto.randomBytes(32).toString('hex'));
  }
  get(k) { return this.data[k]; }
  set(k, v) { this.data[k] = v; this.save(); }
  setSetting(k, v) { this.data.settings[k] = v; this.save(); }
  save() {
    clearTimeout(this._t);
    this._t = setTimeout(() => {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file + '.tmp', JSON.stringify(this.data, null, 1));
      fs.renameSync(this.file + '.tmp', this.file);
    }, 100);
  }
  setSecret(k, v) {
    if (v == null) { delete this.data.secrets[k]; return this.save(); }
    const enc = safeStorage.isEncryptionAvailable();
    this.data.secrets[k] = enc ? { e: 1, v: safeStorage.encryptString(v).toString('base64') } : { e: 0, v };
    this.save();
  }
  getSecret(k) {
    const s = this.data.secrets[k]; if (!s) return null;
    try { return s.e ? safeStorage.decryptString(Buffer.from(s.v, 'base64')) : s.v; } catch (_) { return null; }
  }
  addHistory(entry) {
    const h = this.data.history.filter(x => x.id !== entry.id); h.unshift(entry);
    this.data.history = h.slice(0, 300); this.save();
  }
  updateHistory(id, fields) { const e = this.data.history.find(x => x.id === id); if (e) { Object.assign(e, fields); this.save(); } }
  addRecent(deviceId, name) {
    const r = this.data.recent.filter(x => x.deviceId !== deviceId);
    r.unshift({ deviceId, name, lastConnected: new Date().toISOString() });
    this.data.recent = r.slice(0, 20); this.save();
  }
}
module.exports = Config;
