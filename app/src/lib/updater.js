// Automatic updates from the public GitHub releases (carbonbasedchurch-stack/carbon-remote).
// Windows: downloads the new installer in the background, checks it, then installs silently and restarts.
// Mac: downloads the new disk image, checks it, copies the new app out of it, then swaps the app and restarts.
//      (If the app runs from somewhere it can't replace, such as the disk image itself, it offers a download button.)
const { app, net, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn, execFileSync } = require('child_process');
const { EventEmitter } = require('events');

const REPO = 'carbonbasedchurch-stack/carbon-remote';
const ASSET = { win32: 'CarbonRemote-Setup.exe', darwin: 'CarbonRemote-Mac.dmg' };
const newer = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };

class Updater extends EventEmitter {
  constructor(current, log = () => {}) {
    super();
    this.current = current; this.log = log;
    this.platform = process.env.CR_UPDATE_PLATFORM || process.platform;
    this.state = { status: 'idle', current, version: null, progress: 0, error: null, checkedAt: null };
    this.file = null;
  }
  set(p) { Object.assign(this.state, p); this.emit('state', { ...this.state }); }
  // Mac: the .app this is running from, if it can be replaced in place
  macBundle() {
    const b = path.resolve(app.getPath('exe'), '..', '..', '..');
    if (!b.endsWith('.app') || b.includes('/AppTranslocation/') || b.startsWith('/Volumes/')) return null;
    try { fs.accessSync(path.dirname(b), fs.constants.W_OK); fs.accessSync(b, fs.constants.W_OK); return b; } catch (_) { return null; }
  }
  supported() { return !!ASSET[this.platform] && (app.isPackaged || !!process.env.CR_UPDATE_TEST); }

  latestVersion() {
    // the /releases/latest page redirects to /releases/tag/vX.Y.Z (no API rate limits)
    return new Promise((resolve, reject) => {
      const req = net.request({ url: `https://github.com/${REPO}/releases/latest`, method: 'HEAD', redirect: 'manual' });
      req.setHeader('User-Agent', 'CarbonRemote/' + this.current);
      const t = setTimeout(() => { req.abort(); reject(new Error('Timed out.')); }, 20000);
      req.on('redirect', (status, method, url) => {
        clearTimeout(t); req.abort();
        const m = /\/tag\/v?(\d+\.\d+\.\d+)/.exec(url || '');
        m ? resolve(m[1]) : reject(new Error('Could not read the latest version.'));
      });
      req.on('response', () => { clearTimeout(t); reject(new Error('Could not read the latest version.')); });
      req.on('error', e => { clearTimeout(t); reject(e); });
      req.end();
    });
  }
  async expectedDigest(version) {
    try {
      const r = await net.fetch(`https://api.github.com/repos/${REPO}/releases/tags/v${version}`, { headers: { 'User-Agent': 'CarbonRemote', Accept: 'application/vnd.github+json' } });
      if (!r.ok) return null;
      const j = await r.json();
      const a = (j.assets || []).find(x => x.name === ASSET[this.platform]);
      return a && a.digest && a.digest.startsWith('sha256:') ? a.digest.slice(7) : null;
    } catch (_) { return null; }
  }

  async check({ auto = true } = {}) {
    if (!this.supported()) return this.state;
    if (['downloading', 'installing'].includes(this.state.status)) return this.state;
    if (this.state.status === 'ready') return this.state;
    try {
      this.set({ status: 'checking', error: null });
      const v = await this.latestVersion();
      this.set({ checkedAt: Date.now() });
      if (!newer(v, this.current)) { this.set({ status: 'latest', version: v }); return this.state; }
      this.log('[update] new version', v);
      if (this.platform === 'darwin' && !this.macBundle()) { this.set({ status: 'available', version: v }); return this.state; }
      this.set({ status: 'available', version: v });
      if (auto) await this.download(v);
    } catch (e) { this.log('[update] check failed', e.message); this.set({ status: 'error', error: e.message }); }
    return this.state;
  }

