// Shared WebRTC plumbing for both sides of a session.
// Media + data travel peer-to-peer, encrypted end-to-end with DTLS-SRTP. The host is always the offerer.
/* global cr */
(function () {
  function createPeer({ iceServers, role, onTrack, onState, onControl, onFilesMessage, onFilesBinary }) {
    const pc = new RTCPeerConnection({ iceServers, bundlePolicy: 'max-bundle', iceCandidatePoolSize: 2 });
    const control = pc.createDataChannel('control', { negotiated: true, id: 0, ordered: true });
    const files = pc.createDataChannel('files', { negotiated: true, id: 1, ordered: true });
    // Fast lane for mouse movement: unordered and never re-sent, so a lost packet can't hold up the newest position.
    const fast = pc.createDataChannel('fast', { negotiated: true, id: 2, ordered: false, maxRetransmits: 0 });
    files.binaryType = 'arraybuffer';
    files.bufferedAmountLowThreshold = 1 << 20;
    const pendingCandidates = [];
    let makingOffer = false;

    const send = data => cr.call('signal:send', { data });
    pc.onicecandidate = e => { if (e.candidate) send({ candidate: e.candidate.toJSON() }); };
    pc.ontrack = e => onTrack && onTrack(e);
    pc.onconnectionstatechange = () => onState && onState(pc.connectionState, pc.iceConnectionState);
    pc.oniceconnectionstatechange = () => onState && onState(pc.connectionState, pc.iceConnectionState);
    control.onmessage = e => { let m; try { m = JSON.parse(e.data); } catch (_) { return; } onControl && onControl(m); };
    fast.onmessage = e => { let m; try { m = JSON.parse(e.data); } catch (_) { return; } onControl && onControl(m); };
    files.onmessage = e => {
      if (typeof e.data === 'string') { let m; try { m = JSON.parse(e.data); } catch (_) { return; } onFilesMessage && onFilesMessage(m); }
      else onFilesBinary && onFilesBinary(e.data);
    };

    async function makeOffer(iceRestart) {
      if (role !== 'host') return;
      try {
        makingOffer = true;
        const offer = await pc.createOffer({ iceRestart: !!iceRestart });
        await pc.setLocalDescription(offer);
        send({ sdp: pc.localDescription.toJSON() });
      } finally { makingOffer = false; }
    }

    async function handleSignal(data) {
      if (data.sdp) {
        await pc.setRemoteDescription(data.sdp);
        if (data.sdp.type === 'offer') {
          await pc.setLocalDescription(await pc.createAnswer());
          send({ sdp: pc.localDescription.toJSON() });
        }
        while (pendingCandidates.length) { try { await pc.addIceCandidate(pendingCandidates.shift()); } catch (_) {} }
      } else if (data.candidate) {
        if (!pc.remoteDescription) pendingCandidates.push(data.candidate);
        else { try { await pc.addIceCandidate(data.candidate); } catch (_) {} }
      }
    }

    function sendControl(m) { if (control.readyState === 'open') { control.send(JSON.stringify(m)); return true; } return false; }
    function sendFast(m) { if (fast.readyState === 'open') { fast.send(JSON.stringify(m)); return true; } return sendControl(m); }

    // Security code: derived from BOTH sides' DTLS certificate fingerprints. If the two screens show the same
    // code, no one (not even the server) is sitting in the middle of the encrypted connection.
    async function securityCode() {
      const fp = sdp => ((sdp || '').match(/a=fingerprint:\S+ (\S+)/) || [])[1] || '';
      const a = fp(pc.localDescription && pc.localDescription.sdp), b = fp(pc.remoteDescription && pc.remoteDescription.sdp);
      if (!a || !b) return null;
      const data = new TextEncoder().encode([a, b].sort().join('|'));
      const h = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
      const n = ((h[0] << 16) | (h[1] << 8) | h[2]) % 1000000;
      return String(n).padStart(6, '0').replace(/(\d{3})(\d{3})/, '$1 $2');
    }

    async function stats() {
      const r = await pc.getStats();
      const out = { rtt: null, fps: null, bytes: 0, lost: 0, received: 0, relay: false, width: 0, height: 0, sentBytes: 0 };
      let pairId = null;
      r.forEach(s => { if (s.type === 'transport' && s.selectedCandidatePairId) pairId = s.selectedCandidatePairId; });
      r.forEach(s => {
        if (s.type === 'inbound-rtp' && s.kind === 'video') {
          out.fps = s.framesPerSecond; out.bytes = s.bytesReceived; out.lost = s.packetsLost; out.received = s.packetsReceived;
          out.width = s.frameWidth; out.height = s.frameHeight;
        }
        if (s.type === 'outbound-rtp' && s.kind === 'video') { out.sentBytes = s.bytesSent; out.fps = s.framesPerSecond; out.width = s.frameWidth; out.height = s.frameHeight; }
        if (s.type === 'candidate-pair' && (s.id === pairId || (!pairId && s.nominated && s.state === 'succeeded'))) {
          out.rtt = s.currentRoundTripTime;
          const local = r.get(s.localCandidateId), remote = r.get(s.remoteCandidateId);
          out.relay = (local && local.candidateType === 'relay') || (remote && remote.candidateType === 'relay');
        }
      });
      return out;
    }

    return { pc, control, files, fast, makeOffer, handleSignal, sendControl, sendFast, securityCode, stats, get makingOffer() { return makingOffer; } };
  }

  // ---------- File transfer RPC (both sides) ----------
  function createFileRpc(peer, { serve, onEvent }) {
    const ch = peer.files;
    let nextId = 1;
    const waiting = new Map();      // rpc id -> {res, rej}
    const incoming = new Map();     // tid -> { handle, chain, onChunk } (writes on this side)
    const outgoing = new Map();     // tid -> { cancelled }

    function sendJson(m) { ch.send(JSON.stringify(m)); }
    async function drain() {
      if (ch.bufferedAmount < 8 << 20) return;
      await new Promise(r => { const f = () => { ch.removeEventListener('bufferedamountlow', f); r(); }; ch.addEventListener('bufferedamountlow', f); });
    }
    function call(op, args) {
      return new Promise((res, rej) => {
        if (ch.readyState !== 'open') return rej(new Error('Not connected'));
        const id = nextId++; waiting.set(id, { res, rej }); sendJson({ k: 'req', id, op, args });
      });
    }
    function frame(tid, buf) {
      const out = new Uint8Array(4 + buf.byteLength);
      new DataView(out.buffer).setUint32(0, tid); out.set(new Uint8Array(buf.buffer || buf, buf.byteOffset || 0, buf.byteLength), 4);
      return out.buffer;
    }
    // stream a local file (already opened via fs:open 'r') to the peer
    async function streamOut(tid, handle, onProgress) {
      const st = { cancelled: false }; outgoing.set(tid, st);
      let sent = 0;
      try {
        while (!st.cancelled) {
          const chunk = await cr.call('fs:read', { id: handle, size: 64 * 1024 });
          if (!chunk || !chunk.byteLength) break;
          await drain();
          if (ch.readyState !== 'open') throw new Error('Connection lost');
          ch.send(frame(tid, chunk)); sent += chunk.byteLength; onProgress && onProgress(sent);
        }
      } finally { outgoing.delete(tid); await cr.call('fs:close', { id: handle }); }
      return !st.cancelled;
    }
    function acceptIn(tid, handle, onChunk) {
      incoming.set(tid, { handle, chain: Promise.resolve(), onChunk, bytes: 0 });
    }
    async function finishIn(tid, abort) {
      const t = incoming.get(tid); if (!t) return;
      incoming.delete(tid);
      await t.chain.catch(() => {});
      await cr.call('fs:close', { id: t.handle, abort: !!abort });
    }

    async function handleMessage(m) {
      if (m.k === 'res') { const w = waiting.get(m.id); if (w) { waiting.delete(m.id); m.ok ? w.res(m.result) : w.rej(new Error(m.error)); } return; }
      if (m.k === 'getEnd' || m.k === 'getErr') { const w = getWaiters.get(m.tid); if (w) { getWaiters.delete(m.tid); m.k === 'getEnd' ? w.res() : w.rej(new Error(m.error)); } return; }
      if (m.k !== 'req' || !serve) return;
      const reply = (ok, result, error) => sendJson({ k: 'res', id: m.id, ok, result, error });
      try {
        const a = m.args || {};
        switch (m.op) {
          case 'list': return reply(true, await cr.call('fs:list', { path: a.path }));
          case 'stat': return reply(true, await cr.call('fs:stat', { paths: a.paths }));
          case 'walk': return reply(true, await cr.call('fs:walk', { path: a.path }));
          case 'mkdirp': return reply(true, await cr.call('fs:mkdirp', { path: a.path }));
          case 'join': return reply(true, await cr.call('fs:join', { parts: a.parts }));
          case 'putBegin': {
            const h = await cr.call('fs:open', { path: a.path, mode: 'w' });
            acceptIn(a.tid, h.id); onEvent && onEvent({ type: 'receiving', name: a.name || a.path, size: a.size });
            return reply(true, true);
          }
          case 'putEnd': await finishIn(a.tid, false); onEvent && onEvent({ type: 'received', name: a.name || a.path, path: a.path }); return reply(true, true);
          case 'putAbort': await finishIn(a.tid, true); return reply(true, true);
          case 'getBegin': {
            const h = await cr.call('fs:open', { path: a.path, mode: 'r' });
            reply(true, { size: h.size });
            onEvent && onEvent({ type: 'sending', name: a.name || a.path, size: h.size });
            streamOut(a.tid, h.id).then(ok => sendJson({ k: ok ? 'getEnd' : 'getErr', tid: a.tid, error: ok ? undefined : 'Cancelled' }))
              .catch(e => sendJson({ k: 'getErr', tid: a.tid, error: e.message }));
            return;
          }
          case 'getAbort': { const o = outgoing.get(a.tid); if (o) o.cancelled = true; return reply(true, true); }
          default: return reply(false, null, 'Unknown request');
        }
      } catch (e) { reply(false, null, (e && e.message || 'Error').replace(/^Error invoking remote method 'cr': Error: /, '')); }
    }
    function handleBinary(buf) {
      const tid = new DataView(buf).getUint32(0);
      const t = incoming.get(tid); if (!t) return;
      const data = new Uint8Array(buf, 4);
      t.bytes += data.byteLength; t.onChunk && t.onChunk(t.bytes);
      t.chain = t.chain.then(() => cr.call('fs:write', { id: t.handle, data }));
    }
    const getWaiters = new Map();
    let nextTid = 1;
    return {
      call, handleMessage, handleBinary, streamOut, acceptIn, finishIn,
      newTid: () => nextTid++,
      waitGet: tid => new Promise((res, rej) => getWaiters.set(tid, { res, rej })),
      cancelOutgoing: tid => { const o = outgoing.get(tid); if (o) o.cancelled = true; },
      incomingBytes: tid => (incoming.get(tid) || {}).bytes || 0,
    };
  }

  window.CRPeer = { createPeer, createFileRpc };
})();
