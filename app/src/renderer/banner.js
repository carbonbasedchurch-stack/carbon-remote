// HOST side of a session: captures the screen, streams it, receives input, serves file transfer.
/* global cr, CRPeer, icon, esc, fmtDur, fmtBytes */
(async function () {
  const $ = id => document.getElementById(id);
  const S = await cr.call('session:init');
  if (!S) return;
  const settings = { ...S.settings };
  let sources = [], current = null, stream = null, sender = null, quality = 'auto', unread = 0, open = false;
  let lastClip = null, disconnectedAt = 0, inputStatus = await cr.call('host:inputStatus');

  $('who').textContent = `${S.peer.user || S.peer.name} is controlling this computer`;
  $('end').innerHTML = icon('power') + 'End Session';
  $('more').insertAdjacentHTML('afterbegin', icon('chat'));
  const setCtlBtn = () => {
    $('ctl').innerHTML = icon(settings.allowControl ? 'pause' : 'play');
    $('ctl').classList.toggle('on', !settings.allowControl);
    $('ctl').title = settings.allowControl ? 'Pause Remote Control (View Only)' : 'Resume Remote Control';
    $('who').textContent = settings.allowControl ? `${S.peer.user || S.peer.name} is controlling this computer` : `${S.peer.user || S.peer.name} is viewing this computer (control paused)`;
  };
  setCtlBtn();
  $('optControl').checked = settings.allowControl; $('optFiles').checked = settings.allowFileTransfer; $('optClip').checked = settings.syncClipboard;
  setInterval(() => { $('sub').textContent = `${S.peer.name} · ID ${String(S.peer.deviceId).replace(/(\d{3})(\d{3})(\d{3})/, '$1 $2 $3')} · ${fmtDur(Date.now() - S.start)}`; }, 1000);

  function sysMsg(t) { addMsg(t, 'sys'); }
  function addMsg(text, who) {
    const d = document.createElement('div'); d.className = 'msg ' + (who || ''); d.textContent = text; $('chat').appendChild(d); $('chat').scrollTop = 1e9;
    if (who !== 'me' && who !== 'sys' && !open) { unread++; $('badge').textContent = unread; $('badge').style.display = 'inline-flex'; }
  }
  // Keep this bar in the bottom-right corner, above the taskbar. It is hidden from the shared picture, so at the
  // top of the screen the person controlling kept clicking it by accident (Chrome's tabs and New Tab button).
  function dock() {
    try {
      const sc = window.screen, w = window.outerWidth, h = window.outerHeight;
      const left = sc.availLeft || 0, top = sc.availTop || 0;
      window.moveTo(left + sc.availWidth - w - 12, top + sc.availHeight - h - 12);
    } catch (_) {}
  }
  dock(); setTimeout(dock, 300); window.addEventListener('resize', () => setTimeout(dock, 30));
  function togglePanel(force) {
    open = force == null ? !open : force; document.body.classList.toggle('open', open);
    cr.call('win:resize', { width: 560, height: open ? 520 : 64 }).then(() => setTimeout(dock, 30));
    if (open) { unread = 0; $('badge').style.display = 'none'; setTimeout(() => $('msg').focus(), 50); }
  }
  $('more').onclick = () => togglePanel();
  $('end').onclick = () => cr.call('session:leave', { reason: 'host-ended' });
  async function setSetting(key, value) {
    settings[key] = value; await cr.call('host:setting', { key, value });
    peer.sendControl({ t: 'info', ...info() });
    if (key === 'allowControl') { setCtlBtn(); $('optControl').checked = value; sysMsg(value ? 'Remote control resumed.' : 'Remote control paused — view only.'); }
  }
  $('ctl').onclick = () => setSetting('allowControl', !settings.allowControl);
  $('optControl').onchange = e => setSetting('allowControl', e.target.checked);
  $('optFiles').onchange = e => setSetting('allowFileTransfer', e.target.checked);
  $('optClip').onchange = e => setSetting('syncClipboard', e.target.checked);
  $('compose').onsubmit = e => { e.preventDefault(); const t = $('msg').value.trim(); if (!t) return; peer.sendControl({ t: 'chat', text: t }); addMsg(t, 'me'); $('msg').value = ''; };

  // ---------- screen capture ----------
  // Share the screen WITHOUT this computer's mouse arrow: the person controlling already sees their own arrow,
  // which moves instantly, so a second (delayed) arrow in the picture is only confusing. Falls back to the old way.
  async function capture(src) {
    try {
      await cr.call('host:pickSource', { sourceId: src.sourceId });
      const s = await navigator.mediaDevices.getDisplayMedia({ audio: false, video: {
        cursor: 'never', width: { max: src.width }, height: { max: src.height }, frameRate: { ideal: 30, max: 30 } } });
      const track = s.getVideoTracks()[0];
      track.contentHint = (quality === 'speed' || quality === 'auto') ? 'motion' : 'detail';
      console.log('[capture] getDisplayMedia', JSON.stringify(track.getSettings()));
      return s;
    } catch (e) { console.warn('[capture] getDisplayMedia failed, using desktop capture', e && e.message); }
    return captureDesktop(src);
  }
  async function captureDesktop(src) {
    const s = await navigator.mediaDevices.getUserMedia({ audio: false, video: { mandatory: {
      chromeMediaSource: 'desktop', chromeMediaSourceId: src.sourceId,
      maxWidth: src.width, maxHeight: src.height, minWidth: Math.min(640, src.width), maxFrameRate: 30, minFrameRate: 5 } } });
    const track = s.getVideoTracks()[0];
    track.contentHint = (quality === 'speed' || quality === 'auto') ? 'motion' : 'detail';
    return s;
  }
  function info() {
    return { monitors: sources.map((s, i) => ({ index: i, name: s.name, width: s.width, height: s.height, primary: s.primary })),
      current: sources.indexOf(current), allowControl: settings.allowControl, allowFileTransfer: settings.allowFileTransfer,
      syncClipboard: settings.syncClipboard, platform: S.platform, version: S.version, quality, inputStatus, fastInput: !!S.fastInput };
  }
  async function applyQuality() {
    if (!sender) return;
    const presets = {
      // Automatic favours smooth, low-delay movement: a huge bitrate on an ordinary home connection builds a queue (= delay).
      auto: { maxBitrate: 5_000_000, maxFramerate: 30, scale: 1, pref: 'maintain-framerate', hint: 'motion' },
      high: { maxBitrate: 16_000_000, maxFramerate: 30, scale: 1, pref: 'maintain-resolution', hint: 'detail' },
      balanced: { maxBitrate: 4_000_000, maxFramerate: 30, scale: 1, pref: 'balanced', hint: 'detail' },
      speed: { maxBitrate: 1_200_000, maxFramerate: 20, scale: 1.5, pref: 'maintain-framerate', hint: 'motion' },
    };
    const q = presets[quality] || presets.auto;
    const p = sender.getParameters();
    if (!p.encodings || !p.encodings.length) p.encodings = [{}];
    p.encodings[0].maxBitrate = q.maxBitrate; p.encodings[0].maxFramerate = q.maxFramerate; p.encodings[0].scaleResolutionDownBy = q.scale;
    p.degradationPreference = q.pref;
    try { await sender.setParameters(p); } catch (e) { console.warn('setParameters', e); }
    if (sender.track) sender.track.contentHint = q.hint;
  }
  async function switchMonitor(index) {
    const src = sources[index]; if (!src) return;
    const ns = await capture(src);
    const old = stream; stream = ns; current = src;
    if (sender) await sender.replaceTrack(ns.getVideoTracks()[0]);
    if (old) old.getTracks().forEach(t => t.stop());
    await cr.call('host:display', { displayId: src.displayId });
    await applyQuality();
    peer.sendControl({ t: 'info', ...info() });
  }

  // ---------- peer ----------
  const peer = CRPeer.createPeer({
    iceServers: S.iceServers, role: 'host',
    onState: (st, ice) => {
      if (st === 'connected') { disconnectedAt = 0; peer.securityCode().then(c => { if (c) $('sec').textContent = c; }); }
      if (ice === 'disconnected' && !disconnectedAt) disconnectedAt = Date.now();
      if (st === 'failed' || ice === 'failed') { peer.makeOffer(true).catch(() => {}); }
    },
    onControl: onControl,
    onFilesMessage: m => rpc.handleMessage(m),
    onFilesBinary: b => rpc.handleBinary(b),
  });
  setInterval(() => { if (disconnectedAt && Date.now() - disconnectedAt > 6000) { disconnectedAt = Date.now(); peer.makeOffer(true).catch(() => {}); } }, 2000);
  const rpc = CRPeer.createFileRpc(peer, { serve: true, onEvent: ev => {
    if (ev.type === 'receiving') sysMsg(`Receiving file: ${ev.name} (${fmtBytes(ev.size)})`);
    if (ev.type === 'received') sysMsg(`Saved: ${ev.path}`);
    if (ev.type === 'sending') sysMsg(`Sending file to them: ${ev.name} (${fmtBytes(ev.size)})`);
  } });
  peer.control.onopen = () => { peer.sendControl({ t: 'info', ...info() }); sysMsg('Connected securely. Only you can end this session at any time.'); };

  async function onControl(m) {
    switch (m.t) {
      case 'in': if (settings.allowControl && Array.isArray(m.e)) cr.input(m.e); break;
      case 'combo': { const r = await cr.call('host:combo', { name: m.name }); peer.sendControl({ t: 'comboResult', id: m.id, ...r }); break; }
      case 'monitor': switchMonitor(m.index | 0).catch(e => console.error(e)); break;
      case 'quality': quality = String(m.preset || 'auto'); applyQuality(); break;
      case 'chat': addMsg(String(m.text || '').slice(0, 4000)); if (!open) togglePanel(true); break;
      case 'clip': if (settings.syncClipboard && typeof m.text === 'string') { lastClip = m.text; cr.call('clip:write', { text: m.text }); } break;
      case 'refresh': peer.sendControl({ t: 'info', ...info() }); break;
    }
  }

  setInterval(async () => {
    if (!settings.syncClipboard || peer.control.readyState !== 'open') return;
    const t = await cr.call('clip:read');
    if (lastClip === null) { lastClip = t; return; }
    if (t !== lastClip && t && t.length < 1_000_000) { lastClip = t; peer.sendControl({ t: 'clip', text: t }); }
  }, 1000);

  cr.on('input-status', r => {
    inputStatus = r; peer.sendControl({ t: 'info', ...info() });
    if (!r.ok) { sysMsg('Remote control could not start on this computer: ' + r.error + ' They can still see the screen.'); togglePanel(true); }
  });
  cr.on('signal', d => peer.handleSignal(d).catch(e => console.error('signal', e)));

  try {
    sources = await cr.call('host:sources');
    current = sources.find(s => s.primary) || sources[0];
    if (!current) throw new Error('No screen available to share.');
    stream = await capture(current);
    await cr.call('host:display', { displayId: current.displayId });
    sender = peer.pc.addTrack(stream.getVideoTracks()[0], stream);
    // prefer a hardware-friendly, text-sharp codec order (VP9/H264 first if available)
    try {
      const tr = peer.pc.getTransceivers().find(t => t.sender === sender);
      const caps = RTCRtpSender.getCapabilities('video').codecs;
      const rank = c => /H264/i.test(c.mimeType) ? 0 : /VP9/i.test(c.mimeType) ? 1 : /VP8/i.test(c.mimeType) ? 2 : 3;
      tr.setCodecPreferences([...caps].sort((a, b) => rank(a) - rank(b)));
    } catch (_) {}
    await cr.call('session:ready');
    await peer.makeOffer(false);
    await applyQuality();
  } catch (e) {
    console.error(e); sysMsg('Could not share the screen: ' + e.message); togglePanel(true);
  }
})();