  async download(v) {
    const dir = path.join(app.getPath('temp'), 'carbon-remote-update');
    fs.mkdirSync(dir, { recursive: true });
    const mac = this.platform === 'darwin';
    const file = path.join(dir, mac ? `CarbonRemote-${v}.dmg` : `CarbonRemote-Setup-${v}.exe`);
    this.set({ status: 'downloading', version: v, progress: 0 });
    const r = await net.fetch(`https://github.com/${REPO}/releases/download/v${v}/${ASSET[this.platform]}`);
    if (!r.ok) throw new Error('Download failed (' + r.status + ')');
    const total = +r.headers.get('content-length') || 0;
    const hash = crypto.createHash('sha256');
    const out = fs.createWriteStream(file + '.part');
    let got = 0, lastPct = -1;
    const reader = r.body.getReader();
    for (;;) {
      const { done, value } = await reader.read(); if (done) break;
      const buf = Buffer.from(value); hash.update(buf); got += buf.length;
      if (!out.write(buf)) await new Promise(res => out.once('drain', res));
      const pct = total ? Math.floor(got / total * 100) : 0;
      if (pct !== lastPct) { lastPct = pct; this.set({ progress: pct }); }
    }
    await new Promise((res, rej) => out.end(err => err ? rej(err) : res()));
    if (total && got !== total) throw new Error('The download was incomplete.');
    const want = await this.expectedDigest(v), have = hash.digest('hex');
    if (want && want !== have) { fs.rmSync(file + '.part', { force: true }); throw new Error('The downloaded update did not pass the safety check.'); }
    if (got < 5e6) throw new Error('The downloaded update looks wrong.');
    fs.renameSync(file + '.part', file);
    // tidy older downloads
    for (const f of fs.readdirSync(dir)) if (f !== path.basename(file)) fs.rmSync(path.join(dir, f), { force: true, recursive: true });
    this.file = mac ? this.macStage(file, dir) : file;
    this.log('[update] downloaded', v, got, 'bytes', want ? 'sha256 verified' : 'no digest published');
    this.set({ status: 'ready', progress: 100 });
  }

  // Mac: copy the new app out of the disk image, ready to swap in
  macStage(dmg, dir) {
    const mnt = path.join(dir, 'mnt'), staged = path.join(dir, 'Carbon Remote.app');
    fs.rmSync(staged, { recursive: true, force: true }); fs.mkdirSync(mnt, { recursive: true });
    execFileSync('hdiutil', ['attach', dmg, '-nobrowse', '-noautoopen', '-readonly', '-mountpoint', mnt], { timeout: 120000 });
    try { execFileSync('ditto', [path.join(mnt, 'Carbon Remote.app'), staged], { timeout: 300000 }); }
    finally { try { execFileSync('hdiutil', ['detach', mnt, '-force'], { timeout: 60000 }); } catch (_) {} }
    try { execFileSync('xattr', ['-dr', 'com.apple.quarantine', staged]); } catch (_) {}
    if (!fs.existsSync(path.join(staged, 'Contents', 'MacOS', 'Carbon Remote'))) throw new Error('The downloaded update looks wrong.');
    return staged;
  }

  // Windows: run the installer silently; it replaces the app and starts it again (--force-run).
  install() {
    const bundle = this.platform === 'darwin' && this.macBundle();
    if (this.platform === 'darwin' && (!bundle || this.state.status !== 'ready' || !this.file || !fs.existsSync(this.file))) {
      shell.openExternal(`https://github.com/${REPO}/releases/latest/download/${ASSET.darwin}`); return false;
    }
    if (this.state.status !== 'ready' || !this.file || !fs.existsSync(this.file)) return false;
    this.set({ status: 'installing' });
    if (bundle) {
      // after this app quits: swap in the new app (put the old one back if anything fails), then open it again
      const sh = `case "$2" in /*.app) ;; *) exit 1 ;; esac
case "$3" in /*.app) ;; *) exit 1 ;; esac
while kill -0 "$1" 2>/dev/null; do sleep 0.5; done
rm -rf "$2.old"
if mv "$2" "$2.old" && mv "$3" "$2"; then rm -rf "$2.old"; elif [ -d "$2.old" ] && [ ! -d "$2" ]; then mv "$2.old" "$2"; fi
open "$2" --args --updated`;
      spawn('/bin/bash', ['-c', sh, 'cr-update', String(process.pid), bundle, this.file], { detached: true, stdio: 'ignore' }).unref();
      return true;
    }
    spawn(this.file, ['/S', '--updated', '--force-run'], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    return true;
  }
}
module.exports = Updater;
