// File system helpers used for file transfer (both on the operator and the host side).
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const handles = new Map(); // id -> { fd, path, tmp, mode, pos }

async function roots() {
  const home = os.homedir();
  const out = [];
  for (const [name, p] of [['Desktop', path.join(home, 'Desktop')], ['Documents', path.join(home, 'Documents')],
    ['Downloads', path.join(home, 'Downloads')], ['Home Folder', home]]) {
    try { if ((await fsp.stat(p)).isDirectory()) out.push({ name, path: p, dir: true, place: true }); } catch (_) {}
  }
  if (process.platform === 'win32') {
    for (let c = 67; c <= 90; c++) {
      const d = String.fromCharCode(c) + ':\\';
      try { await fsp.access(d); out.push({ name: `Drive (${d.slice(0, 2)})`, path: d, dir: true, drive: true }); } catch (_) {}
    }
    try { await fsp.access('A:\\'); } catch (_) {}
  } else out.push({ name: 'Computer (/)', path: '/', dir: true, drive: true });
  return out;
}

async function list(dir) {
  if (!dir) return { path: '', parent: null, entries: await roots() };
  dir = path.resolve(dir);
  const names = await fsp.readdir(dir, { withFileTypes: true });
  const entries = [];
  for (const d of names) {
    const p = path.join(dir, d.name);
    try {
      const st = await fsp.stat(p);
      entries.push({ name: d.name, path: p, dir: st.isDirectory(), size: st.isDirectory() ? 0 : st.size, mtime: st.mtimeMs,
        hidden: d.name.startsWith('.') || d.name.toLowerCase() === 'desktop.ini' });
    } catch (_) {}
  }
  entries.sort((a, b) => (b.dir - a.dir) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  const parent = path.dirname(dir);
  return { path: dir, parent: parent === dir ? '' : parent, entries };
}

async function stat(paths) {
  const out = {};
  for (const p of paths) { try { const s = await fsp.stat(p); out[p] = { exists: true, dir: s.isDirectory(), size: s.size }; } catch (_) { out[p] = { exists: false }; } }
  return out;
}

// Recursively list files under a folder: returns [{ path, rel, size }] plus empty dirs.
async function walk(root, maxFiles = 50000) {
  const base = path.dirname(path.resolve(root));
  const files = [], dirs = [];
  async function rec(p) {
    if (files.length > maxFiles) throw new Error('Too many files in this folder.');
    const st = await fsp.stat(p);
    if (st.isDirectory()) {
      dirs.push(path.relative(base, p));
      for (const n of await fsp.readdir(p)) await rec(path.join(p, n));
    } else files.push({ path: p, rel: path.relative(base, p), size: st.size });
  }
  await rec(path.resolve(root));
  return { files, dirs, totalSize: files.reduce((a, f) => a + f.size, 0) };
}

async function mkdirp(p) { await fsp.mkdir(p, { recursive: true }); return true; }

async function open(p, mode) {
  const id = crypto.randomUUID();
  if (mode === 'w') {
    await fsp.mkdir(path.dirname(p), { recursive: true });
    const tmp = p + '.crpart';
    const fh = await fsp.open(tmp, 'w');
    handles.set(id, { fh, path: p, tmp, mode, pos: 0 });
  } else {
    const fh = await fsp.open(p, 'r');
    const st = await fh.stat();
    handles.set(id, { fh, path: p, mode, pos: 0, size: st.size });
  }
  return { id, size: handles.get(id).size };
}

async function write(id, data) {
  const h = handles.get(id); if (!h) throw new Error('File handle closed');
  const buf = Buffer.from(data);
  await h.fh.write(buf, 0, buf.length, h.pos); h.pos += buf.length;
  return h.pos;
}

async function read(id, size) {
  const h = handles.get(id); if (!h) throw new Error('File handle closed');
  const buf = Buffer.allocUnsafe(size);
  const { bytesRead } = await h.fh.read(buf, 0, size, h.pos);
  h.pos += bytesRead;
  if (!bytesRead) return null;
  return buf.subarray(0, bytesRead);
}

async function close(id, opts = {}) {
  const h = handles.get(id); if (!h) return;
  handles.delete(id);
  await h.fh.close().catch(() => {});
  if (h.mode === 'w') {
    if (opts.abort) await fsp.unlink(h.tmp).catch(() => {});
    else { await fsp.rm(h.path, { force: true }).catch(() => {}); await fsp.rename(h.tmp, h.path); }
  }
}

function closeAll() { for (const id of [...handles.keys()]) close(id, { abort: true }); }

module.exports = { list, stat, walk, mkdirp, open, write, read, close, closeAll, roots };
