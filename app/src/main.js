// Carbon Remote — Electron main process
const { app, BrowserWindow, ipcMain, Tray, Menu, nativeImage, desktopCapturer, screen, clipboard, dialog,
  Notification, shell, powerSaveBlocker, nativeTheme, session: electronSession } = require('electron');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

// ---- profile support (lets two copies run on one machine for testing: --profile=b) ----
const profileArg = process.argv.find(a => a.startsWith('--profile='));
if (profileArg) app.setPath('userData', path.join(app.getPath('appData'), 'Carbon Remote Profiles', profileArg.split('=')[1]));
if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }

const Config = require('./lib/config');
const Signaling = require('./lib/signaling');
const createInput = require('./lib/input');
const fsops = require('./lib/fsops');
const Updater = require('./lib/updater');
const LiveUI = require('./lib/liveui');
// Bump UI_API whenever the screens start using something new from this main process (new IPC calls, events,
// preload changes). Live screen updates are only delivered to apps with the same UI_API.
const UI_API = 1; // screens stay compatible with 1.4.4 cores (host:pickSource / fastInput are optional)

const VERSION = require('../package.json').version;
const ASSETS = path.join(__dirname, '..', 'assets');
const RENDERER = path.join(__dirname, 'renderer');
const startHidden = process.argv.includes('--hidden');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('force-fieldtrials', 'WebRTC-Video-DiscardPacketsWithUnknownSsrc/Enabled/');

let cfg, sig, input, tray, mainWin = null, quitting = false, updater = null, liveui = null, uiOkPending = null;
const R = () => (liveui ? liveui.active().dir : RENDERER);
let accessCode = null, badCodeCount = 0;
const sessions = new Map();       // sessionId -> session
const pendingConnects = new Map(); // requestId -> { resolve, timer, deviceId, name }
const incoming = new Map();        // requestId -> { msg, win, timer }
const resumeTokens = new Map();    // token -> { operatorId, sessionId, expires }
const lookups = new Map();
const helpReqs = new Map();         // reqId -> resolve (help-create / help-redeem / help-accept)
const helpGrants = new Map();       // grant -> { helperId, expires }   (host side: person who asked for help said Allow)
let helpInvite = null;              // helper side: { code, link, expires }
let pendingHelpCode = null;         // code from a carbon-remote://help/123456 link, waiting for the UI
let serverOnline = false, ownerInfo = null, iceServers = [{ urls: ['stun:stun.l.google.com:19302'] }];

// ---------------- helpers ----------------
const hmac = (key, msg) => crypto.createHmac('sha256', key).update(msg).digest('hex');
const normCode = c => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const pwKeyFor = (password, deviceId) => crypto.pbkdf2Sync(String(password), 'carbon-remote:' + deviceId, 120000, 32, 'sha256').toString('hex');
function safeEq(a, b) { a = Buffer.from(String(a || '')); b = Buffer.from(String(b || '')); return a.length === b.length && a.length > 0 && crypto.timingSafeEqual(a, b); }
function newAccessCode() {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let s = ''; for (let i = 0; i < 6; i++) s += alphabet[crypto.randomInt(alphabet.length)];
  accessCode = s; badCodeCount = 0; pushState();
}
function emit(win, ev, data) { if (win && !win.isDestroyed()) win.webContents.send('cr-event', ev, data); }
function pushState() { emit(mainWin, 'state', getState()); }
function icon(name) { return nativeImage.createFromPath(path.join(ASSETS, name)); }
function deviceName() { return cfg.get('deviceName') || os.hostname(); }
function hostSession() { return [...sessions.values()].find(s => s.role === 'host'); }

function getState() {
  return {
    version: VERSION, platform: process.platform, deviceId: cfg.get('deviceId'), deviceName: deviceName(), online: serverOnline,
    serverUrl: cfg.get('serverUrl'), user: cfg.get('user'), accessCode, settings: cfg.get('settings'),
    hasUnattendedPassword: !!cfg.getSecret('unattendedKey'),
    trusted: cfg.get('trusted'), recent: cfg.get('recent'),
    activeSessions: [...sessions.values()].map(s => ({ id: s.id, role: s.role, peer: s.peer, start: s.start })),
    update: updater ? updater.state : null, uiVersion: liveui ? liveui.active().version : null,
    test: !!process.env.CR_TEST, helpInvite, pendingHelpCode, theme: cfg.get('theme') || 'system', welcomed: !!cfg.get('welcomed'),
  };
}

// ---------------- server connection ----------------
function startSignaling() {
  sig = new Signaling(() => ({
    serverUrl: cfg.get('serverUrl'),
    msg: { deviceId: cfg.get('deviceId'), secret: cfg.getSecret('deviceSecret'), name: deviceName(),
      platform: process.platform, version: VERSION, token: cfg.getSecret('token') },
  }));
  sig.on('status', on => { serverOnline = on; pushState(); updateTray(); });
  sig.on('message', onServerMessage);
  sig.connect();
}

function onServerMessage(m) {
  switch (m.type) {
    case 'welcome':
      if (cfg.get('deviceId') !== m.deviceId) cfg.set('deviceId', m.deviceId);
      if (!cfg.get('deviceName')) cfg.set('deviceName', m.name);
      if (m.iceServers) iceServers = m.iceServers;
      ownerInfo = m.owner;
      if (cfg.get('user') && !m.owner) { cfg.set('user', null); cfg.setSecret('token', null); }
      pushState(); updateTray(); break;
    case 'error':
      if (m.error === 'device-auth-failed') { cfg.set('deviceId', null); sig.reconnectNow(); }
      break;
    case 'replaced': sig.stopped = true; dialog.showErrorBox('Carbon Remote', 'Carbon Remote was opened somewhere else with this same identity, so this copy went offline.'); break;
    case 'renamed': cfg.set('deviceName', m.name); pushState(); break;
    case 'unlinked': cfg.set('user', null); cfg.setSecret('token', null); pushState(); break;
    case 'devices-changed': emit(mainWin, 'devices-changed'); break;
    case 'link-result': emit(mainWin, 'devices-changed'); break;
    case 'help-created': case 'help-redeem-result': case 'help-accept-result': {
      const r = helpReqs.get(m.reqId); if (r) { helpReqs.delete(m.reqId); r(m); } break;
    }
    case 'help-incoming': onHelpIncoming(m); break;
    case 'lookup-result': { const r = lookups.get(m.reqId); if (r) { lookups.delete(m.reqId); r(m); } break; }
    case 'connect-request': handleIncomingRequest(m); break;
    case 'connect-cancel': { const r = incoming.get(m.requestId); if (r) { clearTimeout(r.timer); incoming.delete(m.requestId); if (r.win && !r.win.isDestroyed()) r.win.close(); } break; }
    case 'connect-result': {
      const p = pendingConnects.get(m.requestId); if (!p) break;
      pendingConnects.delete(m.requestId); clearTimeout(p.timer);
      p.resolve(m); break;
    }
    case 'session-start': startHostSession(m); break;
    case 'signal': {
      const s = sessions.get(m.sessionId); if (!s) break;
      if (s.ready) emit(s.win, 'signal', m.data); else s.queue.push(m.data);
      break;
    }
    case 'session-ended': {
      const s = sessions.get(m.sessionId); if (!s) break;
      finishSession(s, m.reason, false);
      break;
    }
  }
}

