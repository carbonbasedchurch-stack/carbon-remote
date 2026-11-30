// Persistent connection to the Carbon Remote server with automatic reconnection.
const WebSocket = require('ws');
const { EventEmitter } = require('events');

class Signaling extends EventEmitter {
  constructor(getHello) {
    super();
    this.getHello = getHello; this.ws = null; this.online = false; this.retry = 0; this.outbox = []; this.stopped = false;
  }
  url(serverUrl) { return serverUrl.replace(/^http/, 'ws').replace(/\/+$/, '') + '/ws'; }
  connect() {
    if (this.stopped) return;
    clearTimeout(this.timer);
    const hello = this.getHello();
    let ws;
    try { ws = new WebSocket(this.url(hello.serverUrl), { handshakeTimeout: 20000 }); } catch (e) { return this.schedule(); }
    this.ws = ws;
    ws.on('open', () => { this.retry = 0; ws.send(JSON.stringify({ type: 'hello', ...hello.msg })); });
    ws.on('message', raw => {
      let m; try { m = JSON.parse(raw); } catch (_) { return; }
      if (m.type === 'welcome') {
        this.online = true; this.emit('status', true);
        const q = this.outbox; this.outbox = []; for (const x of q) this.send(x);
      }
      this.emit('message', m);
    });
    const down = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (this.online) { this.online = false; this.emit('status', false); }
      this.schedule();
    };
    ws.on('close', down); ws.on('error', () => { try { ws.close(); } catch (_) {} down(); });
    clearInterval(this.ping);
    this.ping = setInterval(() => { if (this.online) this.send({ type: 'ping' }); }, 20000);
  }
  schedule() {
    if (this.stopped) return;
    const delay = Math.min(30000, 1000 * Math.pow(1.7, this.retry++)) + Math.random() * 500;
    clearTimeout(this.timer); this.timer = setTimeout(() => this.connect(), delay);
  }
  reconnectNow() { this.retry = 0; if (this.ws) { const w = this.ws; this.ws = null; try { w.close(); } catch (_) {} if (this.online) { this.online = false; this.emit('status', false); } } this.connect(); }
  send(m, queueIfOffline = false) {
    if (this.online && this.ws && this.ws.readyState === 1) { this.ws.send(JSON.stringify(m)); return true; }
    if (queueIfOffline) this.outbox.push(m);
    return false;
  }
}
module.exports = Signaling;
