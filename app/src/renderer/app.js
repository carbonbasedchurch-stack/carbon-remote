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
  function go(v) { view = v; $('main').scrollTop = 0; document.querySelectorAll('#nav a').forEach(a => a.classList.toggle('active', a.dataset.view === v)); render(); }
  const applyTheme = t => { document.documentElement.dataset.theme = t || 'system'; };
  applyTheme(st.theme);
  const isMac = st.platform === 'darwin';
  const firstName = () => (st.user && st.user.name ? st.user.name.split(' ')[0] : '');
  const dayPart = () => { const h = new Date().getHours(); return h >= 5 && h < 12 ? 'morning' : h >= 12 && h < 18 ? 'afternoon' : 'evening'; };
  const greet = () => 'Good ' + dayPart();
  const NOTES = {
    morning: ['A fresh start. Who can you help today?', 'Coffee in hand? Your computers are ready when you are.', 'Morning! Everything is set up and secure.'],
    afternoon: ['Hope your day is going well. Help is one click away.', 'Need to reach the office PC? You are all set.', 'Your connection is secure and ready.'],
    evening: ['Winding down? Your computers are still just a click away.', 'Thanks for helping people today.', 'Evening! Everything is safe and ready.'],
  };
  const note = () => { const a = NOTES[dayPart()]; return a[new Date().getDate() % a.length]; };
  function heroArt(part) {
    const sky = part === 'evening'
      ? `<circle cx="292" cy="44" r="22" fill="#FFF4D6"/><circle cx="302" cy="38" r="20" fill="url(#hsky)"/>
         ${[[40, 30, 2], [90, 18, 1.5], [150, 40, 2.2], [210, 16, 1.6], [250, 70, 1.4], [330, 92, 1.8], [120, 76, 1.3], [20, 86, 1.6]].map(([x, y, r], i) => `<circle class="tw" style="animation-delay:${i * .37}s" cx="${x}" cy="${y}" r="${r}" fill="#fff"/>`).join('')}`
      : part === 'morning'
      ? `<g class="spin-slow" style="transform-origin:296px 112px">${Array.from({ length: 12 }, (_, i) => `<rect x="294" y="52" width="4" height="14" rx="2" fill="#FFD27A" opacity=".8" transform="rotate(${i * 30} 296 112)"/>`).join('')}</g>
         <circle cx="296" cy="112" r="34" fill="#FFC55C"/><circle cx="296" cy="112" r="26" fill="#FFD98A"/>`
      : `<circle cx="300" cy="46" r="28" fill="#FFD25E"/><circle cx="300" cy="46" r="38" fill="#FFD25E" opacity=".25"/>
         <g class="drift"><path d="M40 52a14 14 0 0 1 26-8 11 11 0 0 1 18 8 9 9 0 0 1-2 18H44a10 10 0 0 1-4-18z" fill="#fff" opacity=".95"/></g>
         <g class="drift d2"><path d="M180 30a10 10 0 0 1 19-6 8 8 0 0 1 13 6 7 7 0 0 1-1 13h-29a7 7 0 0 1-2-13z" fill="#fff" opacity=".85"/></g>`;
    const hill1 = part === 'evening' ? '#2B2068' : part === 'morning' ? '#C9B8FF' : '#B7A6FF';
    const hill2 = part === 'evening' ? '#3A2C86' : part === 'morning' ? '#E2D8FF' : '#D4C9FF';
    return `<svg class="hero-art" viewBox="0 0 360 200" aria-hidden="true">
      <defs><linearGradient id="hsky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${part === 'evening' ? '#2A1F6E' : '#fff'}" stop-opacity="${part === 'evening' ? 1 : 0}"/><stop offset="1" stop-color="${part === 'evening' ? '#3B2A8F' : '#fff'}" stop-opacity="${part === 'evening' ? 1 : 0}"/></linearGradient>
        <linearGradient id="hscr" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#7B5CFF"/><stop offset="1" stop-color="#14B8A6"/></linearGradient></defs>
      ${sky}
      <path class="hill2" d="M0 160 Q70 118 150 146 T300 136 T360 140 V200 H0z" fill="${hill2}"/>
      <path class="hill1" d="M0 176 Q90 146 180 170 T360 160 V200 H0z" fill="${hill1}"/>
      <path class="arc" d="M96 118 Q180 40 264 112" fill="none" stroke="${part === 'evening' ? '#B9A8FF' : '#7B5CFF'}" stroke-width="3" stroke-linecap="round" stroke-dasharray="2 9"/>
      <g class="heart"><circle cx="180" cy="74" r="15" fill="#fff"/><path d="M180 82l-7-7a4.5 4.5 0 0 1 7-5.6 4.5 4.5 0 0 1 7 5.6z" fill="#F43F5E"/></g>
      <g transform="translate(58 112)"><rect width="76" height="50" rx="8" fill="#fff"/><rect x="5" y="5" width="66" height="38" rx="4" fill="url(#hscr)"/>
        <path d="M30 14v18l5-4 4 8 4-2-4-8 6-1z" fill="#fff"/><rect x="26" y="50" width="24" height="5" rx="2" fill="#fff"/><rect x="18" y="55" width="40" height="5" rx="2.5" fill="#fff"/></g>
      <g transform="translate(228 106)"><rect width="70" height="46" rx="8" fill="#fff"/><rect x="5" y="5" width="60" height="34" rx="4" fill="url(#hscr)"/>
        <circle cx="35" cy="20" r="7" fill="#fff" opacity=".9"/><path d="M24 34a11 8 0 0 1 22 0z" fill="#fff" opacity=".9"/><rect x="-6" y="46" width="82" height="6" rx="3" fill="#fff"/></g>
    </svg>`;
  }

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
    b.innerHTML = `<span class="dot ${st.online ? 'on' : ''}"></span>${st.online ? (live ? `In A Remote Session (${live})` : 'Ready To Connect · Secure Connection') : 'Connecting To The Carbon Remote Server…'}<span class="sp">End-to-end encrypted · v${esc(st.uiVersion || st.version)}</span>`;
  }
  function foot() {
    statusBar();
    $('foot').innerHTML = `<div style="display:flex;align-items:center;gap:8px;margin-bottom:2px"><span class="dot ${st.online ? 'on' : ''}"></span><b>${st.online ? 'Ready To Connect' : 'Connecting…'}</b></div>
      ${st.user ? `Signed in as ${esc(st.user.name)}` : 'Not signed in'}
      <div class="theme-row" role="radiogroup" aria-label="Appearance">${[['light', 'sun', 'Light'], ['system', 'auto', 'Match My Computer'], ['dark', 'moon', 'Dark']].map(([t, ic, l]) =>
        `<button data-theme-set="${t}" class="${(st.theme || 'system') === t ? 'on' : ''}" title="${l}" aria-label="${l}" role="radio" aria-checked="${(st.theme || 'system') === t}">${icon(ic)}</button>`).join('')}</div>`;
    document.querySelectorAll('[data-theme-set]').forEach(b => b.onclick = async () => { st.theme = b.dataset.themeSet; applyTheme(st.theme); await cr.call('ui:theme', { theme: st.theme }); foot(); });
  }
  $('sideHelp').onclick = () => startHelpLink();

  // ---------------- UPDATES ----------------
  function updText(u) {
    if (!u) return 'Automatic updates work in the installed app.';
    return { idle: 'Not checked yet.', checking: 'Checking for updates…', latest: `You have the latest version (${esc(st.uiVersion || st.version)}).`,
      available: isMac ? (st.uiVersion === u.version ? `The new screens for ${esc(u.version)} are already in place. The full app download adds behind-the-scenes fixes.` : `Version ${esc(u.version)} is available.`) : `Version ${esc(u.version)} found. Getting it ready…`,
      downloading: `Downloading version ${esc(u.version)}… ${u.progress || 0}%`, ready: `Version ${esc(u.version)} is ready to install.`,
      installing: 'Installing the update…', error: 'Could not check for updates right now. It will try again later.' }[u.status] || '';
  }
  function updBanner() {
    const box = $('updSlot'); if (!box) return;
    const u = st.update;
    const show = u && (u.status === 'ready' || (isMac && u.status === 'available' && st.uiVersion !== u.version));
    box.innerHTML = show ? `<div class="banner info" style="justify-content:space-between;flex-wrap:wrap">
      <span style="display:flex;gap:10px;align-items:center">${icon('sparkle')} A new version of Carbon Remote (${esc(u.version)}) is ready.</span>
      <button class="btn primary sm" id="updNow">${u.status === 'ready' ? icon('refresh') + 'Restart To Update' : icon('download') + 'Download Update'}</button></div>` : '';
    if ($('updNow')) $('updNow').onclick = doUpdate;
  }
  async function doUpdate() {
    const r = await cr.call('update:install');
    if (r && r.error) toast(r.error, 5000);
    else if (r && r.opened) toast('Downloading the new version. Open it and drag Carbon Remote to Applications to replace the old one.', 7000);
    else toast('Updating… Carbon Remote will open again in a moment.', 5000);
  }

  // ---------------- QUICK HELP LINK (helper side) ----------------
  let helpTimer = null;
  async function startHelpLink() {
    if (view !== 'home') go('home');
    if (!st.online) return toast('Waiting for the internet connection…');
    const r = await cr.call('help:create');
    if (!r.ok) return toast(r.error || 'Could not make a help link.', 5000);
    st.helpInvite = { code: r.code, link: r.link, expires: r.expires };
    helpCard(); updBanner(); const c = $('helpCard'); if (c) c.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
  function helpCard() {
    const box = $('helpSlot'); if (!box) return;
    clearInterval(helpTimer);
    const h = st.helpInvite;
    if (!h) { box.innerHTML = ''; return; }
    const code = h.code.replace(/(\d{3})(\d{3})/, '$1 $2');
    box.innerHTML = `<section class="card helpcard" id="helpCard" style="margin-bottom:18px"><div class="hl-grid">
      <div class="hl-code"><small>Help Code</small><b>${code}</b></div>
      <div><h2><span class="hi">${icon('sparkle')}</span>Your Help Link Is Ready</h2>
        <p class="hint" style="margin:6px 0 0">Send this to the person you want to help. When they open it on their computer and click <b>Allow</b>, you connect automatically.</p>
        <div class="hl-link"><span>${esc(h.link)}</span><button class="btn sm primary" id="hlCopy">${icon('copy')}Copy Link</button></div>
        <div class="hl-acts"><button class="btn sm" id="hlMsg">${icon('message')}Copy Message</button><button class="btn sm" id="hlMail">${icon('mail')}Email It</button>
          <button class="btn sm" id="hlCancel">${icon('x')}Cancel Link</button></div>
        <div class="waiting" style="margin-top:14px"><span class="spin"></span><span>Waiting for them to open it · expires in <span id="hlLeft"></span></span></div>
      </div></div></section>`;
    $('hlCopy').onclick = async () => { await cr.call('help:share', { via: 'copy' }); toast('Help link copied. Paste it in a text or email.'); };
    $('hlMsg').onclick = async () => { await cr.call('help:share', { via: 'message' }); toast('Message copied, ready to paste.'); };
    $('hlMail').onclick = () => cr.call('help:share', { via: 'email' });
    $('hlCancel').onclick = async () => { await cr.call('help:cancel'); st.helpInvite = null; helpCard(); };
    const tick = () => { const ms = h.expires - Date.now(); if (ms <= 0) { cr.call('help:cancel'); st.helpInvite = null; return helpCard(); } if ($('hlLeft')) $('hlLeft').textContent = fmtDur(ms); };
    tick(); helpTimer = setInterval(tick, 1000);
  }
  cr.on('help-progress', p => {
    if (p.stage === 'connecting') toast(`${p.name} said yes. Connecting…`, 4000);
    if (p.stage === 'connected') toast(`Connected to ${p.name}`, 3000);
    if (p.stage === 'failed') toast(p.error || 'Could not connect.', 6000);
  });

  // ---------------- GET HELP (person who needs help) ----------------
  let helpModalOpen = false;
  function getHelpModal(prefill = '') {
    if (helpModalOpen) return; helpModalOpen = true;
    const back = document.createElement('div'); back.className = 'modal-back';
    const close = () => { back.remove(); helpModalOpen = false; };
    const step1 = () => {
      back.innerHTML = `<form class="modal" role="dialog" aria-modal="true" aria-labelledby="ghT"><h3 id="ghT">Get Help From Someone</h3>
        <p class="hint" style="margin:0">Type the 6-digit help code the other person sent you.</p>
        <div class="codein">${[0, 1, 2].map(i => `<input inputmode="numeric" maxlength="1" aria-label="Digit ${i + 1}">`).join('')}<span class="gap"></span>${[3, 4, 5].map(i => `<input inputmode="numeric" maxlength="1" aria-label="Digit ${i + 1}">`).join('')}</div>
        <div class="err" id="ghErr" role="alert" style="text-align:center"></div>
        <div class="actions"><button type="button" class="btn" data-x>Cancel</button><button class="btn primary" id="ghGo">Continue ${icon('arrowRight')}</button></div></form>`;
      const ins = [...back.querySelectorAll('.codein input')];
      const fill = v => { const d = String(v).replace(/\D/g, '').slice(0, 6); ins.forEach((x, i) => x.value = d[i] || ''); (ins[Math.min(d.length, 5)]).focus(); };
      ins.forEach((x, i) => {
        x.oninput = () => { const d = x.value.replace(/\D/g, ''); if (d.length > 1) return fill(ins.slice(0, i).map(y => y.value).join('') + d); x.value = d; if (d && ins[i + 1]) ins[i + 1].focus(); };
        x.onkeydown = e => { if (e.key === 'Backspace' && !x.value && ins[i - 1]) ins[i - 1].focus(); };
        x.onpaste = e => { e.preventDefault(); fill((e.clipboardData || {}).getData ? e.clipboardData.getData('text') : ''); };
      });
      back.querySelector('[data-x]').onclick = close;
      back.querySelector('form').onsubmit = async e => {
        e.preventDefault(); const code = ins.map(x => x.value).join('');
        if (code.length !== 6) return ($('ghErr').textContent = 'Enter all 6 digits.');
        $('ghGo').disabled = true; $('ghErr').textContent = '';
        const r = await cr.call('help:check', { code });
        if (!r.ok) { $('ghGo').disabled = false; $('ghErr').textContent = r.error; return; }
        step2(code, r.helper);
      };
      if (prefill) fill(prefill); else ins[0].focus();
    };
    const step2 = (code, h) => {
      const who = h.user || h.name;
      back.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="ghT2"><h3 id="ghT2">Allow ${esc(who)} To Help You?</h3>
        <div class="who"><div class="av">${esc(who.charAt(0).toUpperCase())}</div><div><b>${esc(who)}</b><br><small class="muted">${esc(h.name)} · ID ${fmtId(h.deviceId)}</small></div></div>
        <p class="hint">They will see your screen and can use your mouse and keyboard. A bar at the top of your screen shows they're connected, and you can end it any time.</p>
        <div class="err" id="ghErr2" role="alert"></div>
        <div class="actions"><button class="btn" data-x>Don't Allow</button><button class="btn primary" id="ghAllow">${icon('check')}Allow</button></div></div>`;
      back.querySelector('[data-x]').onclick = close;
      $('ghAllow').onclick = async () => {
        $('ghAllow').disabled = true;
        const r = await cr.call('help:allow', { code });
        if (!r.ok) { $('ghAllow').disabled = false; $('ghErr2').textContent = r.error; return; }
        back.innerHTML = `<div class="modal" role="dialog" aria-modal="true" style="text-align:center"><div class="spin" style="width:42px;height:42px;margin:6px auto 14px;border-width:4px"></div>
          <h3>${esc(who)} Is Connecting…</h3><p class="hint">You can keep using your computer. This window closes by itself.</p></div>`;
        setTimeout(close, 6000);
      };
    };
    document.body.appendChild(back); step1();
  }
  cr.on('help-code', code => getHelpModal(code));

  // ---------------- WELCOME / GREETING PAGE ----------------
  function welcome() {
    if ($('welcome')) return;
    const w = document.createElement('div'); w.id = 'welcome';
    w.innerHTML = `<div class="wel"><img class="logo" src="../../assets/logo.svg" alt="Carbon Remote">
      <h1>Welcome To <span>Carbon Remote</span></h1>
      <p class="lead">Help someone with their computer, or reach your own, from anywhere. What would you like to do first?</p>
      <div class="choices">
        <button class="choice" data-w="gethelp"><div class="qi c3">${icon('lifebuoy')}</div><b>I Need Help</b><small>Someone sent me a help link or code and I want them to help me.</small></button>
        <button class="choice" data-w="helplink"><div class="qi c1">${icon('handshake')}</div><b>I Want To Help Someone</b><small>Send a one-click help link. No IDs or codes to read over the phone.</small></button>
        <button class="choice" data-w="mine"><div class="qi c2">${icon('devices')}</div><b>Reach My Own Computers</b><small>Sign in on each computer to see them all and connect with one click.</small></button>
      </div>
      <button class="btn ghost skip" data-w="home">Skip, Take Me Home ${icon('arrowRight')}</button>
      <div class="trust"><span>${icon('lock')} End-to-end encrypted</span><span>${icon('shield')} Nothing happens without your OK</span><span>${icon('bolt')} Free to use</span></div></div>`;
    w.addEventListener('click', e => {
      const b = e.target.closest('[data-w]'); if (!b) return;
      w.remove(); cr.call('ui:welcomed'); st.welcomed = true;
      const a = b.dataset.w;
      if (a === 'gethelp') { go('home'); getHelpModal(); }
      else if (a === 'helplink') { go('home'); startHelpLink(); }
      else if (a === 'mine') go(st.user ? 'devices' : 'account');
      else go('home');
    });
    document.body.appendChild(w); w.querySelector('.choice').focus();
  }

  async function loadDevices() {
    if (!st.user) { devices = []; return; }
    const r = await cr.call('api', { path: '/api/devices' });
    devices = r.ok ? r.data.devices : [];
  }

  // ---------------- HOME ----------------
  function homeHtml() {
    const live = st.activeSessions.find(s => s.role === 'host');
    const name = firstName();
    return `
      <section class="hero t-${dayPart()}">
        <div class="hero-text">
          <span class="hero-kicker">${icon(dayPart() === 'evening' ? 'moon' : 'sun')}${new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</span>
          <h1>${greet()}${name ? ', ' + esc(name) : ''}!</h1>
          <p>${esc(note())}</p>
          <div class="hero-chips">
            <span class="hchip"><span class="dot ${st.online ? 'on' : ''}"></span>${st.online ? 'Ready To Connect' : 'Connecting…'}</span>
            <span class="hchip">${icon('lock')}End-To-End Encrypted</span>
            ${st.user ? `<span class="hchip" id="heroOnline" style="display:none">${icon('devices')}<span>My Computers</span></span>` : ''}
            ${st.activeSessions.length ? `<span class="hchip">${icon('signal')}${st.activeSessions.length} Active Session${st.activeSessions.length > 1 ? 's' : ''}</span>` : ''}
          </div>
        </div>
        ${heroArt(dayPart())}
      </section>
      ${live ? `<div class="banner live">${icon('shield')} ${esc(live.peer.user || live.peer.name)} is connected to this computer right now. Use the red bar at the top of your screen to end it.</div>` : ''}
      <div class="quick">
        <button class="qa" id="qaHelp"><div class="qi c1">${icon('handshake')}</div><div><b>Send A Help Link</b><small>They click your link and you're connected. No IDs to read out.</small></div><span class="pill new">New</span><span class="qa-bg">${icon('handshake')}</span></button>
        <button class="qa" id="qaGet"><div class="qi c3">${icon('lifebuoy')}</div><div><b>Get Help</b><small>Got a help code from someone? Enter it here.</small></div><span class="qa-bg">${icon('lifebuoy')}</span></button>
        <button class="qa" id="qaConnect"><div class="qi c2">${icon('link')}</div><div><b>Connect To A Computer</b><small>Use a Partner ID and access code or password.</small></div><span class="qa-bg">${icon('link')}</span></button>
      </div>
      <div id="updSlot"></div>
      <div id="helpSlot"></div>
      <div class="duo">
        <section class="card">
          <div class="head"><h2><span class="hi">${icon(isMac ? 'monitor' : 'shield')}</span>${isMac ? 'This Mac' : 'Allow Remote Control'}</h2>
            <span class="muted" style="font-size:13px"><span id="myName">${esc(st.deviceName)}</span> · <button class="link" id="renameMe">Rename</button></span></div>
          <div class="idbox"><div><label>Your ID</label><div class="val" id="myId">${fmtId(st.deviceId)}</div></div>
            <button class="icon-btn" id="copyId" title="Copy ID" aria-label="Copy ID">${icon('copy')}</button></div>
          ${isMac ? `<p class="hint">This Mac can see and control Windows computers. Letting others control this Mac is coming in a future update.</p>
            <span id="myCode" hidden></span><button id="newCode" hidden></button><button id="copyCode" hidden></button><button id="goUnattended" hidden></button>`
          : `<div class="idbox code"><div><label>Access Code</label><div class="val" id="myCode">${esc(st.accessCode)}</div></div>
            <button class="icon-btn" id="newCode" title="Make A New Code" aria-label="Make a new code">${icon('refresh')}</button><button class="icon-btn" id="copyCode" title="Copy Access Code" aria-label="Copy access code">${icon('copy')}</button></div>
          <p class="hint" style="margin:4px 0 10px">Give your ID and code to someone you trust so they can connect. The code changes after every session.</p>
          <div class="ua"><div><b>Unattended Access</b><br><small class="muted">${st.settings.unattended ? 'On · reachable with your password' : 'Off · reach this computer when nobody is here'}</small></div>
            <button class="btn sm" id="goUnattended">${st.settings.unattended ? 'Manage' : 'Set Up'}</button></div>`}
        </section>
        <section class="card" id="connCard">
          <div class="head"><h2><span class="hi">${icon('link')}</span>Control Remote Computer</h2></div>
          <form id="connForm">
            <label class="field" for="cId">Partner ID</label>
            <input class="input big-input" id="cId" inputmode="numeric" placeholder="Enter partner ID" autocomplete="off" list="recentIds">
            <datalist id="recentIds">${st.recent.map(r => `<option value="${fmtId(r.deviceId)}">${esc(r.name)}</option>`).join('')}</datalist>
            <div class="ctype" role="radiogroup" aria-label="Connection type">
              <label><input type="radio" name="ctype" value="control" ${connType === 'control' ? 'checked' : ''}>${icon('mouse')} Remote Control</label>
              <label><input type="radio" name="ctype" value="files" ${connType === 'files' ? 'checked' : ''}>${icon('folder')} File Transfer</label>
            </div>
            <div class="seg" role="tablist"><button type="button" data-m="code" class="${connMode === 'code' ? 'on' : ''}">Access Code</button><button type="button" data-m="password" class="${connMode === 'password' ? 'on' : ''}">Password</button><button type="button" data-m="account" class="${connMode === 'account' ? 'on' : ''}">My Computer</button></div>
            <div class="form-row" id="secretRow"><input class="input big-input" id="cSecret" autocomplete="off"></div>
            <div style="display:flex;gap:10px;align-items:center" id="connActs"></div>
            <div class="err" id="connErr" role="alert"></div>
          </form>
        </section>
      </div>
      <div class="grid2" style="margin-top:18px">
        <section class="card"><div class="head"><h2><span class="hi">${icon('signal')}</span>Active Sessions</h2></div><div class="list" id="sessList"></div></section>
        <section class="card"><div class="head"><h2><span class="hi">${icon('history')}</span>Recent Connections</h2></div><div class="list" id="recentList"></div></section>
      </div>
      <section class="card" style="margin-top:18px"><div class="head"><h2><span class="hi">${icon('devices')}</span>My Online Computers</h2><button class="btn sm" id="toDevices">See All Devices</button></div><div class="list" id="onlineList"></div></section>`;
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
    $('qaHelp').onclick = () => startHelpLink();
    $('qaGet').onclick = () => isMac ? toast('Getting help on a Mac is coming soon. A Mac can help Windows computers today.', 5000) : getHelpModal();
    $('qaConnect').onclick = () => { $('connCard').scrollIntoView({ behavior: 'smooth', block: 'center' }); $('cId').focus(); };
    helpCard();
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
    if ($('heroOnline')) { const n = devices.filter(d => d.id !== st.deviceId && d.online).length; $('heroOnline').lastElementChild.textContent = n === 1 ? '1 Other Computer Online' : `${n} Other Computers Online`; $('heroOnline').style.display = n ? '' : 'none'; }
    $('sessList').innerHTML = st.activeSessions.length ? st.activeSessions.map(s => `<div class="row"><div class="ico">${icon(s.role === 'host' ? 'shield' : 'monitor')}</div>
      <div class="meta"><b>${s.role === 'host' ? `${esc(s.peer.user || s.peer.name)} is controlling this computer` : `Controlling ${esc(s.peer.name)}`}</b><small>ID ${fmtId(s.peer.deviceId)} · <span data-since="${s.start}">${fmtDur(Date.now() - s.start)}</span></small></div>
      <div class="acts">${s.role === 'operator' ? `<button class="btn sm" data-focus="${s.id}">Open</button>` : ''}<button class="btn sm danger" data-end="${s.id}">${s.role === 'host' ? 'End Access' : 'Disconnect'}</button></div></div>`).join('')
      : `<div class="empty"><div class="ei">${icon('signal')}</div>No remote sessions right now.</div>`;
    $('recentList').innerHTML = st.recent.length ? st.recent.slice(0, 6).map(r => `<div class="row"><div class="ico">${icon('monitor')}</div>
      <div class="meta"><b>${esc(r.name)}</b><small>ID ${fmtId(r.deviceId)} · ${new Date(r.lastConnected).toLocaleString()}</small></div>
      <div class="acts"><button class="btn sm primary" data-use="${r.deviceId}">Connect</button><button class="btn sm ghost" data-forget="${r.deviceId}" title="Remove from list" aria-label="Remove ${esc(r.name)} from list">${icon('x')}</button></div></div>`).join('')
      : `<div class="empty"><div class="ei">${icon('history')}</div>Computers you connect to will appear here.</div>`;
    const others = devices.filter(d => d.id !== st.deviceId && d.online);
    $('onlineList').innerHTML = !st.user ? `<div class="empty"><div class="ei">${icon('devices')}</div>Sign in to see all your computers in one place and connect to them with one click.<br><br><button class="btn primary" id="goAcct">Sign In Or Create Account</button></div>`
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
    return `<section class="card" style="margin-top:18px"><div class="head"><h2><span class="hi">${icon('shield')}</span>Trusted Computers</h2><span class="pill ${st.settings.unattended ? 'on' : ''}">Unattended Access ${st.settings.unattended ? 'On' : 'Off'}</span></div>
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
      <section class="card"><div class="head"><h2><span class="hi">${icon('lock')}</span>Unattended Access</h2></div>
        <p class="hint" style="margin-top:-6px">Lets you reach this computer when no one is sitting at it (for example your office PC). It is off unless you turn it on here, and a red bar always shows while someone is connected.</p>
        <div class="setting"><div><b>Unattended Password</b><small>${st.hasUnattendedPassword ? 'A password is set. Anyone with this Device ID and password can connect without clicking Accept.' : 'No password set yet.'}</small></div>
          <div style="display:flex;gap:6px"><button class="btn sm" id="setPw">${st.hasUnattendedPassword ? 'Change Password' : 'Set Password'}</button>${st.hasUnattendedPassword ? '<button class="btn sm" id="clearPw">Remove</button>' : ''}</div></div>
        <div class="setting"><div><b>Allow Unattended Access</b><small>Turn on to accept the password above and your trusted computers automatically.</small></div>${sw('unattended', s.unattended)}</div>
        <div class="setting"><div><b>Auto-Accept My Own Computers</b><small>Computers signed in to your account connect without a prompt (needs unattended access on).</small></div>${sw('allowMyAccount', s.allowMyAccount)}</div>
      </section>
      <section class="card"><div class="head"><h2><span class="hi">${icon('shield')}</span>When Someone Connects</h2></div>
        <div class="setting"><div><b>Allow Mouse And Keyboard Control</b><small>Turn off to only let people view your screen. You can change this during a session too.</small></div>${sw('allowControl', s.allowControl)}</div>
        <div class="setting"><div><b>Allow File Transfer</b><small>Let the connected person send files to and take files from this computer.</small></div>${sw('allowFileTransfer', s.allowFileTransfer)}</div>
        <div class="setting"><div><b>Share Clipboard</b><small>Copy on one computer and paste on the other.</small></div>${sw('syncClipboard', s.syncClipboard)}</div>
        <div class="setting"><div><b>New Access Code After Each Session</b><small>Old codes stop working once a session ends. Recommended.</small></div>${sw('rotateCodeAfterSession', s.rotateCodeAfterSession)}</div>
      </section>
      <section class="card"><div class="head"><h2><span class="hi">${icon('settings')}</span>General</h2></div>
        <div class="setting"><div><b>Appearance</b><small>Light, Dark, or match your computer's setting.</small></div>
          <div class="seg" style="margin:0;min-width:300px">${[['light', 'Light'], ['system', 'Automatic'], ['dark', 'Dark']].map(([t, l]) => `<button type="button" data-theme-set="${t}" class="${(st.theme || 'system') === t ? 'on' : ''}">${l}</button>`).join('')}</div></div>
        <div class="setting"><div><b>Welcome Screen</b><small>See the getting-started choices again.</small></div><button class="btn" id="showWelcome">Show Welcome</button></div>
        <div class="setting"><div><b>${st.platform === 'darwin' ? 'Open At Login' : 'Start With Windows'}</b><small>Keeps this computer reachable after a restart. Carbon Remote runs quietly in the system tray.</small></div>${sw('startWithWindows', s.startWithWindows)}</div>
        <div class="setting"><div><b>Connection Server</b><small>Only change this if Carbon Based AI support asks you to.</small></div>
          <div style="display:flex;gap:6px;min-width:360px"><input class="input" id="srv" value="${esc(st.serverUrl)}" spellcheck="false"><button class="btn" id="srvSave">Save</button></div></div>
        ${st.platform === 'darwin' ? `<div class="setting"><div><b>Remote Control</b><small>This Mac can see and control Windows computers. Controlling a Mac from another computer isn't available yet, so there's nothing to test here — run Test Remote Control on the Windows computer you want to help.</small></div></div>` : `<div class="setting"><div><b>Test Remote Control</b><small>Checks that this computer can be controlled remotely. Your mouse pointer will move a little by itself for a moment.</small></div>
          <div style="display:flex;gap:6px;align-items:center"><span id="testRes" class="muted"></span><button class="btn" id="selfTest">Run Test</button></div></div>`}
        <div class="setting"><div><b>Troubleshooting Logs</b><small>If Carbon Based AI support asks for logs, open this folder and send the file inside.</small></div><button class="btn" id="openLogs">Open Log Folder</button></div>
        <div class="setting"><div><b>Automatic Updates</b><small>${isMac ? 'Checks for new versions and tells you when one is ready to download.' : 'New versions download in the background and install when you restart Carbon Remote (or by themselves when nobody is using it).'}</small></div>${sw('autoUpdate', s.autoUpdate !== false)}</div>
        <div class="setting"><div><b>Version ${esc(st.uiVersion || st.version)}</b><small id="updStatus">${updText(st.update)}</small></div>
          <div style="display:flex;gap:6px">${st.update && (st.update.status === 'ready' || (isMac && st.update.status === 'available')) ? `<button class="btn primary" id="updInstall">${st.update.status === 'ready' ? 'Restart To Update' : 'Download Update'}</button>` : ''}<button class="btn" id="updCheck">Check For Updates</button></div></div>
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
      <section class="card"><div class="head"><h2><span class="hi">${icon('user')}</span>${esc(st.user.name)}</h2><div style="display:flex;gap:8px"><button class="btn primary" id="openDash">${icon('devices')}Open Web Dashboard</button><button class="btn" id="logout">Sign Out</button></div></div><p class="hint" style="margin:0">${esc(st.user.email)}<br>Signing out removes this computer from your account's device list.</p></section>
      <section class="card"><div class="head"><h2><span class="hi">${icon('lock')}</span>Change Password</h2></div>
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
    if (view === 'home') m.innerHTML = homeHtml();
    else if (view === 'devices') { await loadDevices(); m.innerHTML = devicesHtml(); }
    else if (view === 'history') { m.innerHTML = '<h1>Connection History</h1><p class="lead">Loading…</p>'; if (st.user && !devices.length) await loadDevices(); m.innerHTML = await historyHtml(); }
    else if (view === 'settings') m.innerHTML = settingsHtml();
    else if (view === 'account') m.innerHTML = accountHtml();
    m.innerHTML = `<div class="view">${m.innerHTML}</div>`;
    if (view === 'home') { bindHome(); if (st.user) loadDevices().then(homeLists); }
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
    document.querySelectorAll('main [data-theme-set]').forEach(b => b.onclick = async () => { st.theme = b.dataset.themeSet; applyTheme(st.theme); await cr.call('ui:theme', { theme: st.theme }); foot(); render(); });
    if ($('updCheck')) $('updCheck').onclick = async () => { $('updCheck').disabled = true; $('updStatus').textContent = 'Checking for updates…'; await cr.call('update:check'); };
    if ($('updInstall')) $('updInstall').onclick = doUpdate;
    if ($('showWelcome')) $('showWelcome').onclick = welcome;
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
    if (JSON.stringify(prev.helpInvite) !== JSON.stringify(st.helpInvite)) helpCard();
    if (JSON.stringify(prev.update) !== JSON.stringify(st.update)) updBanner();
    if (st.pendingHelpCode && !helpModalOpen) getHelpModal(st.pendingHelpCode);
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
  cr.call('ui:ok').catch(() => {});
  if (st.pendingHelpCode) getHelpModal(st.pendingHelpCode);
  else if (!st.welcomed && !st.test) welcome();
})();