// ---------------- HOST: incoming requests ----------------
function handleIncomingRequest(m) {
  const respond = (accepted, reason, extra = {}) => sig.send({ type: 'connect-response', requestId: m.requestId, accepted, reason, ...extra });
  const from = m.from || {};
  const settings = cfg.get('settings');
  const accept = (auto, trust) => {
    if (trust && !cfg.get('trusted').some(t => t.deviceId === from.deviceId)) {
      cfg.set('trusted', [...cfg.get('trusted'), { deviceId: from.deviceId, name: from.name, user: from.user, addedAt: new Date().toISOString() }]);
    }
    const token = crypto.randomBytes(24).toString('hex');
    resumeTokens.set(token, { operatorId: from.deviceId, sessionId: null, expires: Infinity, requestId: m.requestId, auto });
    respond(true, null, { resumeToken: token });
  };

  if (process.platform === 'darwin') return respond(false, 'unsupported');
  const current = hostSession();
  if (current) {
    // the same operator reconnecting with its resume token replaces its own (broken) session
    if (m.resumeToken && current.resumeToken === m.resumeToken && current.peer.deviceId === from.deviceId) finishSession(current, 'reconnect', true);
    else return respond(false, 'busy');
  }
  // 0. Quick Help Link: the person here already clicked Allow for this helper
  if (m.helpGrant) {
    const g = helpGrants.get(m.helpGrant);
    helpGrants.delete(m.helpGrant);
    if (g && g.helperId === from.deviceId && g.expires > Date.now()) return accept(false);
    return respond(false, 'declined');
  }
  // 1. resuming an interrupted session
  if (m.resumeToken) {
    const t = resumeTokens.get(m.resumeToken);
    if (t && t.operatorId === from.deviceId && t.expires > Date.now()) { resumeTokens.delete(m.resumeToken); return accept(true); }
  }
  // 2. unattended password
  if (m.passwordProof) {
    const key = cfg.getSecret('unattendedKey');
    if (!settings.unattended || !key) return respond(false, 'disabled');
    if (safeEq(hmac(key, m.requestId + ':' + from.deviceId), m.passwordProof)) return accept(true);
    return respond(false, 'bad-password');
  }
  // 3. unattended trusted / same-account computers
  if (settings.unattended && cfg.getSecret('unattendedKey') &&
    (cfg.get('trusted').some(t => t.deviceId === from.deviceId) || (settings.allowMyAccount && m.sameAccount))) return accept(true);
  // 4. one-time access code -> ask the person at this computer
  if (m.codeProof) {
    if (!safeEq(hmac(accessCode, m.requestId + ':' + from.deviceId), m.codeProof)) {
      if (++badCodeCount >= 3) newAccessCode();
      return respond(false, 'bad-code');
    }
  } else if (!m.sameAccount) return respond(false, 'need-code');

  // Ask for permission
  const win = new BrowserWindow({ width: 480, height: 330, resizable: false, frame: false, alwaysOnTop: true, show: false,
    skipTaskbar: false, title: 'Connection Request', icon: icon('icon.png'), backgroundColor: '#14112b',
    webPreferences: { preload: path.join(__dirname, 'preload.js') } });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.loadFile(path.join(R(), 'accept.html'), { query: { id: m.requestId } });
  win.once('ready-to-show', () => { win.show(); win.focus(); win.flashFrame(true); });
  const timer = setTimeout(() => { if (incoming.has(m.requestId)) { incoming.delete(m.requestId); respond(false, 'timeout'); if (!win.isDestroyed()) win.close(); } }, 30000);
  incoming.set(m.requestId, { msg: m, win, timer, decide: (ok, trust) => { ok ? accept(false, trust) : respond(false, 'declined'); } });
  win.on('closed', () => { const r = incoming.get(m.requestId); if (r) { clearTimeout(r.timer); incoming.delete(m.requestId); respond(false, 'declined'); } });
  if (Notification.isSupported()) new Notification({ title: 'Carbon Remote', body: `${from.user || from.name} wants to connect to this computer.` }).show();
}

async function captureSources() {
  const displays = screen.getAllDisplays();
  const primary = screen.getPrimaryDisplay();
  const srcs = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
  return srcs.map((s, i) => {
    const d = displays.find(x => String(x.id) === String(s.display_id)) || displays[i] || primary;
    return { sourceId: s.id, displayId: d.id, name: `Screen ${i + 1}${d.id === primary.id ? ' (Main)' : ''}`,
      bounds: d.bounds, scaleFactor: d.scaleFactor, width: Math.round(d.bounds.width * d.scaleFactor),
      height: Math.round(d.bounds.height * d.scaleFactor), primary: d.id === primary.id };
  });
}

function startHostSession(m) {
  console.log('[session] host session start', m.sessionId, 'operator', m.peer && m.peer.deviceId);
  const tokenEntry = [...resumeTokens.entries()].find(([, t]) => t.requestId === m.requestId);
  if (tokenEntry) tokenEntry[1].sessionId = m.sessionId;
  const s = { id: m.sessionId, role: 'host', peer: m.peer, start: Date.now(), ready: false, queue: [], displayId: null,
    resumeToken: tokenEntry && tokenEntry[0], settings: { ...cfg.get('settings') } };
  sessions.set(s.id, s);
  input.start();
  s.psb = powerSaveBlocker.start('prevent-display-sleep');
  const wa = screen.getPrimaryDisplay().workArea;
  // bottom-right corner, above the taskbar: away from browser tabs, title bars and menus at the top of the screen
  const win = new BrowserWindow({ width: 560, height: 64, x: wa.x + wa.width - 560 - 12, y: wa.y + wa.height - 64 - 12,
    frame: false, resizable: false, alwaysOnTop: true, skipTaskbar: false, minimizable: false, maximizable: false, show: false,
    title: 'Carbon Remote — Remote Session Active', icon: icon('icon.png'), transparent: false, backgroundColor: '#14112b',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), backgroundThrottling: false } });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setVisibleOnAllWorkspaces(true);
  if (process.platform === 'win32') win.setContentProtection(true); // keep the banner out of the shared picture
  // Keep it a small bar. Windows could still maximize or snap this frameless window (a double-click on the bar, or
  // dragging it to a screen edge), and then the empty bar covered the whole screen and blocked the way.
  s.bannerSize = { width: 560, height: 64 };
  win.setFullScreenable(false);
  win.on('will-resize', e => e.preventDefault());
  const keepBannerSize = () => {
    if (win.isDestroyed()) return;
    if (win.isMaximized()) win.unmaximize();
    if (win.isFullScreen()) win.setFullScreen(false);
    const b = win.getBounds(), want = s.bannerSize;
    // Windows display scaling (125%, 150%) rounds sizes by a pixel or two: only act on a real change, or the bar
    // kept resizing itself over and over and flickered
    if (Math.abs(b.width - want.width) <= 12 && Math.abs(b.height - want.height) <= 12) return;
    if (s.bannerFixing) return;
    s.bannerFixing = true; setTimeout(() => { s.bannerFixing = false; }, 500);
    const wa = screen.getDisplayMatching(b).workArea;
    win.setResizable(true);
    win.setBounds({ x: wa.x + wa.width - want.width - 12, y: wa.y + wa.height - want.height - 12, width: want.width, height: want.height });
    win.setResizable(false);
  };
  win.on('maximize', () => setTimeout(keepBannerSize, 0));
  win.on('enter-full-screen', () => setTimeout(keepBannerSize, 0));
  win.on('resize', () => setTimeout(keepBannerSize, 0));
  win.loadFile(path.join(R(), 'banner.html'), { query: { session: s.id } });
  // show WITHOUT taking the keyboard: otherwise the controller's first keystrokes went into this (hidden) bar
  win.once('ready-to-show', () => { if (!win.isDestroyed()) win.showInactive(); });
  win.on('close', e => { if (sessions.has(s.id)) { e.preventDefault(); endSession(s.id, 'host-ended'); } });
  s.win = win;
  s.inputStatus = { pending: true };
  inputSelfTest().then(r => { s.inputStatus = r; emit(win, 'input-status', r); });
  cfg.addHistory({ id: s.id, role: 'host', peerId: m.peer.deviceId, peerName: m.peer.name, peerUser: m.peer.user, start: new Date().toISOString(), end: null, reason: null });
  if (Notification.isSupported()) new Notification({ title: 'Remote Session Started', body: `${m.peer.user || m.peer.name} is now connected to this computer.` }).show();
  pushState(); updateTray();
}

