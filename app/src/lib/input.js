// Native mouse & keyboard injection on the HOST computer.
// Windows: a long-running PowerShell process hosting a small C# class that calls the Win32 SendInput API.
//          (No native Node modules needed; compiled once and cached as a DLL in the app data folder.)
// Linux:   xdotool (used for development and automated tests).
const { spawn, execFile } = require('child_process');
const path = require('path');
const fs = require('fs');
const { VK, XK, COMBOS, XCOMBOS, EXT } = require('./keymap');

const CS_SOURCE = String.raw`
using System;
using System.Runtime.InteropServices;
using System.Collections.Generic;
public static class CRInput {
  [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Explicit)] struct UNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public UNION u; }
  [DllImport("user32.dll", SetLastError=true)] static extern uint SendInput(uint n, INPUT[] inputs, int size);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
  [DllImport("user32.dll")] static extern uint MapVirtualKey(uint code, uint type);
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr ctx);
  [DllImport("sas.dll")] static extern void SendSAS(bool asUser);
  static HashSet<ushort> down = new HashSet<ushort>();
  static int fails = 0, sent = 0, lastErr = 0;
  static HashSet<int> btnDown = new HashSet<int>();
  public static void Init() { try { SetThreadDpiAwarenessContext(new IntPtr(-4)); } catch {} }
  static void Send(INPUT i) { uint n = SendInput(1, new INPUT[] { i }, Marshal.SizeOf(typeof(INPUT))); sent++; if (n == 0) { fails++; lastErr = Marshal.GetLastWin32Error(); } }
  static void Mouse(uint flags, int dx, int dy, int data) {
    INPUT i = new INPUT(); i.type = 0; i.u.mi.dx = dx; i.u.mi.dy = dy; i.u.mi.mouseData = unchecked((uint)data); i.u.mi.dwFlags = flags; Send(i);
  }
  static void Key(ushort vk, bool isDown, bool ext) {
    INPUT i = new INPUT(); i.type = 1; i.u.ki.wVk = vk; i.u.ki.wScan = (ushort)MapVirtualKey(vk, 0);
    i.u.ki.dwFlags = (ext ? 1u : 0u) | (isDown ? 0u : 2u); Send(i);
    if (isDown) down.Add(vk); else down.Remove(vk);
  }
  static void Uni(ushort cp, bool isDown) {
    INPUT i = new INPUT(); i.type = 1; i.u.ki.wVk = 0; i.u.ki.wScan = cp; i.u.ki.dwFlags = 4u | (isDown ? 0u : 2u); Send(i);
  }
  public static string Handle(string line) {
    string[] p = line.Split(new char[] { ' ' });
    switch (p[0]) {
      case "M": {
        try { SetThreadDpiAwarenessContext(new IntPtr(-4)); } catch {}
        double x = double.Parse(p[1], System.Globalization.CultureInfo.InvariantCulture);
        double y = double.Parse(p[2], System.Globalization.CultureInfo.InvariantCulture);
        int vx = GetSystemMetrics(76), vy = GetSystemMetrics(77), vw = GetSystemMetrics(78), vh = GetSystemMetrics(79);
        int nx = (int)Math.Round((x - vx) * 65535.0 / Math.Max(1, vw - 1));
        int ny = (int)Math.Round((y - vy) * 65535.0 / Math.Max(1, vh - 1));
        Mouse(0x0001 | 0x8000 | 0x4000, nx, ny, 0); return null;
      }
      case "D": case "U": {
        int b = int.Parse(p[1]); bool d = p[0] == "D";
        uint f = b == 2 ? (d ? 0x0008u : 0x0010u) : b == 1 ? (d ? 0x0020u : 0x0040u) : (d ? 0x0002u : 0x0004u);
        Mouse(f, 0, 0, 0); if (d) btnDown.Add(b); else btnDown.Remove(b); return null;
      }
      case "W": {
        int dy = int.Parse(p[1]), dx = int.Parse(p[2]);
        if (dy != 0) Mouse(0x0800, 0, 0, dy);
        if (dx != 0) Mouse(0x01000, 0, 0, dx);
        return null;
      }
      case "K": Key((ushort)int.Parse(p[1]), p[2] == "1", p[3] == "1"); return null;
      case "C": Uni((ushort)int.Parse(p[1]), p[2] == "1"); return null;
      case "E": return "DIAG " + sent + " " + fails + " " + lastErr;
      case "S": try { SendSAS(false); return "SAS OK"; } catch (Exception e) { return "SAS FAIL " + e.GetType().Name; }
      case "R": {
        foreach (ushort vk in new List<ushort>(down)) Key(vk, false, false);
        foreach (int b in new List<int>(btnDown)) { uint f = b == 2 ? 0x0010u : b == 1 ? 0x0040u : 0x0004u; Mouse(f, 0, 0, 0); }
        btnDown.Clear(); return null;
      }
    }
    return null;
  }
}`;

