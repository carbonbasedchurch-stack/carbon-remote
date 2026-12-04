// OPERATOR side of a session: shows the remote screen and sends mouse/keyboard input.
/* global cr, CRPeer, icon, esc, fmtBytes, fmtDur, toast, confirmBox */
(function () {
  const $ = id => document.getElementById(id);
  const isMac = navigator.platform.toUpperCase().includes('MAC');
  const video = $('screen'), stage = $('stage');
  let S = null, peer = null, rpc = null, info = { monitors: [], current: 0, allowControl: true, platform: 'win32' };
  let quality = 'auto', viewMode = 'fit', ended = false, lastClip = null, unread = 0, panel = null;
  let pendingMove = null, rafQueued = false, lastMoveSent = 0, pressed = new Set();
  let badSince = 0, autoTries = 0, statsPrev = null, connectedOnce = false;
  let remotePath = '', remoteEntries = [], selected = new Set(), lastLocalDir = null;

  // ---------- toolbar setup ----------
  const setIc = (id, name) => { const el = $(id); const ic = el.querySelector('.ic'); if (ic) ic.outerHTML = icon(name); else el.insertAdjacentHTML('afterbegin', icon(name)); };
  setIc('bDisconnect', 'power'); setIc('bFull', 'maximize'); setIc('bMon', 'monitor'); setIc('bKeys', 'keyboard');
  setIc('bFiles', 'folder'); setIc('bChat', 'chat'); setIc('bQual', 'sliders'); setIc('bRecon', 'refresh');
  $('panelClose').innerHTML = icon('x'); $('fUp').innerHTML = icon('arrowUp'); $('fHome').innerHTML = icon('home'); $('fRefresh').innerHTML = icon('refresh');
  setIc('fUpload', 'upload'); setIc('fUploadDir', 'folder'); setIc('fDownload', 'download');

  function overlay(state, title, text, buttons = []) {
    $('overlay').classList.toggle('hide', !state);
    if (!state) return;
    $('ovSpin').style.display = state === 'busy' ? 'block' : 'none';
    $('ovTitle').textContent = title; $('ovText').textContent = text || '';
    $('ovBtns').innerHTML = '';
    for (const b of buttons) { const el = document.createElement('button'); el.className = 'btn ' + (b.primary ? 'primary' : ''); el.textContent = b.label; el.onclick = b.onClick; $('ovBtns').appendChild(el); }
  }

  function closeMenus(except) { document.querySelectorAll('.menu.show').forEach(m => { if (m !== except) m.classList.remove('show'); }); }
  function toggleMenu(btn, menu, build) {
    const m = $(menu); const show = !m.classList.contains('show'); closeMenus();
    if (show) { build(m); m.classList.add('show'); }
  }
  document.addEventListener('mousedown', e => { if (!e.target.closest('.menu') && !e.target.closest('.tbtn')) closeMenus(); });

  $('bDisconnect').onclick = () => { ended = true; peer && peer.sendControl({ t: 'bye' }); cr.call('session:leave', { reason: 'operator-ended' }); cr.call('win:close'); };
  $('bFull').onclick = () => cr.call('win:fullscreen', {});
  cr.on('fullscreen', on => { document.body.classList.toggle('fs', on); $('bFull').querySelector('svg').outerHTML = icon(on ? 'minimize' : 'maximize'); if (on) toast('Move the mouse to the top of the screen to show the toolbar.'); });
  document.addEventListener('mousemove', e => { if (document.body.classList.contains('fs')) document.body.classList.toggle('tb-hidden', e.clientY > 70 && !document.querySelector('.menu.show')); });

  $('bMon').onclick = () => toggleMenu($('bMon'), 'mMon', m => {
    m.innerHTML = '<h4>Remote Monitors</h4>' + (info.monitors.length ? info.monitors.map(x =>
      `<button data-i="${x.index}" class="${x.index === info.current ? 'sel' : ''}">${esc(x.name)} <kbd>${x.width}×${x.height}</kbd></button>`).join('') : '<div class="empty">One monitor</div>');
    m.onclick = e => { const b = e.target.closest('button'); if (!b) return; peer.sendControl({ t: 'monitor', index: +b.dataset.i }); closeMenus(); toast('Switching monitor…'); };
  });

  const COMBOS = [
    ['cad', 'Ctrl + Alt + Del', 'Security screen'], ['win', 'Windows Key', 'Start menu'], ['alttab', 'Alt + Tab', 'Switch apps'],
    ['taskmgr', 'Ctrl + Shift + Esc', 'Task Manager'], ['winr', 'Win + R', 'Run box'], ['wine', 'Win + E', 'File Explorer'],
    ['wind', 'Win + D', 'Show desktop'], ['winshifts', 'Win + Shift + S', 'Snipping tool'], ['printscreen', 'Print Screen', ''],
    ['altf4', 'Alt + F4', 'Close window'], ['winl', 'Win + L', 'Lock'],
  ];
  $('bKeys').onclick = () => toggleMenu($('bKeys'), 'mKeys', m => {
    m.innerHTML = '<h4>Send Key Combination</h4>' + COMBOS.map(c => `<button data-c="${c[0]}">${esc(c[1])} <kbd>${esc(c[2])}</kbd></button>`).join('') +
      '<h4>Text</h4><button data-c="typeclip">Type My Clipboard Text <kbd>for login boxes</kbd></button>' +
      (isMac ? `<h4>Mac Keyboard</h4><button data-c="cmdctrl" class="${cmdAsCtrl ? 'sel' : ''}">Use ⌘ Command As Ctrl <kbd>⌘C = Ctrl+C</kbd></button>` : '');
    m.onclick = async e => {
      const b = e.target.closest('button'); if (!b) return; closeMenus();
      if (b.dataset.c === 'typeclip') return typeClipboard();
      if (b.dataset.c === 'cmdctrl') { cmdAsCtrl = !cmdAsCtrl; try { localStorage.setItem('cr_cmdAsCtrl', cmdAsCtrl ? '1' : '0'); } catch (_) {} return toast(cmdAsCtrl ? '⌘ Command now works as Ctrl' : '⌘ Command now works as the Windows key'); }
      sendCombo(b.dataset.c);
    };
  });
  let comboId = 1; const comboWait = new Map();
  function sendCombo(name) {
    const id = comboId++; comboWait.set(id, name); peer.sendControl({ t: 'combo', name, id }); video.focus();
  }
  async function typeClipboard() {
    const text = (await cr.call('clip:read')).slice(0, 5000);
    if (!text) return toast('Your clipboard is empty.');
    const ev = [];
    for (const ch of text) { if (ch === '\n') { ev.push({ t: 'kd', code: 'Enter' }, { t: 'ku', code: 'Enter' }); continue; } if (ch === '\r') continue; ev.push({ t: 'kd', code: '', key: ch }, { t: 'ku', code: '', key: ch }); }
    for (let i = 0; i < ev.length; i += 40) peer.sendControl({ t: 'in', e: ev.slice(i, i + 40) });
    toast(`Typed ${text.length} characters on the remote computer.`);
  }

  $('bQual').onclick = () => toggleMenu($('bQual'), 'mQual', m => {
    const opt = (k, l, d) => `<button data-q="${k}" class="${quality === k ? 'sel' : ''}">${l} <kbd>${d}</kbd></button>`;
    m.innerHTML = '<h4>Picture Quality</h4>' + opt('auto', 'Automatic', 'Adapts to your internet') + opt('high', 'Best Quality', 'Sharpest text') +
      opt('balanced', 'Balanced', 'Good for most') + opt('speed', 'Fastest', 'Slow connections') +
      `<h4>View</h4><button data-v="fit" class="${viewMode === 'fit' ? 'sel' : ''}">Fit To Window</button><button data-v="actual" class="${viewMode === 'actual' ? 'sel' : ''}">Actual Size</button>`;
    m.onclick = e => {
      const b = e.target.closest('button'); if (!b) return; closeMenus();
      if (b.dataset.q) { quality = b.dataset.q; peer.sendControl({ t: 'quality', preset: quality }); toast('Quality: ' + b.textContent.replace(/\s{2,}.*/, '')); }
      if (b.dataset.v) { viewMode = b.dataset.v; stage.classList.toggle('actual', viewMode === 'actual'); }
    };
  });
  $('bRecon').onclick = () => reconnect(false);
  $('bFiles').onclick = () => openPanel(panel === 'files' ? null : 'files');
  $('bChat').onclick = () => openPanel(panel === 'chat' ? null : 'chat');
  $('panelClose').onclick = () => openPanel(null);

  function openPanel(which) {
    panel = which;
    document.body.classList.toggle('panel-open', !!which);
    $('paneFiles').classList.toggle('show', which === 'files'); $('paneChat').classList.toggle('show', which === 'chat');
    $('bFiles').classList.toggle('active', which === 'files'); $('bChat').classList.toggle('active', which === 'chat');
    $('panelTitle').textContent = which === 'files' ? 'File Transfer' : 'Chat';
    if (which === 'chat') { unread = 0; $('chatBadge').style.display = 'none'; setTimeout(() => $('msg').focus(), 30); }
    if (which === 'files' && !remoteEntries.length) loadRemote(remotePath);
    if (!which) video.focus();
  }

  // ---------- chat ----------
  function addMsg(text, who) {
    const d = document.createElement('div'); d.className = 'msg ' + (who || ''); d.textContent = text; $('chat').appendChild(d); $('chat').scrollTop = 1e9;
    if (!who && panel !== 'chat') { unread++; $('chatBadge').textContent = unread; $('chatBadge').style.display = 'inline-flex'; toast('New message: ' + text.slice(0, 80)); }
  }
  if (isMac) $('msg').addEventListener('keydown', async e => {
    if (!e.metaKey) return; const el = e.target;
    if (e.key === 'v') { e.preventDefault(); const t = await cr.call('clip:read'); el.setRangeText(t, el.selectionStart, el.selectionEnd, 'end'); }
    else if (e.key === 'c' || e.key === 'x') { const t = el.value.slice(el.selectionStart, el.selectionEnd); if (t) { e.preventDefault(); cr.call('clip:write', { text: t }); if (e.key === 'x') el.setRangeText('', el.selectionStart, el.selectionEnd, 'end'); } }
    else if (e.key === 'a') { e.preventDefault(); el.select(); }
  });
  $('compose').onsubmit = e => { e.preventDefault(); const t = $('msg').value.trim(); if (!t) return; peer.sendControl({ t: 'chat', text: t }); addMsg(t, 'me'); $('msg').value = ''; };

  // ---------- input capture ----------
  const typingInUi = () => { const a = document.activeElement; return a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA'); };
  function contentRect() {
    const r = video.getBoundingClientRect(), vw = video.videoWidth, vh = video.videoHeight;
    if (!vw || !vh) return null;
    if (viewMode === 'actual') return { left: r.left, top: r.top, width: vw, height: vh };
    const s = Math.min(r.width / vw, r.height / vh), w = vw * s, h = vh * s;
    return { left: r.left + (r.width - w) / 2, top: r.top + (r.height - h) / 2, width: w, height: h };
  }
  function norm(e) {
    const c = contentRect(); if (!c) return null;
    const x = (e.clientX - c.left) / c.width, y = (e.clientY - c.top) / c.height;
    return { x: Math.min(1, Math.max(0, x)), y: Math.min(1, Math.max(0, y)), inside: x >= 0 && x <= 1 && y >= 0 && y <= 1 };
  }
  const canControl = () => peer && info.allowControl && !ended && peer.control.readyState === 'open';
  // Computers on 1.4.5+ take mouse moves on the fast lane (numbered so late ones are skipped); older ones get them in order.
  let mouseSeq = 0;
  const seq = ev => (info.fastInput && /^(mm|md|mu)$/.test(ev.t) ? { ...ev, s: ++mouseSeq } : ev);
  function flushMove() {
    if (!pendingMove) return; const m = seq(pendingMove); pendingMove = null;
    if (info.fastInput) peer.sendFast({ t: 'in', e: [m] }); else peer.sendControl({ t: 'in', e: [m] });
  }
  function sendNow(ev) { const batch = []; if (pendingMove) { batch.push(seq(pendingMove)); pendingMove = null; } batch.push(seq(ev)); peer.sendControl({ t: 'in', e: batch }); }

  video.addEventListener('mousemove', e => {
    if (!canControl()) return; const p = norm(e); if (!p || !p.inside) return;
    pendingMove = { t: 'mm', x: +p.x.toFixed(5), y: +p.y.toFixed(5) };
    // send the first move right away, then at most one per ~8 ms (no waiting for the next screen refresh)
    const now = performance.now();
    if (now - lastMoveSent >= 8) { lastMoveSent = now; flushMove(); }
    else if (!rafQueued) { rafQueued = true; setTimeout(() => { rafQueued = false; lastMoveSent = performance.now(); flushMove(); }, 8 - (now - lastMoveSent)); }
  });
  let cmdAsCtrl = true; try { cmdAsCtrl = localStorage.getItem('cr_cmdAsCtrl') !== '0'; } catch (_) {}
  // On a Mac controlling Windows: the Command key acts as Ctrl (Cmd+C = Ctrl+C), like other remote tools.
  const mapCode = c => (isMac && cmdAsCtrl && info.platform === 'win32') ? (c === 'MetaLeft' ? 'ControlLeft' : c === 'MetaRight' ? 'ControlRight' : c) : c;
  let ctrlClick = false;
  const btnOf = e => (e.button === 0 && isMac && e.ctrlKey && (e.type === 'mousedown' ? (ctrlClick = true) : ctrlClick)) ? 2 : e.button === 2 ? 2 : e.button === 1 ? 1 : 0;
  video.addEventListener('mousedown', e => {
    video.focus(); closeMenus(); if (!canControl()) return; const p = norm(e); if (!p || !p.inside) return;
    e.preventDefault(); sendNow({ t: 'md', b: btnOf(e), x: p.x, y: p.y });
  });
  window.addEventListener('mouseup', e => { if (!canControl()) return; const p = norm(e); if (!p) return; sendNow({ t: 'mu', b: btnOf(e), x: p.x, y: p.y }); ctrlClick = false; });
  video.addEventListener('contextmenu', e => e.preventDefault());
  video.addEventListener('auxclick', e => e.preventDefault());
  video.addEventListener('wheel', e => {
    if (!canControl() || viewMode === 'actual' && e.shiftKey) return;
    e.preventDefault();
    const mul = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 800 : 1;
    sendNow({ t: 'wh', dy: Math.round(e.deltaY * mul * 1.2), dx: Math.round(e.deltaX * mul * 1.2) });
  }, { passive: false });

  window.addEventListener('keydown', e => {
    if (typingInUi()) return;
    if (e.code === 'F11') { e.preventDefault(); cr.call('win:fullscreen', {}); return; }
    if (!canControl()) return;
    e.preventDefault(); e.stopPropagation();
    const code = mapCode(e.code);
    pressed.add(code);
    sendNow({ t: 'kd', code, key: e.key });
  }, true);
  window.addEventListener('keyup', e => {
    if (typingInUi() && !pressed.has(e.code)) return;
    if (!canControl()) return;
    e.preventDefault(); const code = mapCode(e.code); pressed.delete(code);
    sendNow({ t: 'ku', code, key: e.key });
    // macOS never sends keyup for other keys while Cmd is held, so release them when Cmd goes up
    if (isMac && /^Meta/.test(e.code)) { for (const c of [...pressed]) if (!/^(Control|Shift|Alt)/.test(c)) { pressed.delete(c); sendNow({ t: 'ku', code: c }); } }
  }, true);
  function releaseAll() { if (peer && peer.control.readyState === 'open') { for (const c of pressed) peer.sendControl({ t: 'in', e: [{ t: 'ku', code: c }] }); peer.sendControl({ t: 'in', e: [{ t: 'release' }] }); } pressed.clear(); }
  window.addEventListener('blur', releaseAll);
  window.addEventListener('focus', () => pushClipboard(true));

  // ---------- clipboard ----------
  async function pushClipboard(force) {
    if (!peer || peer.control.readyState !== 'open' || !info.syncClipboard) return;
    const t = await cr.call('clip:read');
    if (lastClip === null && !force) { lastClip = t; return; }
    if (t && t !== lastClip && t.length < 1_000_000) { lastClip = t; peer.sendControl({ t: 'clip', text: t }); }
  }
  setInterval(() => pushClipboard(false), 1000);

  // ---------- quality indicator ----------
  setInterval(async () => {
    if (!peer || ended) return;
    const s = await peer.stats().catch(() => null); if (!s) return;
    const now = Date.now();
    let kbps = 0, loss = 0;
    if (statsPrev) {
      kbps = Math.max(0, (s.bytes - statsPrev.bytes) * 8 / (now - statsPrev.at));
      const dl = s.lost - statsPrev.lost, dr = s.received - statsPrev.received;
      loss = dl + dr > 0 ? dl / (dl + dr) : 0;
    }
    statsPrev = { ...s, at: now };
    const rtt = s.rtt != null ? Math.round(s.rtt * 1000) : null;
    const level = rtt == null ? '' : (rtt < 90 && loss < 0.01) ? 'good' : (rtt < 220 && loss < 0.05) ? 'fair' : 'poor';
    $('qDot').className = 'dot ' + level;
    $('qText').textContent = rtt == null ? '—' : `${rtt} ms · ${Math.round(s.fps || 0)} fps`;
    $('qual').title = `Connection: ${level || 'measuring'}\nDelay: ${rtt ?? '—'} ms\nFrame rate: ${Math.round(s.fps || 0)} fps\nData rate: ${(kbps / 1000).toFixed(1)} Mbps\nPicture: ${s.width}×${s.height}\nRoute: ${s.relay ? 'Relayed (TURN)' : 'Direct peer-to-peer'}`;
    $('peerSub').textContent = `${s.relay ? 'Relayed' : 'Direct'} · ${fmtDur(now - S.start)} · v${info.version || '?'}`;
    $('peerSub').title = `Their Carbon Remote: ${info.version || 'older than 1.4.2'}\nYour Carbon Remote: ${S.version || '?'}`;
  }, 1000);

  // ---------- files ----------
  const sepFor = () => info.platform === 'win32' ? '\\' : '/';
  const rjoin = (base, rel) => { const sep = sepFor(); return base.replace(/[\\/]+$/, '') + sep + rel.split(/[\\/]+/).join(sep); };
  async function loadRemote(p) {
    if (!rpc) return;
    $('flist').innerHTML = '<div class="empty">Loading…</div>';
    try {
      const r = await rpc.call('list', { path: p });
      remotePath = r.path; remoteEntries = r.entries.filter(x => !x.hidden); selected.clear();
      $('fPathInput').value = remotePath || 'Places on the remote computer';
      $('fUp').dataset.parent = r.parent == null ? '' : r.parent;
      renderList();
    } catch (e) { $('flist').innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
  }
  function renderList() {
    if (!remoteEntries.length) { $('flist').innerHTML = '<div class="empty">This folder is empty.</div>'; return; }
    $('flist').innerHTML = remoteEntries.map((x, i) => `<div class="fitem ${x.dir ? 'dir' : ''} ${selected.has(i) ? 'sel' : ''}" data-i="${i}" title="${esc(x.path)}">
      ${icon(x.dir ? (x.drive ? 'monitor' : 'folder') : 'file')}<span class="n">${esc(x.name)}</span><small>${x.dir ? '' : fmtBytes(x.size)}</small></div>`).join('');
  }
  $('flist').addEventListener('click', e => {
    const it = e.target.closest('.fitem'); if (!it) return; const i = +it.dataset.i;
    if (!e.ctrlKey && !e.metaKey) selected.clear();
    selected.has(i) ? selected.delete(i) : selected.add(i); renderList();
  });
  $('flist').addEventListener('dblclick', e => { const it = e.target.closest('.fitem'); if (!it) return; const x = remoteEntries[+it.dataset.i]; if (x.dir) loadRemote(x.path); });
  $('fUp').onclick = () => loadRemote($('fUp').dataset.parent || '');
  $('fHome').onclick = () => loadRemote('');
  $('fRefresh').onclick = () => loadRemote(remotePath);
  $('fPathInput').addEventListener('keydown', e => { if (e.key === 'Enter') loadRemote($('fPathInput').value.trim()); });

  const transfers = [];
  let queueRunning = false;
  function addTransfer(t) {
    t.id = 't' + Math.random().toString(36).slice(2); t.done = 0; t.state = 'queued'; transfers.unshift(t);
    const el = document.createElement('div'); el.className = 'tr'; el.id = t.id;
    el.innerHTML = `<div class="row">${icon(t.dir === 'up' ? 'upload' : 'download')}<b title="${esc(t.name)}">${esc(t.name)}</b><button aria-label="Cancel">${icon('x')}</button></div>
      <div class="progress"><i></i></div><small>Waiting…</small>`;
    el.querySelector('button').onclick = () => cancelTransfer(t);
    $('transfers').prepend(el); t.el = el;
    return t;
  }
  function updateTransfer(t) {
    const pct = t.size ? Math.min(100, t.done / t.size * 100) : (t.state === 'done' ? 100 : 0);
    t.el.querySelector('i').style.width = pct + '%';
    let text;
    if (t.state === 'running') {
      const secs = (Date.now() - t.started) / 1000, speed = secs > 0.3 ? t.done / secs : 0;
      const eta = speed > 0 ? (t.size - t.done) / speed : 0;
      text = `${fmtBytes(t.done)} of ${fmtBytes(t.size)} · ${fmtBytes(speed)}/s · ${eta > 0 ? fmtDur(eta * 1000) + ' left' : ''}`;
    } else text = { queued: 'Waiting…', done: `Done · ${fmtBytes(t.size)}`, cancelled: 'Cancelled', error: 'Failed: ' + (t.error || '') }[t.state];
    t.el.querySelector('small').textContent = text;
    if (t.state !== 'running' && t.state !== 'queued') t.el.querySelector('button').style.visibility = 'hidden';
  }
  function cancelTransfer(t) {
    if (t.state === 'queued') { t.state = 'cancelled'; updateTransfer(t); return; }
    if (t.state !== 'running') return;
    t.cancelRequested = true;
    if (t.dir === 'up') rpc.cancelOutgoing(t.tid); else rpc.call('getAbort', { tid: t.tid }).catch(() => {});
  }
  async function runQueue() {
    if (queueRunning) return; queueRunning = true;
    try {
      let t;
      while ((t = transfers.slice().reverse().find(x => x.state === 'queued'))) {
        t.state = 'running'; t.started = Date.now(); t.tid = rpc.newTid();
        const tick = setInterval(() => updateTransfer(t), 400);
        try {
          if (t.dir === 'up') {
            await rpc.call('putBegin', { tid: t.tid, path: t.remote, size: t.size, name: t.name });
            const h = await cr.call('fs:open', { path: t.local, mode: 'r' });
            const ok = await rpc.streamOut(t.tid, h.id, n => { t.done = n; });
            if (ok) { await rpc.call('putEnd', { tid: t.tid, path: t.remote, name: t.name }); t.state = 'done'; }
            else { await rpc.call('putAbort', { tid: t.tid }); t.state = 'cancelled'; }
          } else {
            const h = await cr.call('fs:open', { path: t.local, mode: 'w' });
            rpc.acceptIn(t.tid, h.id, n => { t.done = n; });
            const wait = rpc.waitGet(t.tid);
            try {
              await rpc.call('getBegin', { tid: t.tid, path: t.remote, name: t.name });
              await wait; await rpc.finishIn(t.tid, false); t.state = 'done';
            } catch (e) { await rpc.finishIn(t.tid, true); throw e; }
          }
        } catch (e) { t.state = t.cancelRequested ? 'cancelled' : 'error'; t.error = e.message; }
        clearInterval(tick); updateTransfer(t);
        if (t.dir === 'up' && panel === 'files' && t.state === 'done' && !transfers.some(x => x.state === 'queued' && x.dir === 'up')) loadRemote(remotePath);
      }
    } finally { queueRunning = false; }
  }

  async function overwriteCheck(items, existsMap, where) {
    const clash = items.filter(i => existsMap[i.target] && existsMap[i.target].exists);
    if (!clash.length) return items;
    const r = await confirmBox({ title: 'Replace Existing Files?', ok: 'Replace', extra: 'Skip These', cancel: 'Cancel',
      body: `${clash.length} file${clash.length > 1 ? 's' : ''} already exist${clash.length > 1 ? '' : 's'} ${where}:<br><b>${clash.slice(0, 5).map(c => esc(c.name)).join('<br>')}</b>${clash.length > 5 ? '<br>…' : ''}` });
    if (r === 'ok') return items;
    if (r === 'extra') return items.filter(i => !clash.includes(i));
    return [];
  }
  // "Send To" box: after picking files, choose the folder on the other computer (their Downloads to start with),
  // open other folders, or make a new folder, then Send Here.
  async function sendToBox(count) {
    const picked = [...selected].map(i => remoteEntries[i]).filter(x => x && x.dir && !x.drive);
    let start = (picked.length === 1 && picked[0].path) || remotePath;
    if (!start) {
      try { const r = await rpc.call('list', { path: '' }); start = (r.entries.find(x => x.dir && /^downloads$/i.test(x.name)) || {}).path || ''; } catch (_) { start = ''; }
    }
    return new Promise(res => {
      const back = document.createElement('div'); back.className = 'modal-back';
      back.innerHTML = `<div class="modal card sendto" role="dialog" aria-modal="true">
        <h3>Send To</h3>
        <div class="muted">${count} item${count > 1 ? 's' : ''} from this computer will go to this folder on ${esc(S.peer.name)}:</div>
        <div class="st-path"><button class="btn sm" data-a="up" title="Up One Folder" aria-label="Up one folder">${icon('arrowUp') || '↑'}</button><b id="stPath"></b></div>
        <div class="st-list" id="stList"></div>
        <div class="st-new"><input id="stName" placeholder="New folder name" autocomplete="off" aria-label="New folder name"><button class="btn sm" data-a="mk">${icon('folder')}New Folder</button></div>
        <div class="actions"><button class="btn" data-a="cancel">Cancel</button><button class="btn primary" data-a="send">${icon('upload')}Send Here</button></div></div>`;
      document.body.appendChild(back);
      const q = sel => back.querySelector(sel);
      let cur = '', parent = '';
      async function go(p) {
        q('#stList').innerHTML = '<div class="muted">Loading…</div>';
        try {
          const r = await rpc.call('list', { path: p });
          cur = r.path || ''; parent = r.parent == null ? '' : r.parent;
          q('#stPath').textContent = cur || 'Places on the remote computer';
          const dirs = r.entries.filter(x => x.dir && !x.hidden);
          q('#stList').innerHTML = dirs.length ? dirs.map(x => `<div class="st-item" data-p="${esc(x.path)}">${icon(x.drive ? 'monitor' : 'folder')}<span>${esc(x.name)}</span></div>`).join('') : '<div class="muted">No folders inside. Files will go right here.</div>';
          q('[data-a="send"]').disabled = !cur; q('[data-a="mk"]').disabled = !cur; q('[data-a="up"]').disabled = !cur;
        } catch (e) { q('#stList').innerHTML = `<div class="muted">${esc(e.message)}</div>`; }
      }
      const done = v => { back.remove(); res(v); };
      back.addEventListener('click', async e => {
        const it = e.target.closest('.st-item'); if (it) return go(it.dataset.p);
        const a = e.target.closest('[data-a]'); if (!a || a.disabled) return;
        if (a.dataset.a === 'cancel') done(null);
        else if (a.dataset.a === 'send') done(cur);
        else if (a.dataset.a === 'up') go(parent);
        else if (a.dataset.a === 'mk') {
          const name = q('#stName').value.trim().replace(/[\\/:*?"<>|]+/g, '-').replace(/^\.+/, '');
          if (!name) { q('#stName').focus(); return toast('Type a name for the new folder.'); }
          const np = rjoin(cur, name);
          try { await rpc.call('mkdirp', { path: np }); q('#stName').value = ''; toast('Folder created: ' + name); go(np); }
          catch (err) { toast('Could not create the folder: ' + err.message, 5000); }
        }
      });
      q('#stName').addEventListener('keydown', e => { if (e.key === 'Enter') q('[data-a="mk"]').click(); });
      back.addEventListener('keydown', e => { if (e.key === 'Escape') done(null); });
      go(start);
    });
  }
  async function upload(paths, isFolders) {
    if (!info.allowFileTransfer) return toast('File transfer is turned off on the remote computer.');
    if (!paths || !paths.length) return;
    const dest = await sendToBox(paths.length);
    if (!dest) return;
    let items = [], dirs = [];
    for (const p of paths) {
      if (isFolders) {
        const w = await cr.call('fs:walk', { path: p });
        for (const f of w.files) items.push({ local: f.path, name: f.rel.replace(/\\/g, '/'), size: f.size });
        dirs.push(...w.dirs);
      } else {
        const st = (await cr.call('fs:stat', { paths: [p] }))[p];
        items.push({ local: p, name: p.split(/[\\/]/).pop(), size: st.size });
      }
    }
    items.forEach(i => { i.target = rjoin(dest, i.name); });
    const ex = items.length ? await rpc.call('stat', { paths: items.map(i => i.target) }) : {};
    items = await overwriteCheck(items, ex, 'on the remote computer');
    for (const d of dirs) await rpc.call('mkdirp', { path: rjoin(dest, d) }).catch(() => {});
    for (const i of items) addTransfer({ dir: 'up', name: i.name, local: i.local, remote: i.target, size: i.size });
    if (items.length) { toast(`Sending ${items.length} file${items.length > 1 ? 's' : ''} to ${dest}`, 4000); if (panel === 'files' && dest !== remotePath) loadRemote(dest); }
    transfers.forEach(updateTransfer);
    runQueue();
  }
  $('fUpload').onclick = async () => upload(await cr.call('dialog:pickFiles'), false);
  $('fUploadDir').onclick = async () => upload(await cr.call('dialog:pickFolders'), true);
  $('fDownload').onclick = async () => {
    if (!info.allowFileTransfer) return toast('File transfer is turned off on the remote computer.');
    const sel = [...selected].map(i => remoteEntries[i]).filter(x => x && !x.place && !x.drive);
    if (!sel.length) return toast('Select files or folders on the remote computer first.');
    const dir = await cr.call('dialog:pickSaveDir'); if (!dir) return; lastLocalDir = dir;
    return download(sel, dir);
  };
  async function download(sel, dir) {
    let items = [];
    for (const x of sel) {
      if (x.dir) { const w = await rpc.call('walk', { path: x.path }); for (const f of w.files) items.push({ remote: f.path, name: f.rel.replace(/\\/g, '/'), size: f.size }); }
      else items.push({ remote: x.path, name: x.name, size: x.size });
    }
    for (const i of items) i.target = await cr.call('fs:join', { parts: [dir, ...i.name.split('/')] });
    const ex = await cr.call('fs:stat', { paths: items.map(i => i.target) });
    items = await overwriteCheck(items, ex, 'on this computer');
    for (const i of items) addTransfer({ dir: 'down', name: i.name, local: i.target, remote: i.remote, size: i.size });
    transfers.forEach(updateTransfer);
    runQueue();
  }
  // drag & drop files from this computer onto the remote screen or panel
  document.addEventListener('dragover', e => e.preventDefault());
  document.addEventListener('drop', e => {
    e.preventDefault();
    const paths = [...(e.dataTransfer.files || [])].map(f => cr.pathForFile(f)).filter(Boolean);
    if (paths.length) { openPanel('files'); upload(paths, false); }
  });

  // ---------- connection lifecycle ----------
  async function start() {
    ended = false; connectedOnce = false; statsPrev = null; badSince = 0;
    if (peer) { try { peer.pc.close(); } catch (_) {} }
    S = await cr.call('session:init');
    if (!S) return;
    if (S.startPanel === 'files' && !panel) setTimeout(() => openPanel('files'), 300);
    if (S.resumeToken) cr.call('session:rememberPeer', { deviceId: S.peer.deviceId, token: S.resumeToken });
    document.title = `${S.peer.name} — Carbon Remote`;
    if (S.test) window.__crTest = { upload, download, loadRemote, transfers, getInfo: () => info, getPeer: () => peer, setRemote: p => loadRemote(p), openPanel };
    $('peerName').textContent = S.peer.name; $('peerSub').textContent = 'Connecting';
    overlay('busy', 'Connecting…', `Setting up a secure, encrypted connection to ${S.peer.name}.`);
    peer = CRPeer.createPeer({
      iceServers: S.iceServers, role: 'operator',
      onTrack: e => {
        video.srcObject = e.streams[0] || new MediaStream([e.track]);
        try { e.receiver.playoutDelayHint = 0; e.receiver.jitterBufferTarget = 0; } catch (_) {}
        video.play().catch(() => {});
      },
      onState: (st, ice) => {
        if (st === 'connected') { connectedOnce = true; badSince = 0; autoTries = 0; overlay(null); $('peerDot').className = 'dot on'; peer.securityCode().then(c => { if (c) $('secCode').textContent = c; }); video.focus(); }
        else if ((st === 'disconnected' || st === 'failed' || ice === 'disconnected') && !ended) {
          if (!badSince) badSince = Date.now();
          $('peerDot').className = 'dot';
          overlay('busy', 'Reconnecting…', 'The connection was interrupted. Trying to restore it automatically.', [{ label: 'Disconnect', onClick: () => $('bDisconnect').click() }]);
        }
      },
      onControl: onControl,
      onFilesMessage: m => rpc.handleMessage(m),
      onFilesBinary: b => rpc.handleBinary(b),
    });
    rpc = CRPeer.createFileRpc(peer, { serve: false });
    peer.control.onopen = () => { peer.sendControl({ t: 'refresh' }); if (quality !== 'auto') peer.sendControl({ t: 'quality', preset: quality }); };
    peer.files.onopen = () => { if (panel === 'files') loadRemote(remotePath); };
    await cr.call('session:ready');
  }
  // watchdog: if the peer link stays broken, start a fresh session automatically (resume token = no new prompt)
  setInterval(() => {
    if (ended || !badSince) return;
    if (Date.now() - badSince > (connectedOnce ? 15000 : 30000) && autoTries < 5) { autoTries++; reconnect(true); }
  }, 2000);

  async function reconnect(auto) {
    badSince = 0;
    overlay('busy', 'Reconnecting…', auto ? 'Restoring the connection automatically.' : 'Starting a fresh connection.');
    const r = await cr.call('session:reconnect');
    if (!r.ok) {
      ended = true;
      overlay('msg', 'Could Not Reconnect', r.error || 'The other computer did not answer.', [
        { label: 'Try Again', primary: true, onClick: () => reconnect(false) }, { label: 'Close', onClick: () => cr.call('win:close') }]);
    }
  }
  cr.on('session-replace', () => start());
  cr.on('signal', d => peer && peer.handleSignal(d).catch(err => console.error(err)));
  cr.on('session-ended', ({ reason }) => {
    ended = true; releaseAll();
    const texts = { 'host-ended': 'The person at the other computer ended the session.', disconnected: 'The other computer lost its connection.',
      'server-restart': 'The connection server restarted.' };
    const canRetry = reason !== 'host-ended';
    overlay('msg', 'Session Ended', texts[reason] || 'The remote session has ended.', [
      ...(canRetry ? [{ label: 'Reconnect', primary: true, onClick: () => reconnect(false) }] : []),
      { label: 'Close Window', primary: !canRetry, onClick: () => cr.call('win:close') }]);
  });

  function onControl(m) {
    switch (m.t) {
      case 'info': {
        info = { ...info, ...m };
        const broken = info.inputStatus && info.inputStatus.ok === false;
        // computers older than 1.4.2 don't report their version; before 1.4.1 their Windows mouse/keyboard helper was broken
        const old = info.platform === 'win32' && !info.version;
        $('viewonly').textContent = broken ? 'Remote control is not working on that computer: ' + info.inputStatus.error
            + (old ? ' It may still have an older Carbon Remote: ask them to close and reopen Carbon Remote (it updates itself in about a minute), then reconnect.' : ' Ask them to open Carbon Remote → Settings → Test Remote Control.')
          : 'View Only — the other person paused remote control';
        $('viewonly').style.display = info.allowControl && !broken ? 'none' : 'block';
        if (!info.allowControl) releaseAll();
        break;
      }
      case 'pointer': { const ok = /^(default|text|wait|crosshair|nwse-resize|nesw-resize|ew-resize|ns-resize|move|not-allowed|pointer|progress|help)$/.test(m.shape);
        video.style.cursor = ok ? m.shape : 'default'; break; }
      case 'chat': addMsg(String(m.text || '')); break;
      case 'clip': if (typeof m.text === 'string') { lastClip = m.text; cr.call('clip:write', { text: m.text }); } break;
      case 'comboResult': { comboWait.delete(m.id); if (m.note) toast(m.note, 5000); else if (!m.ok) toast('That key combination could not be sent.'); break; }
    }
  }

  start();
})();