// ---------------- Quick Help Link ----------------
function helpCall(type, extra) {
  return new Promise(res => {
    const reqId = crypto.randomUUID(); helpReqs.set(reqId, res);
    if (!sig.send({ type, reqId, ...extra })) { helpReqs.delete(reqId); return res({ ok: false, error: 'Not connected to the Carbon Remote server yet. Check your internet connection.' }); }
    setTimeout(() => { if (helpReqs.has(reqId)) { helpReqs.delete(reqId); res({ ok: false, error: 'The server did not answer. Try again.' }); } }, 10000);
  });
}
function helpLink(code) { return cfg.get('serverUrl').replace(/\/+$/, '') + '/h/' + code; }
async function onHelpIncoming(m) {
  if (!helpInvite) return;
  helpInvite = null; pushState();
  const host = m.host || {};
  if (Notification.isSupported()) new Notification({ title: 'Help Link Opened', body: `${host.user || host.name} allowed you to help. Connecting…` }).show();
  emit(mainWin, 'help-progress', { stage: 'connecting', name: host.user || host.name });
  const res = await connectRequest({ deviceId: host.deviceId, helpGrant: m.grant });
  if (!res.accepted) { emit(mainWin, 'help-progress', { stage: 'failed', error: res.error }); return; }
  openOperatorSession(res);
  emit(mainWin, 'help-progress', { stage: 'connected', name: host.user || host.name });
}
function handleHelpUrl(url) {
  const m = /^carbon-remote:\/\/help\/(\d{6})/i.exec(String(url || '').trim());
  if (!m) return false;
  pendingHelpCode = m[1];
  if (cfg) { showMain(); pushState(); emit(mainWin, 'help-code', pendingHelpCode); }
  return true;
}

// ---------------- OPERATOR: connecting ----------------
function connectRequest(payload) {
  return new Promise(resolve => {
    const myId = cfg.get('deviceId');
    if (!serverOnline || !myId) return resolve({ accepted: false, error: 'Not connected to the Carbon Remote server yet. Check your internet connection.' });
    const to = String(payload.deviceId || '').replace(/\D/g, '');
    if (to.length < 9) return resolve({ accepted: false, error: 'Enter the 9-digit Device ID of the other computer.' });
    const requestId = crypto.randomUUID();
    const msg = { type: 'connect-request', to, requestId, mode: 'account' };
    if (payload.resumeToken) { msg.resumeToken = payload.resumeToken; msg.mode = 'resume'; }
    if (payload.helpGrant) { msg.helpGrant = payload.helpGrant; msg.mode = 'help'; }
    if (payload.password) { msg.passwordProof = hmac(pwKeyFor(payload.password, to), requestId + ':' + myId); msg.mode = 'unattended'; }
    else if (normCode(payload.code)) { msg.codeProof = hmac(normCode(payload.code), requestId + ':' + myId); msg.mode = 'code'; }
    const timer = setTimeout(() => { pendingConnects.delete(requestId); sig.send({ type: 'connect-cancel', requestId }); resolve({ accepted: false, error: 'No response from the other computer.' }); }, 45000);
    pendingConnects.set(requestId, { resolve, timer, deviceId: to });
    currentConnect = requestId;
    sig.send(msg);
  });
}
let currentConnect = null;

function openOperatorSession(res, existingWin) {
  const s = { id: res.sessionId, role: 'operator', peer: res.peer, start: Date.now(), ready: false, queue: [], resumeToken: res.resumeToken };
  sessions.set(s.id, s);
  cfg.addRecent(res.peer.deviceId, res.peer.name);
  cfg.addHistory({ id: s.id, role: 'operator', peerId: res.peer.deviceId, peerName: res.peer.name, start: new Date().toISOString(), end: null, reason: null });
  let win = existingWin;
  // reuse a leftover "Session Ended" window for this same computer instead of leaving it open behind the new one
  if (!win) win = BrowserWindow.getAllWindows().find(w => !w.isDestroyed() && w._isSession && w._lastPeer && w._lastPeer.deviceId === res.peer.deviceId
    && ![...sessions.values()].some(x => x.win === w));
  if (win && !existingWin) { win.show(); win.focus(); }
  if (!win) {
    win = new BrowserWindow({ width: 1366, height: 860, minWidth: 720, minHeight: 480, title: `${res.peer.name} — Carbon Remote`,
      icon: icon('icon.png'), backgroundColor: '#0d0b1a', show: false, autoHideMenuBar: true,
      webPreferences: { preload: path.join(__dirname, 'preload.js'), backgroundThrottling: false } });
    win.setMenu(null); win._isSession = true;
    win.loadFile(path.join(R(), 'session.html'));
    win.once('ready-to-show', () => { win.maximize(); win.show(); });
    win.on('closed', () => { for (const x of sessions.values()) if (x.win === win) endSession(x.id, 'operator-closed'); });
    win.on('enter-full-screen', () => emit(win, 'fullscreen', true));
    win.on('leave-full-screen', () => emit(win, 'fullscreen', false));
  } else emit(win, 'session-replace');
  s.win = win;
  pushState();
  return s;
}

// ---------------- sessions ----------------
function endSession(id, reason) {
  const s = sessions.get(id); if (!s) return;
  sig.send({ type: 'session-end', sessionId: id, reason }, true);
  finishSession(s, reason, true);
}