const PS_SCRIPT = `
$ErrorActionPreference = 'Stop'
$dll = $args[0]; $cs = $args[1]
try {
  if (-not (Test-Path $dll)) { Add-Type -Path $cs -OutputAssembly $dll -OutputType Library }
  Add-Type -Path $dll
} catch {
  Add-Type -Path $cs
}
# Prove the helper really runs on this computer's .NET before saying READY.
try { [void][CRInput]::Handle('E') } catch {
  [Console]::Out.WriteLine("REBUILD " + $_.Exception.Message); [Console]::Out.Flush(); exit 3
}
[CRInput]::Init()
[Console]::Out.WriteLine("READY"); [Console]::Out.Flush()
while ($true) {
  $l = [Console]::In.ReadLine()
  if ($l -eq $null) { break }
  try { $r = [CRInput]::Handle($l); if ($r) { [Console]::Out.WriteLine($r); [Console]::Out.Flush() } }
  catch { [Console]::Out.WriteLine("ERR " + $_.Exception.Message); [Console]::Out.Flush() }
}`;
const CS_VERSION = 5;

class WinInput {
  constructor(dataDir) { this.dataDir = dataDir; this.proc = null; this.ready = false; this.queue = []; this.waiters = []; this.lastError = ''; this.readyWaiters = []; }
  waitReady(ms = 20000) {
    if (this.ready) return Promise.resolve(true);
    if (!this.proc) this.start();
    return new Promise(res => { const t = setTimeout(() => res(false), ms); this.readyWaiters.push(ok => { clearTimeout(t); res(ok); }); });
  }
  start() {
    if (this.proc) return;
    this.lastError = '';
    const dir = path.join(this.dataDir, 'input');
    fs.mkdirSync(dir, { recursive: true });
    const cs = path.join(dir, `crinput${CS_VERSION}.cs`), ps = path.join(dir, `crinput${CS_VERSION}.ps1`), dll = path.join(dir, `crinput${CS_VERSION}.dll`);
    fs.writeFileSync(cs, CS_SOURCE); fs.writeFileSync(ps, PS_SCRIPT);
    // Use the precompiled helper shipped with the app (no compiler needed); fall back to compiling the source.
    if (this.skipBundled) { try { fs.unlinkSync(dll); } catch (_) {} }
    else try {
      const bundled = path.join(__dirname, '..', '..', 'assets', 'crinput.dll');
      const buf = fs.readFileSync(bundled);
      let same = false; try { same = fs.readFileSync(dll).equals(buf); } catch (_) {}
      if (!same) fs.writeFileSync(dll, buf);
    } catch (_) {}
    this.proc = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', ps, dll, cs],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let buf = '';
    this.proc.stdout.on('data', d => {
      buf += d.toString();
      let i; while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (line.startsWith('REBUILD')) { console.warn('[input] bundled helper unusable, compiling from source:', line); this.needRebuild = true; }
        else if (line === 'READY') { this.ready = true; for (const q of this.queue) this.proc.stdin.write(q + '\n'); this.queue = []; this.readyWaiters.splice(0).forEach(w => w(true)); }
        else if (line.startsWith('SAS') || line.startsWith('DIAG')) { const w = this.waiters.shift(); if (w) w(line); }
        else if (line.startsWith('ERR')) { this.lastCmdError = line.slice(4); console.error('[input]', line); }
        else if (line) console.log('[input]', line);
      }
    });
    this.proc.stderr.on('data', d => { const t = d.toString(); this.lastError = (this.lastError + t).slice(-800); console.error('[input err]', t); });
    this.proc.on('error', e => { this.lastError = 'Could not start PowerShell: ' + e.message; console.error('[input]', this.lastError); });
    this.proc.on('exit', code => {
      console.log('[input] helper exited', code);
      const pending = this.queue; this.proc = null; this.ready = false; this.queue = [];
      if (this.needRebuild && !this.skipBundled) {
        // the shipped helper doesn't work with this computer's .NET: compile it here and carry on
        this.needRebuild = false; this.skipBundled = true; this.start(); this.queue = pending; return;
      }
      if (!this.lastError && code) this.lastError = 'Input helper stopped (code ' + code + ')';
      this.readyWaiters.splice(0).forEach(w => w(false));
    });
  }
  write(cmd) {
    if (!this.proc) this.start();
    if (!this.ready) { this.queue.push(cmd); return; }
    this.proc.stdin.write(cmd + '\n');
  }
  move(x, y) { this.write(`M ${x.toFixed(1)} ${y.toFixed(1)}`); }
  button(b, down) { this.write(`${down ? 'D' : 'U'} ${b}`); }
  wheel(dy, dx) { this.write(`W ${dy} ${dx}`); }
  key(code, key, down) {
    const v = VK[code];
    if (v) return this.write(`K ${v[0]} ${down ? 1 : 0} ${v[1] ? 1 : 0}`);
    if (key && key.length === 1) this.write(`C ${key.charCodeAt(0)} ${down ? 1 : 0}`);
  }
  async combo(name) {
    if (name === 'cad') {
      const r = await new Promise(res => { this.waiters.push(res); this.write('S'); setTimeout(() => res('SAS FAIL timeout'), 3000); });
      if (r === 'SAS OK') return { ok: true };
      await this.combo('taskmgr');
      return { ok: false, note: 'Windows only lets system services send Ctrl+Alt+Del, so Task Manager was opened instead.' };
    }
    const seq = COMBOS[name]; if (!seq) return { ok: false };
    for (const vk of seq) this.write(`K ${vk} 1 ${EXT.has(vk) ? 1 : 0}`);
    for (const vk of [...seq].reverse()) this.write(`K ${vk} 0 ${EXT.has(vk) ? 1 : 0}`);
    return { ok: true, note: name === 'winl' ? 'Windows may block Win+L from remote apps.' : undefined };
  }
  async diag() {
    if (!this.ready) return null;
    const r = await new Promise(res => { this.waiters.push(res); this.write('E'); setTimeout(() => res(null), 3000); });
    const m = /DIAG (\d+) (\d+) (\d+)/.exec(r || ''); return m ? { sent: +m[1], fails: +m[2], lastError: +m[3] } : null;
  }
  releaseAll() { this.write('R'); }
  stop() { if (this.proc) { try { this.proc.stdin.end(); this.proc.kill(); } catch (_) {} this.proc = null; } }
}

