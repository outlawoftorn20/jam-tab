/* Jam Tab library: import, metadata, CRUD, practice log, backup/restore. */
(function () {
  'use strict';
  const JT = window.JT;
  const L = (JT.lib = {});
  const SCORE_EXT = ['gp', 'gp3', 'gp4', 'gp5', 'gpx', 'musicxml', 'xml', 'mxl'];
  const TEX_EXT = ['tex', 'alphatex'];
  const CHORD_EXT = ['cho', 'crd', 'chopro', 'chordpro', 'pro', 'txt'];
  L.ACCEPT = '.' + [...SCORE_EXT, ...TEX_EXT, ...CHORD_EXT].join(',.');

  const profile = () => JT.profiles.current().id;
  const extOf = (n) => (n.split('.').pop() || '').toLowerCase();
  const baseName = (n) => n.replace(/\.[^.]+$/, '');

  function classify(track) {
    const name = (track.name || '') + ' ' + (track.shortName || '');
    const st = track.staves && track.staves[0];
    if (st && st.isPercussion) return 'drums';
    if (/vocal|voice|sing|vox/i.test(name)) return 'vocals';
    if (/bass/i.test(name)) return 'bass';
    const prog = track.playbackInfo ? track.playbackInfo.program : -1;
    if (prog >= 32 && prog <= 39) return 'bass';
    if (prog >= 52 && prog <= 54) return 'vocals';
    if (prog >= 24 && prog <= 31) return 'guitar';
    if (st && st.stringTuning && st.stringTuning.tunings && st.stringTuning.tunings.length) return st.stringTuning.tunings.length <= 4 ? 'bass' : 'guitar';
    return 'other';
  }
  L.classify = classify;

  function scoreMeta(score) {
    return {
      title: score.title || '', artist: score.artist || '', album: score.album || '', tempo: score.tempo || 0,
      bars: score.masterBars.length,
      tracks: score.tracks.map((t) => ({ name: t.name || 'Track', instrument: classify(t) })),
    };
  }
  L.scoreMeta = scoreMeta;

  L.parseBytes = function (bytes) {
    const settings = new alphaTab.Settings();
    return alphaTab.importer.ScoreLoader.loadScoreFromBytes(new Uint8Array(bytes), settings);
  };
  L.parseTex = function (text) {
    const settings = new alphaTab.Settings();
    const imp = new alphaTab.importer.AlphaTexImporter();
    imp.initFromString(text, settings);
    return imp.readScore();
  };

  // ChordPro / plain text tab detection
  L.parseChordPro = function (text) {
    const meta = {}; const lines = [];
    for (const raw of text.replace(/\r/g, '').split('\n')) {
      const d = raw.match(/^\s*\{\s*(\w+)\s*:?\s*(.*?)\s*\}\s*$/);
      if (d) {
        const k = d[1].toLowerCase();
        if (['title', 't'].includes(k)) meta.title = d[2];
        else if (['artist', 'subtitle', 'st', 'a'].includes(k)) meta.artist = d[2];
        else if (k === 'capo') meta.capo = parseInt(d[2], 10) || 0;
        else if (['key', 'tempo', 'time', 'tuning'].includes(k)) meta[k] = d[2];
        else lines.push({ dir: k, text: d[2] });
        continue;
      }
      if (/^\s*#/.test(raw)) continue;
      lines.push({ raw });
    }
    return { meta, lines };
  };

  L.importFile = async function (name, bytes, opts = {}) {
    const ext = extOf(name);
    const kind = SCORE_EXT.includes(ext) ? 'score' : TEX_EXT.includes(ext) ? 'tex' : CHORD_EXT.includes(ext) ? 'chordpro' : null;
    if (!kind) throw new Error('Unsupported file type: .' + ext);
    const buf = bytes instanceof ArrayBuffer ? bytes : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    const song = {
      id: JT.uid(), profile: profile(), kind, ext, added: Date.now(), lastPlayed: 0, plays: 0, fav: false,
      tags: [], notes: '', videos: [], sync: {}, defaults: {}, learned: [], capo: 0, group: null, rev: '', size: buf.byteLength,
      title: baseName(name), artist: '', album: '', tempo: 0, bars: 0, tracks: [],
    };
    if (kind === 'score' || kind === 'tex') {
      const score = kind === 'score' ? L.parseBytes(buf) : L.parseTex(new TextDecoder().decode(buf));
      Object.assign(song, scoreMeta(score), { title: score.title || baseName(name) });
      song.sections = sectionsOf(score);
    } else {
      const cp = L.parseChordPro(new TextDecoder().decode(buf));
      song.title = cp.meta.title || baseName(name); song.artist = cp.meta.artist || ''; song.capo = cp.meta.capo || 0;
      song.tracks = [{ name: 'Chords', instrument: 'chords' }];
    }
    if (opts.group) { song.group = opts.group; song.rev = opts.rev || ''; }
    await JT.db.put('blobs', { id: song.id, data: buf });
    await JT.db.put('songs', song);
    return song;
  };

  function sectionsOf(score) {
    const out = [];
    score.masterBars.forEach((mb, i) => { if (mb.section && mb.section.text) out.push({ bar: i, name: mb.section.text }); });
    return out;
  }
  L.sectionsOf = sectionsOf;

  L.songs = async () => (await JT.db.all('songs')).filter((s) => s.profile === profile());
  L.song = (id) => JT.db.get('songs', id);
  L.save = (s) => JT.db.put('songs', s);
  L.bytes = async (id) => (await JT.db.get('blobs', id)).data;
  L.remove = async (id) => {
    await JT.db.del('songs', id); await JT.db.del('blobs', id);
    for (const t of (await JT.db.all('takes')).filter((t) => t.songId === id)) await JT.db.del('takes', t.id);
  };
  L.touch = async (id) => { const s = await L.song(id); if (!s) return; s.lastPlayed = Date.now(); s.plays = (s.plays || 0) + 1; await L.save(s); };

  // ---------- setlists ----------
  L.setlists = async () => (await JT.db.all('setlists')).filter((s) => s.profile === profile());
  L.newSetlist = async (name) => { const s = { id: JT.uid(), profile: profile(), name, items: [], created: Date.now() }; await JT.db.put('setlists', s); return s; };

  // ---------- practice log ----------
  L.logPractice = async (songId, seconds, extra = {}) => {
    if (seconds < 3) return;
    await JT.db.put('log', Object.assign({ id: JT.uid(), profile: profile(), songId, ts: Date.now(), seconds: Math.round(seconds) }, extra));
  };
  L.logs = async () => (await JT.db.all('log')).filter((l) => l.profile === profile());
  L.streak = (logs) => {
    const days = new Set(logs.map((l) => new Date(l.ts).toDateString()));
    let n = 0; const d = new Date();
    if (!days.has(d.toDateString())) d.setDate(d.getDate() - 1);
    while (days.has(d.toDateString())) { n++; d.setDate(d.getDate() - 1); }
    return n;
  };

  // ---------- routines ----------
  L.routines = async () => (await JT.db.all('routines')).filter((r) => r.profile === profile());

  // ---------- backup / restore ----------
  // Format: zip with library.json (all metadata, independent of UI) + files/<songId>.<ext>
  L.exportAll = async function ({ withFiles = true } = {}) {
    const enc = new TextEncoder();
    const data = {
      format: 'jamtab-library', version: 1, exported: new Date().toISOString(), profiles: JT.profiles.list(),
      songs: await JT.db.all('songs'), setlists: await JT.db.all('setlists'), log: await JT.db.all('log'), routines: await JT.db.all('routines'),
      settings: Object.fromEntries(JT.profiles.list().map((p) => [p.id, JT.LS.get('jt.settings.' + p.id, {})])),
    };
    const delete_secrets = (s) => { for (const k in s) { delete s[k].token; delete s[k].server; } };
    delete_secrets(data.settings);
    const files = [{ name: 'library.json', data: enc.encode(JSON.stringify(data, null, 1)) }];
    if (withFiles) for (const s of data.songs) { const b = await JT.db.get('blobs', s.id); if (b) files.push({ name: `files/${s.id}.${s.ext}`, data: new Uint8Array(b.data) }); }
    return JT.zip.write(files);
  };
  L.importBackup = async function (arrayBuf) {
    const m = await JT.zip.read(arrayBuf);
    const lib = JSON.parse(new TextDecoder().decode(m.get('library.json')));
    if (lib.format !== 'jamtab-library') throw new Error('Not a Jam Tab backup');
    const known = new Set(JT.profiles.list().map((p) => p.id));
    const plist = JT.profiles.list();
    for (const p of lib.profiles || []) if (!known.has(p.id)) plist.push(p);
    JT.LS.set('jt.profiles', plist);
    let n = 0;
    for (const s of lib.songs) {
      await JT.db.put('songs', s);
      const f = m.get(`files/${s.id}.${s.ext}`);
      if (f) await JT.db.put('blobs', { id: s.id, data: f.buffer.slice(f.byteOffset, f.byteOffset + f.byteLength) });
      n++;
    }
    for (const x of lib.setlists || []) await JT.db.put('setlists', x);
    for (const x of lib.log || []) await JT.db.put('log', x);
    for (const x of lib.routines || []) await JT.db.put('routines', x);
    for (const [pid, st] of Object.entries(lib.settings || {})) {
      const cur = JT.LS.get('jt.settings.' + pid, {});
      JT.LS.set('jt.settings.' + pid, Object.assign({}, st, { server: cur.server, token: cur.token }));
    }
    return n;
  };
  L.exportTextOnly = async function () { // setlists, settings, alphaTex sources: small & diff-friendly (for a private git repo)
    const songs = await JT.db.all('songs'); const files = [];
    const meta = songs.map((s) => Object.assign({}, s));
    for (const s of songs) if (s.kind === 'tex' || s.kind === 'chordpro') {
      const b = await JT.db.get('blobs', s.id); if (b) files.push({ name: `files/${s.id}.${s.ext}`, data: new Uint8Array(b.data) });
    }
    const lib = { format: 'jamtab-library', version: 1, textOnly: true, profiles: JT.profiles.list(), songs: meta, setlists: await JT.db.all('setlists'), log: [], routines: await JT.db.all('routines'), settings: {} };
    files.unshift({ name: 'library.json', data: new TextEncoder().encode(JSON.stringify(lib, null, 1)) });
    return JT.zip.write(files);
  };
})();