function finishSession(s, reason, local) {
  if (!sessions.has(s.id)) return;
  console.log('[session] end', s.id, s.role, reason);
  sessions.delete(s.id);
  cfg.updateHistory(s.id, { end: new Date().toISOString(), reason });
  if (s.role === 'host') {
    input.releaseAll();
    restorePointer(s);
    if (s.psb != null) powerSaveBlocker.stop(s.psb);
    if (s.resumeToken) {
      if (reason === 'host-ended') resumeTokens.delete(s.resumeToken);
      else { const t = resumeTokens.get(s.resumeToken); if (t) t.expires = Date.now() + 10 * 60e3; }
    }
    if (s.win && !s.win.isDestroyed()) s.win.destroy();
    fsops.closeAll();
    if (cfg.get('settings').rotateCodeAfterSession) newAccessCode();
    if (!local && Notification.isSupported()) new Notification({ title: 'Remote Session Ended', body: 'No one is connected to this computer now.' }).show();
  } else {
    if (s.win && !s.win.isDestroyed() && !s.reconnecting) emit(s.win, 'session-ended', { reason, local });
  }
  pushState(); updateTray();
}

// ---------------- diagnostics ----------------
const fs = require('fs');
function setupLogging() {
  try {
    const dir = path.join(app.getPath('userData'), 'logs'); fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'carbon-remote.log');
    try { if (fs.statSync(file).size > 2 * 1024 * 1024) fs.renameSync(file, file + '.old'); } catch (_) {}
    const out = fs.createWriteStream(file, { flags: 'a' });
    for (const level of ['log', 'warn', 'error']) {
      const orig = console[level].bind(console);
      console[level] = (...a) => { orig(...a); try { out.write(`${new Date().toISOString()} ${level.toUpperCase()} ${a.map(x => typeof x === 'string' ? x : (x && x.stack) || JSON.stringify(x)).join(' ')}\n`); } catch (_) {} };
    }
    console.log(`--- Carbon Remote ${VERSION} starting on ${process.platform} ${os.release()} (${os.arch()})`);
  } catch (_) {}
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
function cursorPoint() {
  // Windows/macOS: OS cursor position (DIP). Linux: ask X directly (Electron's value can be stale without events).
  if (process.platform !== 'linux') return Promise.resolve(screen.getCursorScreenPoint());
  return new Promise(res => require('child_process').execFile('xdotool', ['getmouselocation'], (err, out) => {
    const m = /x:(\d+) y:(\d+)/.exec(out || ''); res(m ? { x: +m[1], y: +m[2] } : screen.getCursorScreenPoint());
  }));
}
// Proves mouse injection really works on this computer: moves the pointer a little, reads it back, restores it.
async function inputSelfTest(retry = true) {
  const ready = await input.waitReady(25000);
  if (!ready) {
    const error = input.lastError || 'The remote-control helper did not start.';
    console.error('[selftest] helper not ready:', error);
    if (retry && process.platform === 'win32') { input.stop(); input.start(); return inputSelfTest(false); }
    return { ok: false, error };
  }
  const p0 = await cursorPoint();
  const b = screen.getDisplayNearestPoint(p0).bounds;
  const target = { x: p0.x + (p0.x + 60 < b.x + b.width ? 40 : -40), y: p0.y + (p0.y + 50 < b.y + b.height ? 30 : -30) };
  const phys = pt => process.platform === 'win32' ? screen.dipToScreenPoint(pt) : pt;
  input.lastCmdError = '';
  const t = phys(target); input.move(t.x, t.y);
  await sleep(500);
  const p1 = await cursorPoint();
  const r = phys(p0); input.move(r.x, r.y);
  const ok = Math.abs(p1.x - target.x) <= 3 && Math.abs(p1.y - target.y) <= 3;
  let res = { ok: true };
  if (!ok) {
    const d = input.diag ? await input.diag() : null;
    let why = `The pointer went to ${p1.x},${p1.y} instead of ${target.x},${target.y}.`;
    if (d && d.fails) why = d.lastError === 5
      ? 'Windows blocked remote input (access denied). Try starting Carbon Remote as administrator, or close any program running as administrator.'
      : `Windows refused remote input (error ${d.lastError}).`;
    else if (input.lastCmdError) why = `The remote-control helper failed: ${input.lastCmdError}`;
    res = { ok: false, error: why, diag: d };
  }
  console.log('[selftest]', JSON.stringify({ p0, target, p1, ok }));
  return res;
}

// ---------------- IPC ----------------
const senderSession = e => [...sessions.values()].find(s => s.win && !s.win.isDestroyed() && s.win.webContents.id === e.sender.id);
function requireHostFileAccess(e) {
  const s = senderSession(e);
  if (s && s.role === 'host' && !s.settings.allowFileTransfer) throw new Error('File transfer is turned off on this computer.');
}

async function api(method, p, body) {
  const token = cfg.getSecret('token');
  try {
    const r = await fetch(cfg.get('serverUrl').replace(/\/+$/, '') + p, {
      method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: body ? JSON.stringify(body) : undefined });
    const data = await r.json().catch(() => ({}));
    if (r.status === 401 && token && p !== '/api/auth/password') { cfg.set('user', null); cfg.setSecret('token', null); pushState(); }
    return { ok: r.ok, status: r.status, data, error: data.error };
  } catch (e) { return { ok: false, status: 0, error: 'Could not reach the Carbon Remote server. Check your internet connection.' }; }
}