class XdoInput {
  waitReady() { return Promise.resolve(true); }
  constructor() { this.chain = Promise.resolve(); this.pressed = new Set(); this.buttons = new Set(); }
  start() {}
  run(args) { this.chain = this.chain.then(() => new Promise(r => execFile('xdotool', args, () => r()))); }
  move(x, y) { this.run(['mousemove', String(Math.round(x)), String(Math.round(y))]); }
  button(b, down) { const n = b === 2 ? 3 : b === 1 ? 2 : 1; down ? this.buttons.add(n) : this.buttons.delete(n); this.run([down ? 'mousedown' : 'mouseup', String(n)]); }
  wheel(dy, dx) {
    const steps = Math.max(1, Math.round(Math.abs(dy || dx) / 120));
    const btn = dy ? (dy > 0 ? 4 : 5) : (dx > 0 ? 7 : 6);
    this.run(['click', '--repeat', String(steps), String(btn)]);
  }
  key(code, key, down) {
    const k = XK[code] || (key && key.length === 1 ? key : null); if (!k) return;
    down ? this.pressed.add(k) : this.pressed.delete(k);
    this.run([down ? 'keydown' : 'keyup', k]);
  }
  async combo(name) { const s = XCOMBOS[name]; if (!s) return { ok: false }; this.run(['key', s.join('+')]); return { ok: true }; }
  releaseAll() { for (const k of this.pressed) this.run(['keyup', k]); for (const b of this.buttons) this.run(['mouseup', String(b)]); this.pressed.clear(); this.buttons.clear(); }
  stop() {}
}

class NoInput { waitReady() { return Promise.resolve(false); } start() {} move() {} button() {} wheel() {} key() {} async combo() { return { ok: false, note: 'Remote control is not supported on this operating system yet.' }; } releaseAll() {} stop() {} }

module.exports = function createInput(dataDir) {
  if (process.platform === 'win32') return new WinInput(dataDir);
  if (process.platform === 'linux') return new XdoInput();
  return new NoInput();
};
