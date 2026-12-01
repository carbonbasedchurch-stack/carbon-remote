// Live screen updates: new versions of the app's screens (src/renderer + assets) are downloaded straight from the
// published release and used the next time a window opens — no installer, works on Windows AND Mac.
// Only used when the new screens were built for this same app core (UI_API), and every file must match the
// SHA-256 listed in the release's ui-manifest.json. If the new screens fail to start, the built-in ones are used again.
const { app, net } = require('electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const REPO = 'carbonbasedchurch-stack/carbon-remote';
const newer = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };
const SAFE = /^(src\/renderer|assets)\/[A-Za-z0-9._-]+$/;

class LiveUI {
  constructor({ version, uiApi, builtIn, log = () => {} }) {
    this.version = version; this.uiApi = uiApi; this.builtIn = builtIn; this.log = log;
    this.root = path.join(app.getPath('userData'), 'ui');
    this.statePath = path.join(this.root, 'current.json');
    this.busy = false;
  }
  readState() { try { return JSON.parse(fs.readFileSync(this.statePath, 'utf8')); } catch (_) { return {}; } }
  writeState(s) { fs.mkdirSync(this.root, { recursive: true }); fs.writeFileSync(this.statePath, JSON.stringify(s)); }
  // which screens to use right now
  active() {
    const s = this.readState();
    if (s.version && s.uiApi === this.uiApi && newer(s.version, this.version) && s.version !== s.bad) {
      const dir = path.join(this.root, 'v' + s.version);
      if (fs.existsSync(path.join(dir, 'src', 'renderer', 'index.html'))) return { dir: path.join(dir, 'src', 'renderer'), version: s.version };
    }
    return { dir: this.builtIn, version: null };
  }
  markBad(version) { const s = this.readState(); s.bad = version; this.writeState(s); this.log('[liveui] screens', version, 'failed to start; using built-in screens'); }

  async check(latest) {
    if (this.busy || !latest) return false;
    const s = this.readState();
    if (!newer(latest, this.version) || (s.version === latest && s.version !== s.bad) || s.bad === latest) return false;
    this.busy = true;
    try {
      const base = (process.env.CR_UI_BASE || `https://raw.githubusercontent.com/${REPO}`) + `/v${latest}/app/`;
      const r = await net.fetch(base + 'src/renderer/ui-manifest.json', { cache: 'no-store' });
      if (!r.ok) return false;
      const man = await r.json();
      if (man.uiApi !== this.uiApi) { this.log('[liveui]', latest, 'needs a newer app core (uiApi', man.uiApi, ') — full update required'); return false; }
      const dir = path.join(this.root, 'v' + latest), tmp = dir + '.part';
      fs.rmSync(tmp, { recursive: true, force: true });
      for (const [rel, sha] of Object.entries(man.files || {})) {
        if (!SAFE.test(rel)) throw new Error('bad path ' + rel);
        const fr = await net.fetch(base + rel, { cache: 'no-store' });
        if (!fr.ok) throw new Error('download failed ' + rel);
        const buf = Buffer.from(await fr.arrayBuffer());
        if (crypto.createHash('sha256').update(buf).digest('hex') !== sha) throw new Error('checksum mismatch ' + rel);
        const out = path.join(tmp, rel); fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, buf);
      }
      if (!fs.existsSync(path.join(tmp, 'src', 'renderer', 'index.html'))) throw new Error('incomplete screens');
      fs.rmSync(dir, { recursive: true, force: true }); fs.renameSync(tmp, dir);
      this.writeState({ version: latest, uiApi: man.uiApi, at: Date.now() });
      for (const f of fs.readdirSync(this.root)) if (/^v\d/.test(f) && f !== 'v' + latest) fs.rmSync(path.join(this.root, f), { recursive: true, force: true });
      this.log('[liveui] new screens ready', latest, Object.keys(man.files).length, 'files');
      return true;
    } catch (e) { this.log('[liveui] failed', e.message); return false; }
    finally { this.busy = false; }
  }
}
module.exports = LiveUI;