const handlers = {
  'state:get': () => getState(),
  'code:refresh': () => { newAccessCode(); return accessCode; },
  'device:rename': ({ name }) => {
    name = String(name || '').trim().slice(0, 60); if (!name) return { ok: false };
    cfg.set('deviceName', name); sig.send({ type: 'set-name', name }); pushState(); updateTray(); return { ok: true };
  },
  'lookup': ({ deviceId }) => new Promise(res => {
    const reqId = crypto.randomUUID(); lookups.set(reqId, res);
    if (!sig.send({ type: 'lookup', reqId, deviceId: String(deviceId).replace(/\D/g, '') })) { lookups.delete(reqId); res({ exists: false, offline: true }); }
    setTimeout(() => { if (lookups.has(reqId)) { lookups.delete(reqId); res({ exists: false, timeout: true }); } }, 8000);
  }),
  'connect': async payload => {
    const res = await connectRequest(payload);
    if (!res.accepted) return { ok: false, error: res.error };
    const s = openOperatorSession(res); if (payload.files) s.startPanel = 'files';
    return { ok: true };
  },
  'connect:cancel': () => {
    if (!currentConnect) return;
    const p = pendingConnects.get(currentConnect);
    if (p) { pendingConnects.delete(currentConnect); clearTimeout(p.timer); sig.send({ type: 'connect-cancel', requestId: currentConnect }); p.resolve({ accepted: false, error: 'Cancelled.' }); }
  },
  'api': ({ method, path: p, body }) => api(method || 'GET', p, body),
  'help:create': async () => {
    const r = await helpCall('help-create', {});
    if (!r.ok) return { ok: false, error: r.error };
    helpInvite = { code: r.code, link: helpLink(r.code), expires: r.expires }; pushState();
    return { ok: true, ...helpInvite };
  },
  'help:cancel': () => { sig.send({ type: 'help-cancel' }); helpInvite = null; pushState(); return { ok: true }; },
  'help:check': async ({ code }) => {
    pendingHelpCode = null;
    if (process.platform === 'darwin') return { ok: false, error: 'Getting help on a Mac is coming soon. A Mac can help Windows computers today.' };
    if (hostSession()) return { ok: false, error: 'Someone is already connected to this computer.' };
    const r = await helpCall('help-redeem', { code: String(code || '').replace(/\D/g, '') });
    return r.ok ? { ok: true, helper: r.helper } : { ok: false, error: r.error };
  },
  'help:allow': async ({ code }) => {
    const grant = crypto.randomBytes(24).toString('hex');
    const r = await helpCall('help-accept', { code: String(code || '').replace(/\D/g, ''), grant });
    if (!r.ok) return { ok: false, error: r.error };
    helpGrants.set(grant, { helperId: r.helper.deviceId, expires: Date.now() + 2 * 60e3 });
    return { ok: true, helper: r.helper };
  },
  'help:share': ({ via }) => {
    if (!helpInvite) return { ok: false };
    const who = (cfg.get('user') && cfg.get('user').name) || deviceName();
    const text = `Hi, it's ${who}. Please open this link on your computer so I can help you: ${helpInvite.link}  (or type code ${helpInvite.code} in Carbon Remote under Get Help)`;
    if (via === 'email') shell.openExternal('mailto:?subject=' + encodeURIComponent(`${who} wants to help with your computer`) + '&body=' + encodeURIComponent(text));
    else if (via === 'sms') shell.openExternal('sms:?&body=' + encodeURIComponent(text));
    else clipboard.writeText(via === 'message' ? text : helpInvite.link);
    return { ok: true, text };
  },
  'update:check': async () => { const st = await updater.check({ auto: true }); await checkLiveUi(); return st; },
  'ui:ok': () => { uiOkPending = null; return { ok: true }; },
  'update:install': () => {
    if (sessions.size) return { ok: false, error: 'Finish the remote session first, then update.' };
    if (!updater.install()) return { ok: process.platform === 'darwin', opened: process.platform === 'darwin' };
    cfg.set('startHiddenOnce', !(mainWin && mainWin.isVisible())); quitting = true; setTimeout(() => app.quit(), 400); return { ok: true };
  },
  'ui:welcomed': () => { cfg.set('welcomed', true); return { ok: true }; },
  'ui:theme': ({ theme }) => { const t = ['light', 'dark', 'system'].includes(theme) ? theme : 'system'; cfg.set('theme', t); nativeTheme.themeSource = t; return { ok: true }; },
  'auth:login': async ({ email, password, name, register }) => {
    const r = await api('POST', register ? '/api/auth/register' : '/api/auth/login', { email, password, name });
    if (!r.ok) return r;
    cfg.setSecret('token', r.data.token); cfg.set('user', r.data.user);
    sig.send({ type: 'link', token: r.data.token }); pushState();
    return { ok: true, user: r.data.user };
  },
  'auth:logout': () => { sig.send({ type: 'unlink' }); cfg.setSecret('token', null); cfg.set('user', null); pushState(); return { ok: true }; },
  'settings:set': ({ key, value }) => {
    const allowed = ['autoUpdate', 'unattended', 'allowMyAccount', 'allowFileTransfer', 'allowControl', 'syncClipboard', 'startWithWindows', 'rotateCodeAfterSession'];
    if (!allowed.includes(key)) return { ok: false };
    if (key === 'unattended' && value && !cfg.getSecret('unattendedKey')) return { ok: false, error: 'Set an unattended access password first.' };
    cfg.setSetting(key, !!value);
    if (key === 'startWithWindows') applyLoginItem();
    pushState(); return { ok: true };
  },
  'server:set': ({ url }) => {
    url = String(url || '').trim().replace(/\/+$/, '');
    if (!/^https?:\/\/[^\s]+$/.test(url)) return { ok: false, error: 'Enter a full address starting with https://' };
    cfg.set('serverUrl', url); cfg.set('user', null); cfg.setSecret('token', null); sig.stopped = false; sig.reconnectNow(); pushState(); return { ok: true };
  },
  'unattended:setPassword': ({ password }) => {
    if (String(password || '').length < 8) return { ok: false, error: 'Use at least 8 characters.' };
    if (!cfg.get('deviceId')) return { ok: false, error: 'Wait until this computer has a Device ID (connect to the internet).' };
    cfg.setSecret('unattendedKey', pwKeyFor(password, cfg.get('deviceId'))); pushState(); return { ok: true };
  },
  'unattended:clear': () => { cfg.setSecret('unattendedKey', null); cfg.setSetting('unattended', false); pushState(); return { ok: true }; },
  'trusted:remove': ({ deviceId }) => { cfg.set('trusted', cfg.get('trusted').filter(t => t.deviceId !== deviceId)); pushState(); return { ok: true }; },
  'recent:remove': ({ deviceId }) => { cfg.set('recent', cfg.get('recent').filter(t => t.deviceId !== deviceId)); pushState(); return { ok: true }; },
  'history:local': () => cfg.get('history'),
  'session:focus': ({ sessionId }) => { const s = sessions.get(sessionId); if (s && s.win && !s.win.isDestroyed()) { s.win.show(); s.win.focus(); } },
  'session:end': ({ sessionId, reason }) => endSession(sessionId, reason || 'ended'),

  // ----- calls from a session window (operator) or banner (host) -----
  'session:init': (_, e) => {
    const s = senderSession(e); if (!s) return null;
    return { sessionId: s.id, role: s.role, peer: s.peer, iceServers, myName: deviceName(), myId: cfg.get('deviceId'),
      user: cfg.get('user'), settings: s.role === 'host' ? s.settings : cfg.get('settings'), start: s.start, platform: process.platform, version: VERSION,
      resumeToken: s.role === 'operator' ? s.resumeToken : undefined, startPanel: s.startPanel, test: !!process.env.CR_TEST, fastInput: true };
  },
  'session:ready': (_, e) => {
    const s = senderSession(e); if (!s) return;
    s.ready = true; const q = s.queue; s.queue = []; for (const d of q) emit(s.win, 'signal', d);
  },
  'signal:send': ({ data }, e) => { const s = senderSession(e); if (s) sig.send({ type: 'signal', sessionId: s.id, data }, true); },
  'session:leave': ({ reason }, e) => { const s = senderSession(e); if (s) endSession(s.id, reason || 'ended'); },
  'session:reconnect': async (_, e) => {
    const s = senderSession(e);
    const win = BrowserWindow.fromWebContents(e.sender);
    let peerId, token;
    if (s) { peerId = s.peer.deviceId; token = s.resumeToken; s.reconnecting = true; endSession(s.id, 'reconnect'); }
    else { const h = win && win._lastPeer; if (!h) return { ok: false, error: 'Nothing to reconnect to.' }; peerId = h.deviceId; token = h.token; }
    const res = await connectRequest({ deviceId: peerId, resumeToken: token });
    if (!res.accepted) { if (win) win._lastPeer = { deviceId: peerId, token }; return { ok: false, error: res.error }; }
    openOperatorSession(res, win);
    return { ok: true };
  },
  'session:rememberPeer': ({ deviceId, token }, e) => { const w = BrowserWindow.fromWebContents(e.sender); if (w) w._lastPeer = { deviceId, token }; },
  'win:fullscreen': ({ on }, e) => { const w = BrowserWindow.fromWebContents(e.sender); if (w) w.setFullScreen(on == null ? !w.isFullScreen() : !!on); },
  'win:close': (_, e) => { const w = BrowserWindow.fromWebContents(e.sender); if (w) w.close(); },
  'win:resize': ({ width, height }, e) => {
    const w = BrowserWindow.fromWebContents(e.sender); if (!w) return;
    const hs = senderSession(e); if (hs && hs.role === 'host') hs.bannerSize = { width, height };
    if (w.isMaximized()) w.unmaximize();
    const b = w.getBounds(), wa = screen.getDisplayMatching(b).workArea;
    // keep the bottom edge where it is (the banner sits in the bottom-right corner), and stay on screen
    const x = Math.max(wa.x, Math.min(b.x + b.width - width, wa.x + wa.width - width)), y = Math.max(wa.y, Math.min(b.y + b.height - height, wa.y + wa.height - height));
    w.setResizable(true); w.setBounds({ x, y, width, height }); w.setResizable(false);
  },

  // ----- host-only -----
  'host:sources': () => captureSources(),
  // the next getDisplayMedia() call from the banner shares this screen (used for capture without the mouse arrow)
  'host:pickSource': ({ sourceId }) => { pickedSourceId = String(sourceId || ''); return { ok: true }; },
  'host:display': ({ displayId }, e) => { const s = senderSession(e); if (s && s.role === 'host') s.displayId = displayId; },
  'host:setting': ({ key, value }, e) => {
    const s = senderSession(e); if (!s || s.role !== 'host') return;
    if (['allowControl', 'allowFileTransfer', 'syncClipboard'].includes(key)) s.settings[key] = !!value;
    if (key === 'allowControl' && !value) { input.releaseAll(); restorePointer(s); }
    return s.settings;
  },
  'host:input': ({ events }, e) => {
    const s = senderSession(e); if (!s || s.role !== 'host' || !s.settings.allowControl) return;
    const displays = screen.getAllDisplays();
    const d = displays.find(x => x.id === s.displayId) || screen.getPrimaryDisplay();
    for (const ev of events) {
      // Mouse moves can arrive out of order on the fast input channel: skip any that are older than the last mouse event.
      if (ev.s != null) { if (ev.t === 'mm' && ev.s < (s.lastMouseSeq || 0)) continue; s.lastMouseSeq = Math.max(s.lastMouseSeq || 0, ev.s); }
      passThroughBanner(s, ev, d);
      injectEvent(ev, d);
    }
    s.lastInjectAt = Date.now();
    remotePointer(s, true);
  },
  'host:combo': async ({ name }, e) => {
    const s = senderSession(e); if (!s || s.role !== 'host' || !s.settings.allowControl) return { ok: false, note: 'Control is paused on the remote computer.' };
    return input.combo(String(name));
  },

  // ----- clipboard -----
  'clip:read': () => clipboard.readText(),
  'clip:write': ({ text }) => { clipboard.writeText(String(text || '').slice(0, 2_000_000)); },

  // ----- files -----
  'fs:list': ({ path: p }, e) => { requireHostFileAccess(e); return fsops.list(p); },
  'fs:stat': ({ paths }, e) => { requireHostFileAccess(e); return fsops.stat(paths); },
  'fs:walk': ({ path: p }, e) => { requireHostFileAccess(e); return fsops.walk(p); },
  'fs:mkdirp': ({ path: p }, e) => { requireHostFileAccess(e); return fsops.mkdirp(p); },
  'fs:open': ({ path: p, mode }, e) => { requireHostFileAccess(e); return fsops.open(p, mode); },
  'fs:write': ({ id, data }) => fsops.write(id, data),
  'fs:read': ({ id, size }) => fsops.read(id, Math.min(size || 65536, 1 << 20)),
  'fs:close': ({ id, abort }) => fsops.close(id, { abort }),
  'fs:join': ({ parts }) => path.join(...parts),
  'fs:sep': () => path.sep,
  'fs:downloads': () => path.join(os.homedir(), 'Downloads'),
  'dialog:pickFiles': async (_, e) => (await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), { properties: ['openFile', 'multiSelections'], title: 'Choose Files to Send' })).filePaths,
  'dialog:pickFolders': async (_, e) => (await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), { properties: ['openDirectory', 'multiSelections'], title: 'Choose Folders to Send' })).filePaths,
  'dialog:pickSaveDir': async (_, e) => (await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), { properties: ['openDirectory', 'createDirectory'], title: 'Save Downloaded Files To' })).filePaths[0],
  'shell:show': ({ path: p }) => shell.showItemInFolder(p),

  // ----- accept prompt -----
  'accept:init': ({ id }) => {
    const r = incoming.get(id); if (!r) return null;
    return { from: r.msg.from, sameAccount: r.msg.sameAccount, unattended: cfg.get('settings').unattended && !!cfg.getSecret('unattendedKey'), deviceName: deviceName() };
  },
  'accept:respond': ({ id, accepted, trust }) => {
    const r = incoming.get(id); if (!r) return;
    incoming.delete(id); clearTimeout(r.timer); r.decide(!!accepted, !!trust);
    if (r.win && !r.win.isDestroyed()) r.win.destroy();
  },
  'app:show': () => showMain(),
  'app:openDashboard': () => shell.openExternal(cfg.get('serverUrl').replace(/\/+$/, '') + '/dashboard'),
  'host:inputStatus': (_, e) => { const s = senderSession(e); return s ? s.inputStatus : null; },
  'input:selfTest': async () => { if (hostSession()) return { ok: false, error: 'Finish the current remote session first.' }; input.start(); return inputSelfTest(); },
  'logs:open': () => shell.openPath(path.join(app.getPath('userData'), 'logs')),
};

