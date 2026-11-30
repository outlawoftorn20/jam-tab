/* Jam Tab core: namespace, IndexedDB store, settings, helpers, zip, file saving. */
(function () {
  'use strict';
  const JT = (window.JT = window.JT || {});
  JT.VERSION = '1.0.0';

  // ---------- helpers ----------
  JT.$ = (s, r) => (r || document).querySelector(s);
  JT.$$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  JT.uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  JT.esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  JT.h = function (tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (v !== false && v != null) el.setAttribute(k, v === true ? '' : v);
    }
    for (const k of kids.flat()) if (k != null) el.append(k.nodeType ? k : document.createTextNode(k));
    return el;
  };
  JT.fmtTime = (ms) => {
    const s = Math.max(0, Math.round(ms / 1000));
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  };
  JT.fmtDur = (sec) => {
    const m = Math.round(sec / 60);
    return m >= 60 ? Math.floor(m / 60) + 'h ' + (m % 60) + 'm' : m + 'm';
  };
  JT.debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
  JT.toast = (msg, ms = 2600) => {
    const t = JT.$('#toast');
    t.textContent = msg; t.classList.add('show');
    clearTimeout(JT._tt); JT._tt = setTimeout(() => t.classList.remove('show'), ms);
  };
  JT.confirm = (msg) => Promise.resolve(window.confirm(msg));
  JT.prompt = (msg, def) => Promise.resolve(window.prompt(msg, def || ''));

  // ---------- IndexedDB ----------
  const DB_NAME = 'jamtab', DB_VER = 1;
  const STORES = ['songs', 'blobs', 'setlists', 'log', 'routines', 'takes'];
  let dbp;
  function openDb() {
    if (dbp) return dbp;
    dbp = new Promise((res, rej) => {
      const r = indexedDB.open(DB_NAME, DB_VER);
      r.onupgradeneeded = () => { for (const s of STORES) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s, { keyPath: 'id' }); };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    return dbp;
  }
  async function tx(store, mode, fn) {
    const db = await openDb();
    return new Promise((res, rej) => {
      const t = db.transaction(store, mode);
      const out = fn(t.objectStore(store));
      t.oncomplete = () => res(out && 'result' in out ? out.result : out);
      t.onerror = () => rej(t.error);
      t.onabort = () => rej(t.error);
    });
  }
  JT.db = {
    get: (s, id) => tx(s, 'readonly', (o) => o.get(id)),
    all: (s) => tx(s, 'readonly', (o) => o.getAll()),
    put: (s, v) => tx(s, 'readwrite', (o) => o.put(v)),
    del: (s, id) => tx(s, 'readwrite', (o) => o.delete(id)),
    clear: (s) => tx(s, 'readwrite', (o) => o.clear()),
  };

  // ---------- profiles & settings (localStorage; per-profile) ----------
  const LS = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } },
  };
  JT.LS = LS;
  JT.profiles = {
    list() { return LS.get('jt.profiles', [{ id: 'p1', name: 'Me' }]); },
    current() { const id = LS.get('jt.profile', 'p1'); return this.list().find((p) => p.id === id) || this.list()[0]; },
    set(id) { LS.set('jt.profile', id); },
    add(name) { const l = this.list(); const p = { id: 'p' + JT.uid(), name }; l.push(p); LS.set('jt.profiles', l); return p; },
    rename(id, name) { const l = this.list(); const p = l.find((x) => x.id === id); if (p) p.name = name; LS.set('jt.profiles', l); },
    remove(id) { LS.set('jt.profiles', this.list().filter((p) => p.id !== id)); },
  };
  const DEFAULTS = {
    theme: 'dark', zoom: 100, layout: 'page', cursorColor: 'blue', fontScale: 100,
    countIn: false, metronome: false, metroVol: 0.6, masterVol: 1, latencyMs: 0,
    soundfont: 'default', leftHanded: false, showStandard: true, speedStep: 5, trainerStep: 5, trainerLoops: 2, trainerMax: 100,
    stageFont: 140, server: '', token: '', adminMode: false, autoScroll: true, pitchFeedback: false,
  };
  JT.settings = {
    key: () => 'jt.settings.' + JT.profiles.current().id,
    all() { return Object.assign({}, DEFAULTS, LS.get(this.key(), {})); },
    get(k) { return this.all()[k]; },
    set(k, v) { const s = LS.get(this.key(), {}); s[k] = v; LS.set(this.key(), s); },
  };
  JT.applyTheme = () => {
    const s = JT.settings.all();
    document.documentElement.dataset.theme = s.theme;
    document.documentElement.dataset.cursor = s.cursorColor;
    document.documentElement.style.setProperty('--fs', s.fontScale / 100);
  };

  // ---------- file saving (browser download or Android bridge) ----------
  JT.saveFile = async function (name, blob) {
    if (window.AndroidBridge && AndroidBridge.saveFile) {
      const buf = new Uint8Array(await blob.arrayBuffer());
      let bin = ''; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
      AndroidBridge.saveFile(name, blob.type || 'application/octet-stream', btoa(bin));
      return;
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };

  // ---------- minimal ZIP (store only) writer + reader (stored/deflate) ----------
  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  function crc32(b) { let c = ~0; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return ~c >>> 0; }
  JT.zip = {
    write(files) { // files: [{name, data:Uint8Array}]
      const enc = new TextEncoder(), parts = [], central = []; let off = 0;
      for (const f of files) {
        const nm = enc.encode(f.name), crc = crc32(f.data), sz = f.data.length;
        const lh = new DataView(new ArrayBuffer(30));
        lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true);
        lh.setUint32(14, crc, true); lh.setUint32(18, sz, true); lh.setUint32(22, sz, true); lh.setUint16(26, nm.length, true);
        parts.push(new Uint8Array(lh.buffer), nm, f.data);
        const ch = new DataView(new ArrayBuffer(46));
        ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true);
        ch.setUint32(16, crc, true); ch.setUint32(20, sz, true); ch.setUint32(24, sz, true); ch.setUint16(28, nm.length, true); ch.setUint32(42, off, true);
        central.push(new Uint8Array(ch.buffer), nm);
        off += 30 + nm.length + sz;
      }
      const csize = central.reduce((a, b) => a + b.length, 0);
      const end = new DataView(new ArrayBuffer(22));
      end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
      end.setUint32(12, csize, true); end.setUint32(16, off, true);
      return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: 'application/zip' });
    },
    async read(buf) { // -> Map name -> Uint8Array
      const u = new Uint8Array(buf), dv = new DataView(buf), out = new Map(), dec = new TextDecoder();
      let e = u.length - 22; while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
      if (e < 0) throw new Error('Not a zip file');
      const n = dv.getUint16(e + 10, true); let p = dv.getUint32(e + 16, true);
      for (let i = 0; i < n; i++) {
        const method = dv.getUint16(p + 10, true), csz = dv.getUint32(p + 20, true), nl = dv.getUint16(p + 28, true), el = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), lo = dv.getUint32(p + 42, true);
        const name = dec.decode(u.subarray(p + 46, p + 46 + nl));
        const ds = lo + 30 + dv.getUint16(lo + 26, true) + dv.getUint16(lo + 28, true);
        let data = u.subarray(ds, ds + csz);
        if (method === 8) data = new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
        else if (method !== 0) throw new Error('Unsupported zip method');
        out.set(name, data);
        p += 46 + nl + el + cl;
      }
      return out;
    },
  };

  // ---------- server (optional "Chimera" helper) ----------
  JT.server = {
    cfg() { return LS.get('jt.device', {}); },
    setCfg(c) { LS.set('jt.device', c); },
    enabled() { const s = this.cfg(); return !!(s.server && s.token); },
    async fetch(path, opts = {}) {
      const s = this.cfg();
      const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), opts.timeout || 8000);
      try {
        const r = await fetch(s.server.replace(/\/$/, '') + path, Object.assign({}, opts, { signal: ctl.signal, headers: Object.assign({ Authorization: 'Bearer ' + s.token }, opts.headers || {}) }));
        return r;
      } finally { clearTimeout(to); }
    },
    async probe() {
      if (!this.enabled()) { this.me = null; return null; }
      try { const r = await this.fetch('/v1/me', { timeout: 3000 }); this.me = r.ok ? await r.json() : null; } catch { this.me = null; }
      document.documentElement.dataset.server = this.me ? 'on' : 'off';
      return this.me;
    },
    me: null,
  };
})();
