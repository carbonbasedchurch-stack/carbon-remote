// Carbon Remote dashboard
/* global cr, icon, esc, fmtId, fmtDur, toast, confirmBox */
(async function () {
  const $ = id => document.getElementById(id);
  let st = await cr.call('state:get');
  let view = 'home', devices = [], devTab = 'all', connecting = false, connMode = 'code', connType = 'control';

  const NAV = { home: ['home', 'Home'], devices: ['devices', 'Devices'], history: ['history', 'History'], settings: ['settings', 'Settings'], account: ['user', 'Account'] };
  document.querySelectorAll('#nav a').forEach(a => {
    const [ic, label] = NAV[a.dataset.view]; a.innerHTML = icon(ic) + label; a.tabIndex = 0;
    a.onclick = () => go(a.dataset.view); a.onkeydown = e => { if (e.key === 'Enter') go(a.dataset.view); };
  });
  function go(v) { view = v; document.querySelectorAll('#nav a').forEach(a => a.classList.toggle('active', a.dataset.view === v)); render(); }

  function promptBox({ title, label, value = '', type = 'text', ok = 'Save', hint = '' }) {
    return new Promise(res => {
      const back = document.createElement('div'); back.className = 'modal-back';
      back.innerHTML = `<form class="modal card" role="dialog" aria-modal="true"><h3>${esc(title)}</h3>${hint ? `<p class="hint">${hint}</p>` : ''}
        <label class="field">${esc(label)}</label><input class="input" type="${type}" value="${esc(value)}" maxlength="80" required>
        <div class="actions"><button type="button" class="btn" data-x>Cancel</button><button class="btn primary">${esc(ok)}</button></div></form>`;
      const f = back.querySelector('form'), inp = back.querySelector('input');
      back.querySelector('[data-x]').onclick = () => { back.remove(); res(null); };
      f.onsubmit = e => { e.preventDefault(); back.remove(); res(inp.value); };
      document.body.appendChild(back); inp.focus(); inp.select();
    });
  }

  function statusBar() {
    let b = document.getElementById('statusbar');
    if (!b) { b = document.createElement('div'); b.id = 'statusbar'; document.querySelector('.app').appendChild(b); }
    const live = st.activeSessions.length;
    b.innerHTML = `<span class="dot ${st.online ? 'on' : ''}"></span>${st.online ? (live ? `In a remote session (${live})` : 'Ready To Connect (Secure Connection)') : 'Not Ready — Connecting To The Carbon Remote Server…'}`;
  }
  function foot() {
    statusBar();
    $('foot').innerHTML = `<div style="display:flex;align-items:center;gap:8px;margin-bottom:4px"><span class="dot ${st.online ? 'on' : ''}"></span><b>${st.online ? 'Ready To Connect' : 'Connecting To Server…'}</b></div>
      ${st.user ? `Signed in as ${esc(st.user.name)}` : 'Not signed in'}<br>Version ${esc(st.version)}`;
  }

  async function loadDevices() {
    if (!st.user) { devices = []; return; }
    const r = await cr.call('api', { path: '/api/devices' });
    devices = r.ok ? r.data.devices : [];
  }

  // ---------------- HOME ----------------
  function homeHtml() {
    const live = st.activeSessions.find(s => s.role === 'host');
    return `
      ${live ? `<div class="banner live">${icon('shield')} ${esc(live.peer.user || live.peer.name)} is connected to this computer right now. Use the red bar at the top of your screen to end it.</div>` : ''}
      <div class="tv">
        <section class="tv-col">
          ${st.platform === 'darwin' ? `<h2 class="tv-h">This Mac</h2>
          <p class="hint">This Mac can see and control Windows computers. Use <b>Control Remote Computer</b> on the right to connect.</p>
          <div class="tv-field"><label>Your ID</label><div class="tv-val" id="myId">${fmtId(st.deviceId)}</div><button class="icon-btn" id="copyId" title="Copy ID" aria-label="Copy ID">${icon('copy')}</button></div>
          <p class="hint" style="margin-top:14px">Letting other people control this Mac is coming in a future update.</p>
          <span id="myName" hidden></span><span id="myCode" hidden></span><button id="renameMe" hidden></button><button id="newCode" hidden></button><button id="copyCode" hidden></button><button id="goUnattended" hidden></button>
          ` : `<h2 class="tv-h">Allow Remote Control</h2>
          <p class="hint">Tell your partner the following ID and access code if you would like to allow remote control of <b id="myName">${esc(st.deviceName)}</b> <button class="link" id="renameMe">Rename</button></p>
          <div class="tv-field"><label>Your ID</label><div class="tv-val" id="myId">${fmtId(st.deviceId)}</div><button class="icon-btn" id="copyId" title="Copy ID" aria-label="Copy ID">${icon('copy')}</button></div>
          <div class="tv-field"><label>Access Code</label><div class="tv-val" id="myCode">${esc(st.accessCode)}</div>
            <button class="icon-btn" id="newCode" title="Make A New Code" aria-label="Make a new code">${icon('refresh')}</button><button class="icon-btn" id="copyCode" title="Copy Access Code" aria-label="Copy access code">${icon('copy')}</button></div>
          <div class="tv-sep"></div>
          <h3 class="tv-h3">Unattended Access</h3>
          <div class="tv-check"><span class="ck ${st.settings.startWithWindows ? 'on' : ''}">${st.settings.startWithWindows ? '✓' : ''}</span>Start Carbon Remote with Windows</div>
          <div class="tv-check"><span class="ck ${st.settings.unattended ? 'on' : ''}">${st.settings.unattended ? '✓' : ''}</span>${st.settings.unattended ? 'Unattended access is on' : 'Grant easy access to this computer'} <button class="link" id="goUnattended">${st.settings.unattended ? 'Manage' : 'Set Up'}</button></div>`}
        </section>
        <section class="tv-col">
          <h2 class="tv-h">Control Remote Computer</h2>
          <form id="connForm">
            <label class="field" for="cId">Partner ID</label>
            <input class="input big-input" id="cId" inputmode="numeric" placeholder="Enter partner ID" autocomplete="off" list="recentIds">
            <datalist id="recentIds">${st.recent.map(r => `<option value="${fmtId(r.deviceId)}">${esc(r.name)}</option>`).join('')}</datalist>
            <div class="tv-radios" role="radiogroup" aria-label="Connection type">
              <label><input type="radio" name="ctype" value="control" ${connType === 'control' ? 'checked' : ''}> Remote Control</label>
              <label><input type="radio" name="ctype" value="files" ${connType === 'files' ? 'checked' : ''}> File Transfer</label>
            </div>
            <div class="seg" role="tablist"><button type="button" data-m="code" class="${connMode === 'code' ? 'on' : ''}">Access Code</button><button type="button" data-m="password" class="${connMode === 'password' ? 'on' : ''}">Unattended Password</button><button type="button" data-m="account" class="${connMode === 'account' ? 'on' : ''}">My Computer</button></div>
            <div class="form-row" id="secretRow"><input class="input big-input" id="cSecret" autocomplete="off"></div>
            <div style="display:flex;gap:10px;align-items:center" id="connActs"></div>
            <div class="err" id="connErr" role="alert"></div>
          </form>
        </section>
      </div>
      <div class="grid2" style="margin-top:18px">
        <section class="card"><div class="head"><h2>${icon('signal')} Active Sessions</h2></div><div class="list" id="sessList"></div></section>
        <section class="card"><div class="head"><h2>${icon('history')} Recent Connections</h2></div><div class="list" id="recentList"></div></section>
      </div>
      <section class="card" style="margin-top:18px"><div class="head"><h2>${icon('devices')} My Online Computers</h2><button class="btn sm" id="toDevices">See All Devices</button></div><div class="list" id="onlineList"></div></section>
      <div style="height:44px"></div>`;
  }
  function setConnMode(m) {
    connMode = m;
    document.querySelectorAll('.seg button').forEach(b => b.classList.toggle('on', b.dataset.m === m));
    const row = $('secretRow'), inp = $('cSecret');
    row.style.display = m === 'account' ? 'none' : '';
    inp.type = m === 'password' ? 'password' : 'text';
    inp.placeholder = m === 'password' ? 'Unattended password' : 'Access code (e.g. K7M2QX)';
    inp.style.letterSpacing = m === 'password' ? '1px' : '';
    inp.value = '';
    $('connErr').textContent = m === 'account' ? '' : '';
    if (m === 'account') $('connErr').innerHTML = '<span class="muted">For computers signed in to your account. The other computer still asks to accept unless you turned on unattended access there.</span>';
  }
  function connActs() {
    $('connActs').innerHTML = connecting
      ? `<div class="waiting"><span class="spin"></span>Waiting for the other computer to accept…</div><button type="button" class="btn" id="cancelConn">Cancel</button>`
      : `<button class="btn primary lg" id="connBtn" style="min-width:180px" ${st.online ? '' : 'disabled'}>${icon('link')}Connect</button>${st.online ? '' : '<span class="muted">Waiting for the server…</span>'}`;
    if ($('cancelConn')) $('cancelConn').onclick = () => cr.call('connect:cancel');
  }
  async function doConnect(deviceId, opts = {}) {
    if (connecting) return;
    connecting = true; if (view === 'home') { connActs(); $('connErr').textContent = ''; }
    const r = await cr.call('connect', { deviceId, ...opts });
    connecting = false;
    if (view === 'home') { connActs(); if (!r.ok && r.error !== 'Cancelled.') $('connErr').textContent = r.error; }
    else if (!r.ok && r.error !== 'Cancelled.') toast(r.error, 5000);
    if (r.ok && view === 'home') { $('cSecret').value = ''; }
  }
  function bindHome() {
    $('renameMe').onclick = async () => { const n = await promptBox({ title: 'Rename This Computer', label: 'Computer name', value: st.deviceName }); if (n) cr.call('device:rename', { name: n }); };
    $('copyId').onclick = () => { navigator.clipboard.writeText(String(st.deviceId || '')); toast('Device ID copied'); };
    $('copyCode').onclick = () => { navigator.clipboard.writeText(st.accessCode); toast('Access code copied'); };
    $('newCode').onclick = () => cr.call('code:refresh');
    $('toDevices').onclick = () => go('devices');
    $('goUnattended').onclick = () => go('settings');
    document.querySelectorAll('input[name="ctype"]').forEach(r => r.onchange = () => { connType = r.value; });
    document.querySelectorAll('.seg button').forEach(b => b.onclick = () => setConnMode(b.dataset.m));
    setConnMode(connMode);
    $('cId').addEventListener('input', e => { const d = e.target.value.replace(/\D/g, '').slice(0, 9); e.target.value = d.replace(/(\d{3})(?=\d)/g, '$1 '); });
    $('connForm').onsubmit = e => {
      e.preventDefault();
      const id = $('cId').value.replace(/\D/g, ''), sec = $('cSecret').value.trim();
      if (id.length !== 9) return ($('connErr').textContent = 'Enter the 9-digit Device ID shown on the other computer.');
      if (connMode === 'code' && !sec) return ($('connErr').textContent = 'Enter the access code shown on the other computer.');
      if (connMode === 'password' && !sec) return ($('connErr').textContent = 'Enter the unattended password for that computer.');
      doConnect(id, { ...(connMode === 'code' ? { code: sec } : connMode === 'password' ? { password: sec } : {}), files: connType === 'files' });
    };
    connActs(); homeLists();
  }
  function homeLists() {
    if (!$('sessList')) return;
    $('sessList').innerHTML = st.activeSessions.length ? st.activeSessions.map(s => `<div class="row"><div class="ico">${icon(s.role === 'host' ? 'shield' : 'monitor')}</div>
      <div class="meta"><b>${s.role === 'host' ? `${esc(s.peer.user || s.peer.name)} is controlling this computer` : `Controlling ${esc(s.peer.name)}`}</b><small>ID ${fmtId(s.peer.deviceId)} · <span data-since="${s.start}">${fmtDur(Date.now() - s.start)}</span></small></div>
      <div class="acts">${s.role === 'operator' ? `<button class="btn sm" data-focus="${s.id}">Open</button>` : ''}<button class="btn sm danger" data-end="${s.id}">${s.role === 'host' ? 'End Access' : 'Disconnect'}</button></div></div>`).join('')
      : '<div class="empty">No remote sessions right now.</div>';
    $('recentList').innerHTML = st.recent.length ? st.recent.slice(0, 6).map(r => `<div class="row"><div class="ico">${icon('monitor')}</div>
      <div class="meta"><b>${esc(r.name)}</b><small>ID ${fmtId(r.deviceId)} · ${new Date(r.lastConnected).toLocaleString()}</small></div>
      <div class="acts"><button class="btn sm primary" data-use="${r.deviceId}">Connect</button><button class="btn sm ghost" data-forget="${r.deviceId}" title="Remove from list" aria-label="Remove ${esc(r.name)} from list">${icon('x')}</button></div></div>`).join('')
      : '<div class="empty">Computers you connect to will appear here.</div>';
    const others = devices.filter(d => d.id !== st.deviceId && d.online);
    $('onlineList').innerHTML = !st.user ? `<div class="empty">Sign in to see all your computers in one place and connect to them quickly. <br><br><button class="btn primary" id="goAcct">Sign In Or Create Account</button></div>`
      : others.length ? others.map(devRow).join('') : '<div class="empty">None of your other computers are online right now.</div>';
    if ($('goAcct')) $('goAcct').onclick = () => go('account');
  }
  function devRow(d) {
    const me = d.id === st.deviceId;
    return `<div class="row"><div class="ico">${icon('monitor')}</div>
      <div class="meta"><b>${esc(d.name)}${me ? ' <span class="pill">This Computer</span>' : ''}</b><small><span class="dot ${d.online ? 'on' : ''}"></span> ${d.online ? (d.inSession ? 'Online · In a session' : 'Online') : 'Offline · last seen ' + new Date(d.lastSeen).toLocaleString()} · ID ${fmtId(d.id)}</small></div>
      <div class="acts">${!me && d.online ? `<button class="btn sm primary" data-acct="${d.id}">Connect</button>` : ''}
        <button class="btn sm" data-rename="${d.id}" data-name="${esc(d.name)}">${icon('edit')}Rename</button>
        <button class="btn sm ghost" data-remove="${d.id}" data-name="${esc(d.name)}" title="Remove from account" aria-label="Remove ${esc(d.name)}">${icon('trash')}</button></div></div>`;
  }

  // global click handling for list actions
  document.addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.end) cr.call('session:end', { sessionId: b.dataset.end, reason: st.activeSessions.find(s => s.id === b.dataset.end)?.role === 'host' ? 'host-ended' : 'operator-ended' });
    if (b.dataset.focus) cr.call('session:focus', { sessionId: b.dataset.focus });
    if (b.dataset.use) { if (view !== 'home') go('home'); $('cId').value = fmtId(b.dataset.use); if (connMode === 'account') setConnMode('code'); $('cSecret').focus(); }
    if (b.dataset.forget) cr.call('recent:remove', { deviceId: b.dataset.forget });
    if (b.dataset.acct) doConnect(b.dataset.acct, {});
    if (b.dataset.rename) {
      const n = await promptBox({ title: 'Rename Computer', label: 'Computer name', value: b.dataset.name }); if (!n) return;
      if (b.dataset.rename === st.deviceId) await cr.call('device:rename', { name: n });
      else { const r = await cr.call('api', { method: 'PATCH', path: '/api/devices/' + b.dataset.rename, body: { name: n } }); if (!r.ok) toast(r.error); }
      await loadDevices(); render();
    }
    if (b.dataset.remove) {
      const ok = await confirmBox({ title: 'Remove From Your Account?', danger: true, ok: 'Remove', body: `<b>${esc(b.dataset.name)}</b> will no longer appear in your devices and you won't be able to connect to it from your account. The computer itself keeps its Device ID and can be signed in again later.` });
      if (ok !== 'ok') return;
      const r = await cr.call('api', { method: 'DELETE', path: '/api/devices/' + b.dataset.remove }); if (!r.ok) toast(r.error);
      await loadDevices(); render();
    }
    if (b.dataset.untrust) { await cr.call('trusted:remove', { deviceId: b.dataset.untrust }); toast('Removed from trusted computers'); }
  });

  // ---------------- DEVICES ----------------
  function devicesHtml() {
    if (!st.user) return `<h1>Devices</h1><p class="lead">Your computers, their status and who you trust.</p>
      <section class="card"><div class="empty">Sign in on each of your computers to see them all here, with online and offline status.<br><br><button class="btn primary" id="goAcct2">Sign In Or Create Account</button></div></section>${trustedHtml()}`;
    const list = devices.filter(d => devTab === 'all' || (devTab === 'online' ? d.online : !d.online));
    const n = { all: devices.length, online: devices.filter(d => d.online).length, offline: devices.filter(d => !d.online).length };
    return `<h1>Devices</h1><p class="lead">All computers on your Carbon Remote account.</p>
      <section class="card"><div class="tabs" role="tablist">${['all', 'online', 'offline'].map(t => `<button data-tab="${t}" class="${devTab === t ? 'on' : ''}">${{ all: 'My Devices', online: 'Online', offline: 'Offline' }[t]} (${n[t]})</button>`).join('')}</div>
      <div class="list">${list.length ? list.map(devRow).join('') : '<div class="empty">No computers here.</div>'}</div></section>${trustedHtml()}`;
  }
  function trustedHtml() {
    return `<section class="card" style="margin-top:18px"><div class="head"><h2>${icon('shield')} Trusted Computers</h2><span class="pill ${st.settings.unattended ? 'on' : ''}">Unattended Access ${st.settings.unattended ? 'On' : 'Off'}</span></div>
      <p class="hint" style="margin-top:-6px">When unattended access is on, these computers can connect to this one without anyone here clicking Accept. A red bar is always shown while they are connected.</p>
      <div class="list">${st.trusted.length ? st.trusted.map(t => `<div class="row"><div class="ico">${icon('star')}</div><div class="meta"><b>${esc(t.name)}</b><small>${t.user ? esc(t.user) + ' · ' : ''}ID ${fmtId(t.deviceId)} · trusted ${new Date(t.addedAt).toLocaleDateString()}</small></div><div class="acts"><button class="btn sm" data-untrust="${t.deviceId}">Remove Trust</button></div></div>`).join('') : '<div class="empty">No trusted computers. You can trust a computer when you accept its connection request.</div>'}</div></section>`;
  }

  // ---------------- HISTORY ----------------
  async function historyHtml() {
    let rows = [], source = 'This computer';
    if (st.user) {
      const r = await cr.call('api', { path: '/api/history' });
      if (r.ok) {
        source = 'All your computers';
        const mine = new Set(devices.map(d => d.id));
        rows = r.data.sessions.map(s => ({ start: s.started_at, end: s.ended_at, reason: s.end_reason, mode: s.mode,
          text: mine.has(s.operator_id) && mine.has(s.host_id) ? `${s.operator_name} → ${s.host_name}` : mine.has(s.host_id) ? `${s.operator_user || s.operator_name} → ${s.host_name}` : `${s.operator_name} → ${s.host_name}`,
          dir: mine.has(s.host_id) && !mine.has(s.operator_id) ? 'Incoming' : mine.has(s.operator_id) && !mine.has(s.host_id) ? 'Outgoing' : 'Between my computers' }));
      }
    }
    if (!rows.length && !st.user) {
      const h = await cr.call('history:local');
      rows = h.map(x => ({ start: x.start, end: x.end, reason: x.reason, text: x.role === 'host' ? `${x.peerUser || x.peerName} → this computer` : `This computer → ${x.peerName}`, dir: x.role === 'host' ? 'Incoming' : 'Outgoing' }));
    }
    const reason = r => ({ 'host-ended': 'Ended by host', 'operator-ended': 'Disconnected', 'operator-closed': 'Window closed', disconnected: 'Connection lost', reconnect: 'Reconnected', 'server-restart': 'Server restart' }[r] || r || (r === null ? 'Active' : ''));
    return `<h1>Connection History</h1><p class="lead">Every remote session is logged. Showing: ${source}.</p>
      <section class="card">${rows.length ? `<table><thead><tr><th>Date</th><th>Direction</th><th>Session</th><th>Duration</th><th>Ended</th></tr></thead><tbody>
      ${rows.map(r => `<tr><td>${new Date(r.start).toLocaleString()}</td><td>${esc(r.dir)}</td><td>${esc(r.text)}</td><td>${r.end ? fmtDur(new Date(r.end) - new Date(r.start)) : '<span class="pill on">Active</span>'}</td><td>${esc(r.end ? reason(r.reason) : '')}</td></tr>`).join('')}
      </tbody></table>` : '<div class="empty">No sessions yet.</div>'}</section>`;
  }

  // ---------------- SETTINGS ----------------
  function sw(key, checked) { return `<label class="switch"><input type="checkbox" data-set="${key}" ${checked ? 'checked' : ''}><span></span></label>`; }
  function settingsHtml() {
    const s = st.settings;
    return `<h1>Settings</h1><p class="lead">You are always in control of who can reach this computer.</p>
      <div class="stack">
      <section class="card"><div class="head"><h2>${icon('lock')} Unattended Access</h2></div>
        <p class="hint" style="margin-top:-6px">Lets you reach this computer when no one is sitting at it (for example your office PC). It is off unless you turn it on here, and a red bar always shows while someone is connected.</p>
        <div class="setting"><div><b>Unattended Password</b><small>${st.hasUnattendedPassword ? 'A password is set. Anyone with this Device ID and password can connect without clicking Accept.' : 'No password set yet.'}</small></div>
          <div style="display:flex;gap:6px"><button class="btn sm" id="setPw">${st.hasUnattendedPassword ? 'Change Password' : 'Set Password'}</button>${st.hasUnattendedPassword ? '<button class="btn sm" id="clearPw">Remove</button>' : ''}</div></div>
        <div class="setting"><div><b>Allow Unattended Access</b><small>Turn on to accept the password above and your trusted computers automatically.</small></div>${sw('unattended', s.unattended)}</div>
        <div class="setting"><div><b>Auto-Accept My Own Computers</b><small>Computers signed in to your account connect without a prompt (needs unattended access on).</small></div>${sw('allowMyAccount', s.allowMyAccount)}</div>
      </section>
      <section class="card"><div class="head"><h2>${icon('shield')} When Someone Connects</h2></div>
        <div class="setting"><div><b>Allow Mouse And Keyboard Control</b><small>Turn off to only let people view your screen. You can change this during a session too.</small></div>${sw('allowControl', s.allowControl)}</div>
        <div class="setting"><div><b>Allow File Transfer</b><small>Let the connected person send files to and take files from this computer.</small></div>${sw('allowFileTransfer', s.allowFileTransfer)}</div>
        <div class="setting"><div><b>Share Clipboard</b><small>Copy on one computer and paste on the other.</small></div>${sw('syncClipboard', s.syncClipboard)}</div>
        <div class="setting"><div><b>New Access Code After Each Session</b><small>Old codes stop working once a session ends. Recommended.</small></div>${sw('rotateCodeAfterSession', s.rotateCodeAfterSession)}</div>
      </section>
      <section class="card"><div class="head"><h2>${icon('settings')} General</h2></div>
        <div class="setting"><div><b>${st.platform === 'darwin' ? 'Open At Login' : 'Start With Windows'}</b><small>Keeps this computer reachable after a restart. Carbon Remote runs quietly in the system tray.</small></div>${sw('startWithWindows', s.startWithWindows)}</div>
        <div class="setting"><div><b>Connection Server</b><small>Only change this if Carbon Based AI support asks you to.</small></div>
          <div style="display:flex;gap:6px;min-width:360px"><input class="input" id="srv" value="${esc(st.serverUrl)}" spellcheck="false"><button class="btn" id="srvSave">Save</button></div></div>
        <div class="setting"><div><b>Test Remote Control</b><small>Checks that this computer can be controlled remotely. Your mouse pointer will move a little by itself for a moment.</small></div>
          <div style="display:flex;gap:6px;align-items:center"><span id="testRes" class="muted"></span><button class="btn" id="selfTest">Run Test</button></div></div>
        <div class="setting"><div><b>Troubleshooting Logs</b><small>If Carbon Based AI support asks for logs, open this folder and send the file inside.</small></div><button class="btn" id="openLogs">Open Log Folder</button></div>
        <div class="setting"><div><b>Version</b><small>Carbon Remote ${esc(st.version)} · ${esc(st.platform)}</small></div></div>
      </section></div>`;
  }
  async function setPassword() {
    const pw = await promptBox({ title: 'Unattended Access Password', label: 'New password (at least 8 characters)', type: 'password', ok: 'Save Password',
      hint: 'Use a strong password you do not use anywhere else. It is stored only on this computer, in scrambled form.' });
    if (!pw) return;
    const pw2 = await promptBox({ title: 'Confirm Password', label: 'Type the password again', type: 'password', ok: 'Confirm' });
    if (pw2 == null) return;
    if (pw !== pw2) return toast('The passwords did not match. Please try again.');
    const r = await cr.call('unattended:setPassword', { password: pw });
    toast(r.ok ? 'Unattended password saved' : r.error);
  }

  // ---------------- ACCOUNT ----------------
  let acctTab = 'login';
  function accountHtml() {
    if (st.user) return `<h1>Account</h1><p class="lead">Your Carbon Remote account links all your computers together.</p>
      <div class="stack" style="max-width:640px">
      <section class="card"><div class="head"><h2>${icon('user')} ${esc(st.user.name)}</h2><div style="display:flex;gap:8px"><button class="btn primary" id="openDash">${icon('devices')}Open Web Dashboard</button><button class="btn" id="logout">Sign Out</button></div></div><p class="hint" style="margin:0">${esc(st.user.email)}<br>Signing out removes this computer from your account's device list.</p></section>
      <section class="card"><div class="head"><h2>${icon('lock')} Change Password</h2></div>
        <form id="pwForm"><div class="form-row"><label class="field">Current Password</label><input class="input" type="password" id="pwCur" required></div>
        <div class="form-row"><label class="field">New Password</label><input class="input" type="password" id="pwNew" minlength="8" required></div>
        <div class="form-row"><label class="field">Confirm New Password</label><input class="input" type="password" id="pwNew2" minlength="8" required></div>
        <button class="btn primary">Update Password</button><div class="err" id="pwErr"></div></form></section></div>`;
    return `<h1>Account</h1><p class="lead">An account is optional. It lets you see all your computers in one list and connect to them quickly.</p>
      <section class="card" style="max-width:520px">
        <div class="tabs"><button data-acct-tab="login" class="${acctTab === 'login' ? 'on' : ''}">Sign In</button><button data-acct-tab="register" class="${acctTab === 'register' ? 'on' : ''}">Create Account</button></div>
        <form id="authForm">
          ${acctTab === 'register' ? '<div class="form-row"><label class="field">Your Name</label><input class="input" id="aName" autocomplete="name" required></div>' : ''}
          <div class="form-row"><label class="field">Email</label><input class="input" type="email" id="aEmail" autocomplete="email" required></div>
          <div class="form-row"><label class="field">Password</label><input class="input" type="password" id="aPw" minlength="8" autocomplete="${acctTab === 'register' ? 'new-password' : 'current-password'}" required></div>
          <button class="btn primary lg" style="width:100%">${acctTab === 'register' ? 'Create Account' : 'Sign In'}</button>
          <div class="err" id="authErr" role="alert"></div>
        </form></section>`;
  }

  // ---------------- render ----------------
  async function render() {
    foot();
    const m = $('main');
    if (view === 'home') { m.innerHTML = homeHtml(); bindHome(); if (st.user) loadDevices().then(homeLists); }
    else if (view === 'devices') { await loadDevices(); m.innerHTML = devicesHtml(); }
    else if (view === 'history') { m.innerHTML = '<h1>Connection History</h1><p class="lead">Loading…</p>'; if (st.user && !devices.length) await loadDevices(); m.innerHTML = await historyHtml(); }
    else if (view === 'settings') m.innerHTML = settingsHtml();
    else if (view === 'account') m.innerHTML = accountHtml();
    bindCommon();
  }
  function bindCommon() {
    if ($('goAcct2')) $('goAcct2').onclick = () => go('account');
    document.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { devTab = b.dataset.tab; render(); });
    document.querySelectorAll('[data-set]').forEach(i => i.onchange = async () => {
      const r = await cr.call('settings:set', { key: i.dataset.set, value: i.checked });
      if (!r.ok) { i.checked = !i.checked; toast(r.error || 'Could not change that setting.'); if (i.dataset.set === 'unattended') setPassword(); }
    });
    if ($('setPw')) $('setPw').onclick = setPassword;
    if ($('openLogs')) $('openLogs').onclick = () => cr.call('logs:open');
    if ($('selfTest')) $('selfTest').onclick = async () => {
      $('selfTest').disabled = true; $('testRes').textContent = 'Testing…'; $('testRes').style.color = '';
      const r = await cr.call('input:selfTest');
      $('selfTest').disabled = false;
      $('testRes').textContent = r.ok ? 'Working ✓' : 'Problem: ' + r.error;
      $('testRes').style.color = r.ok ? 'var(--online)' : 'var(--danger)';
    };
    if ($('clearPw')) $('clearPw').onclick = async () => { if (await confirmBox({ title: 'Remove Unattended Password?', body: 'Unattended access will be turned off.', ok: 'Remove', danger: true }) === 'ok') cr.call('unattended:clear'); };
    if ($('srvSave')) $('srvSave').onclick = async () => { const r = await cr.call('server:set', { url: $('srv').value }); toast(r.ok ? 'Server saved. Reconnecting…' : r.error); };
    document.querySelectorAll('[data-acct-tab]').forEach(b => b.onclick = () => { acctTab = b.dataset.acctTab; render(); });
    if ($('authForm')) $('authForm').onsubmit = async e => {
      e.preventDefault(); $('authErr').textContent = '';
      const r = await cr.call('auth:login', { email: $('aEmail').value, password: $('aPw').value, name: $('aName') ? $('aName').value : undefined, register: acctTab === 'register' });
      if (!r.ok) $('authErr').textContent = r.error || 'Something went wrong.'; else { toast('Signed in. This computer is now on your account.'); go('home'); }
    };
    if ($('openDash')) $('openDash').onclick = () => cr.call('app:openDashboard');
    if ($('logout')) $('logout').onclick = async () => { await cr.call('auth:logout'); toast('Signed out'); render(); };
    if ($('pwForm')) $('pwForm').onsubmit = async e => {
      e.preventDefault(); $('pwErr').textContent = '';
      if ($('pwNew').value !== $('pwNew2').value) return ($('pwErr').textContent = 'The new passwords do not match.');
      const r = await cr.call('api', { method: 'POST', path: '/api/auth/password', body: { current: $('pwCur').value, next: $('pwNew').value } });
      if (!r.ok) $('pwErr').textContent = r.error || 'Could not change password.'; else { toast('Password updated'); e.target.reset(); }
    };
  }

  cr.on('state', ns => {
    const prev = st; st = ns; foot();
    if (view === 'home') {
      if (prev.online !== st.online || prev.deviceName !== st.deviceName || prev.deviceId !== st.deviceId || prev.accessCode !== st.accessCode || !!prev.user !== !!st.user ||
        prev.activeSessions.some(s => s.role === 'host') !== st.activeSessions.some(s => s.role === 'host')) {
        const id = $('cId') && $('cId').value, sec = $('cSecret') && $('cSecret').value, err = $('connErr') && $('connErr').innerHTML;
        render(); if (id) $('cId').value = id; if (sec) $('cSecret').value = sec; if (err) $('connErr').innerHTML = err;
      } else homeLists();
    } else if (view === 'settings' || view === 'account' || (view === 'devices' && JSON.stringify(prev.trusted) !== JSON.stringify(st.trusted))) render();
  });
  cr.on('devices-changed', async () => { await loadDevices(); if (view === 'home') homeLists(); if (view === 'devices') render(); });
  setInterval(() => document.querySelectorAll('[data-since]').forEach(el => el.textContent = fmtDur(Date.now() - +el.dataset.since)), 1000);
  render();
})();