ipcMain.handle('cr', async (e, name, payload) => {
  const h = handlers[name];
  if (!h) throw new Error('Unknown action ' + name);
  return h(payload || {}, e);
});
// High-rate input path (fire-and-forget, no reply)
ipcMain.on('cr-input', (e, events) => handlers['host:input']({ events }, e));

let wheelAccum = { x: 0, y: 0 };
// The "Remote Session Active" banner is hidden from the shared picture, so the person controlling cannot see it.
// Without this, their clicks at the top of the screen (Chrome's tabs and New Tab button) landed on the invisible
// banner and pressed End Session. When their mouse is over the banner, let it pass through to the app underneath.
function passThroughBanner(s, ev, d) {
  if (ev.x == null || ev.y == null || !s.win || s.win.isDestroyed()) return;
  const x = d.bounds.x + Math.min(1, Math.max(0, ev.x)) * d.bounds.width;
  const y = d.bounds.y + Math.min(1, Math.max(0, ev.y)) * d.bounds.height;
  const b = s.win.getBounds(), pad = 6;
  const inside = x >= b.x - pad && x <= b.x + b.width + pad && y >= b.y - pad && y <= b.y + b.height + pad;
  if (!inside) return;
  // also fade it out, so it never sits in their way even where Windows still shows it in the shared picture
  clearInterval(s.bannerFade);
  if (!s.bannerPassThrough) { s.win.setIgnoreMouseEvents(true); s.bannerPassThrough = true; }
  if (s.win.getOpacity() !== 0) s.win.setOpacity(0);
  clearTimeout(s.bannerTimer);
  // stay hidden a little while after their mouse leaves, then fade back in gently (no flashing on and off)
  s.bannerTimer = setTimeout(() => {
    if (!s.win || s.win.isDestroyed()) return;
    s.win.setIgnoreMouseEvents(false); s.bannerPassThrough = false;
    let o = 0;
    s.bannerFade = setInterval(() => {
      if (!s.win || s.win.isDestroyed() || s.bannerPassThrough) { clearInterval(s.bannerFade); return; }
      o = Math.min(1, o + 0.1); s.win.setOpacity(o);
      if (o >= 1) clearInterval(s.bannerFade);
    }, 30);
  }, 3000);
}

// ONE ARROW: while the other person is controlling, this computer's own pointer is made invisible, so the shared
// picture has no second (delayed) arrow: they see only their own arrow, which moves instantly. Their arrow takes the
// shape of the pointer here (text cursor, hand on links...). The moment the person HERE moves the mouse themselves,
// their pointer comes back for a few seconds. Restored when the session ends or Carbon Remote starts/quits.
const SHAPES = { 32512: 'default', 32513: 'text', 32514: 'wait', 32515: 'crosshair', 32516: 'default', 32642: 'nwse-resize', 32643: 'nesw-resize',
  32644: 'ew-resize', 32645: 'ns-resize', 32646: 'move', 32648: 'not-allowed', 32649: 'pointer', 32650: 'progress', 32651: 'help' };
function remotePointer(s, operatorActive) {
  if ((process.platform !== 'win32' && !process.env.CR_TEST_POINTER) || !s.settings.allowControl) return;
  if (operatorActive && Date.now() > (s.localActiveUntil || 0) && !s.pointerHidden) { input.hideCursor(); s.pointerHidden = true; }
  if (s.pointerTimer) return;
  s.pointerTimer = setInterval(async () => {
    if (!sessions.has(s.id)) { clearInterval(s.pointerTimer); return; }
    // did the person here move the mouse? (the pointer moved while the other person sent nothing for a moment)
    const p = screen.getCursorScreenPoint(), lp = s.lastPoll; s.lastPoll = p;
    if (lp && Date.now() - (s.lastInjectAt || 0) > 400 && Math.abs(p.x - lp.x) + Math.abs(p.y - lp.y) > 4) {
      s.localActiveUntil = Date.now() + 3000;
      if (s.pointerHidden) { input.showCursor(); s.pointerHidden = false; }
    }
    // tell the other side which pointer shape to show
    const id = await input.cursorShape();
    if (id != null) { const shape = SHAPES[id] || 'default'; if (shape !== s.pointerShape) { s.pointerShape = shape; emit(s.win, 'pointer-shape', shape); } }
  }, 120);
}
function restorePointer(s) { if (s.pointerTimer) clearInterval(s.pointerTimer); s.pointerTimer = null; if (s.pointerHidden || process.platform === 'win32' || process.env.CR_TEST_POINTER) input.showCursor(); s.pointerHidden = false; }

function injectEvent(ev, d) {
  const toPoint = () => {
    const x = d.bounds.x + Math.min(1, Math.max(0, ev.x)) * d.bounds.width;
    const y = d.bounds.y + Math.min(1, Math.max(0, ev.y)) * d.bounds.height;
    if (process.platform === 'win32') {
      const p = screen.dipToScreenPoint({ x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 });
      return p;
    }
    return { x, y };
  };
  switch (ev.t) {
    case 'mm': { const p = toPoint(); input.move(p.x, p.y); break; }
    case 'md': case 'mu': { if (ev.x != null) { const p = toPoint(); input.move(p.x, p.y); } input.button(ev.b | 0, ev.t === 'md'); break; }
    case 'wh': {
      wheelAccum.y += -(ev.dy || 0); wheelAccum.x += (ev.dx || 0);
      const wy = process.platform === 'win32' ? Math.trunc(wheelAccum.y) : Math.trunc(wheelAccum.y / 120) * 120;
      const wx = process.platform === 'win32' ? Math.trunc(wheelAccum.x) : Math.trunc(wheelAccum.x / 120) * 120;
      wheelAccum.y -= wy; wheelAccum.x -= wx;
      if (wy || wx) input.wheel(wy, wx);
      break;
    }
    case 'kd': case 'ku': input.key(String(ev.code || ''), String(ev.key || ''), ev.t === 'kd'); break;
    case 'release': input.releaseAll(); break;
  }
}

// ---------------- automatic updates ----------------
function setupUpdates() {
  updater = new Updater(VERSION, (...a) => console.log(...a));
  let notified = false;
  updater.on('state', st => {
    pushState(); updateTray();
    if (st.status === 'ready' && !notified) {
      notified = true;
      if (Notification.isSupported()) { const n = new Notification({ title: 'Carbon Remote Update Ready', body: `Version ${st.version} is ready. Click here to restart and update.` }); n.on('click', () => handlers['update:install']()); n.show(); }
      idleInstall();
      // Windows: put the fix in place right away unless someone is connected (Carbon Remote restarts itself)
      if (process.platform === 'win32' && !sessions.size && !incoming.size) setTimeout(() => {
        if (!sessions.size && !incoming.size && updater.state.status === 'ready') { console.log('[update] installing now', updater.state.version); updater.install(); }
      }, 15e3);
    }
  });
  const run = async () => { if (cfg.get('settings').autoUpdate === false) return; await updater.check({ auto: true }); await checkLiveUi(); };
  setTimeout(run, 20e3);
  setInterval(run, 3600e3); // every hour
  setInterval(idleInstall, 10 * 60e3);
}
// New screens (all platforms, no installer): download, then switch over when nobody is looking at the window.
async function checkLiveUi() {
  const v = process.env.CR_FAKE_LATEST || (updater && updater.state.version);
  if (!v || !(await liveui.check(v))) return;
  pushState();
  const reload = () => { if (mainWin && !mainWin.isDestroyed() && !sessions.size) { console.log('[liveui] switching to new screens'); loadMainUi(); } };
  if (!mainWin || mainWin.isDestroyed()) return;
  if (!mainWin.isVisible() || !mainWin.isFocused()) reload();
  else { const once = () => { mainWin.off('blur', once); mainWin.off('hide', once); reload(); }; mainWin.on('blur', once); mainWin.on('hide', once); }
}
function loadMainUi() {
  const a = liveui ? liveui.active() : { dir: RENDERER, version: null };
  mainWin.loadFile(path.join(a.dir, 'index.html'));
  if (a.version) {
    uiOkPending = a.version;
    setTimeout(() => {
      if (uiOkPending !== a.version) return;
      liveui.markBad(a.version); uiOkPending = null;
      if (mainWin && !mainWin.isDestroyed()) mainWin.loadFile(path.join(RENDERER, 'index.html'));
    }, 20e3);
  }
}
// Computers left running unattended update themselves when nobody is using Carbon Remote.
function idleInstall() {
  if (!updater || updater.state.status !== 'ready' || process.platform !== 'win32') return;
  if (sessions.size || incoming.size || (mainWin && mainWin.isVisible() && mainWin.isFocused())) return;
  if (mainWin && mainWin.isVisible()) return;
  console.log('[update] installing while idle', updater.state.version);
  if (updater.install()) { cfg.set('startHiddenOnce', true); quitting = true; setTimeout(() => app.quit(), 400); }
}

// ---------------- windows & tray ----------------
function showMain() {
  if (mainWin && !mainWin.isDestroyed()) { mainWin.show(); mainWin.focus(); return; }
  mainWin = new BrowserWindow({ width: 1180, height: 780, minWidth: 900, minHeight: 600, title: 'Carbon Remote', icon: icon('icon.png'),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0d0b1a' : '#f5f4fc', show: false, autoHideMenuBar: true, webPreferences: { preload: path.join(__dirname, 'preload.js') } });
  mainWin.setMenu(null);
  loadMainUi();
  mainWin.once('ready-to-show', () => mainWin.show());
  mainWin.on('close', e => { if (!quitting && tray) { e.preventDefault(); mainWin.hide(); } });
  mainWin.on('closed', () => { mainWin = null; });
}

function fmtId(id) { return id ? String(id).replace(/(\d{3})(\d{3})(\d{3})/, '$1 $2 $3') : '…'; }
function updateTray() {
  if (!tray) return;
  const hs = hostSession();
  tray.setToolTip(`Carbon Remote — ${hs ? 'REMOTE SESSION ACTIVE' : serverOnline ? 'Ready' : 'Offline'}\nDevice ID: ${fmtId(cfg.get('deviceId'))}`);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: `Device ID: ${fmtId(cfg.get('deviceId'))}`, enabled: false },
    { label: serverOnline ? 'Status: Ready To Connect' : 'Status: Offline', enabled: false },
    { type: 'separator' },
    { label: 'Open Carbon Remote', click: showMain },
    ...(updater && updater.state.status === 'ready' ? [{ label: `Restart To Update (${updater.state.version})`, click: () => handlers['update:install']() }] : []),
    ...(hs ? [{ label: `End Remote Session (${hs.peer.user || hs.peer.name})`, click: () => endSession(hs.id, 'host-ended') }] : []),
    { type: 'separator' },
    { label: 'Quit', click: () => { quitting = true; app.quit(); } },
  ]));
}

function applyLoginItem() {
  if (!['win32', 'darwin'].includes(process.platform) || !app.isPackaged) return;
  app.setLoginItemSettings({ openAtLogin: !!cfg.get('settings').startWithWindows, openAsHidden: true, args: ['--hidden'] });
}

// macOS: editing shortcuts need an Edit menu, but in a remote session Cmd+C/V/etc. must go to the remote computer.
function macMenus() {
  if (process.platform !== 'darwin') return;
  const appMenu = { label: 'Carbon Remote', submenu: [{ role: 'about' }, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { type: 'separator' },
    { label: 'Quit Carbon Remote', accelerator: 'Cmd+Q', click: () => { quitting = true; app.quit(); } }] };
  const full = Menu.buildFromTemplate([appMenu, { role: 'editMenu' }, { label: 'Window', submenu: [{ role: 'minimize' }, { role: 'close' }, { role: 'togglefullscreen' }] }]);
  const session = Menu.buildFromTemplate([appMenu, { label: 'Window', submenu: [{ label: 'Minimize', click: (_, w) => w && w.minimize() }] }]);
  Menu.setApplicationMenu(full);
  app.on('browser-window-focus', (_, w) => {
    const isSession = [...sessions.values()].some(s => s.role === 'operator' && s.win === w) || (w && w._isSession);
    Menu.setApplicationMenu(isSession ? session : full);
  });
}
app.on('second-instance', (_, argv) => { const u = (argv || []).find(a => /^carbon-remote:/i.test(a)); if (!(u && handleHelpUrl(u))) showMain(); });
app.on('open-url', (e, url) => { e.preventDefault(); if (app.isReady()) handleHelpUrl(url); else pendingHelpCode = (/help\/(\d{6})/.exec(url) || [])[1] || null; });
if (process.defaultApp) { if (process.argv.length >= 2) app.setAsDefaultProtocolClient('carbon-remote', process.execPath, [path.resolve(process.argv[1])]); }
else app.setAsDefaultProtocolClient('carbon-remote');
app.on('activate', () => showMain());
app.on('before-quit', () => {
  quitting = true;
  for (const s of [...sessions.values()]) endSession(s.id, s.role === 'host' ? 'host-ended' : 'operator-closed');
  if (input) input.stop();
});
app.on('window-all-closed', () => { if (!tray) app.quit(); });

if (process.platform === 'win32') app.setAppUserModelId('com.carbonbasedai.remote');

let pickedSourceId = '';
app.whenReady().then(() => {
  setupLogging();
  // Screen sharing for the host banner: hand getDisplayMedia() the screen the banner picked, with no picker shown.
  try {
    electronSession.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
      desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } }).then(srcs => {
        const src = srcs.find(x => x.id === pickedSourceId) || srcs[0];
        callback(src ? { video: src } : {});
      }, () => callback({}));
    });
  } catch (e) { console.warn('[capture] display media handler', e.message); }
  macMenus();
  if (process.platform === 'win32' && app.isPackaged) {
    // make sure Start Menu shortcut carries our AppUserModelID so Windows shows our notifications
    try {
      const lnk = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Carbon Remote.lnk');
      shell.writeShortcutLink(lnk, 'create', { target: process.execPath, appUserModelId: 'com.carbonbasedai.remote', description: 'Carbon Remote' });
    } catch (_) {}
  }
  cfg = new Config(app.getPath('userData'));
  liveui = new LiveUI({ version: VERSION, uiApi: UI_API, builtIn: RENDERER, log: (...x) => console.log(...x) });
  input = createInput(app.getPath('userData'));
  if (process.env.CR_SELFTEST_OUT) {
    // used by the build to prove the packaged app can really move the mouse on Windows
    inputSelfTest().then(r => { fs.writeFileSync(process.env.CR_SELFTEST_OUT, JSON.stringify(r)); input.stop(); app.exit(r.ok ? 0 : 1); },
      e => { fs.writeFileSync(process.env.CR_SELFTEST_OUT, JSON.stringify({ ok: false, error: String(e) })); app.exit(1); });
    return;
  }
  newAccessCode();
  nativeTheme.themeSource = cfg.get('theme') || 'system';
  { const u = process.argv.find(a => /^carbon-remote:/i.test(a)); if (u) handleHelpUrl(u); }
  try { tray = new Tray(process.platform === 'darwin' ? icon('tray.png').resize({ width: 18, height: 18 }) : icon('tray.png')); tray.on('click', showMain); } catch (_) { tray = null; }
  updateTray();
  startSignaling();
  applyLoginItem();
  setupUpdates();
  const hiddenAfterUpdate = !!cfg.get('startHiddenOnce'); if (hiddenAfterUpdate) cfg.set('startHiddenOnce', false);
  if ((!startHidden && !hiddenAfterUpdate) || pendingHelpCode) showMain();
  // Windows: pre-warm the input helper so the first click in a session is instant
  // (also puts this computer's normal pointer back, in case Carbon Remote closed unexpectedly during a session)
  if (process.platform === 'win32') setTimeout(() => { input.start(); input.showCursor(); }, 3000);
  // keep free-tier servers awake while the app is running
  setInterval(() => { fetch(cfg.get('serverUrl').replace(/\/+$/, '') + '/health').catch(() => {}); }, 10 * 60e3);
});
