/* Recording with latency compensation, on-device pitch feedback, voice commands, chord chart & backing generator. */
(function () {
  'use strict';
  const JT = window.JT;
  const { h, $ } = JT;
  const NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const noteName = (m) => NOTES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);

  // ---------------------------------------------------------------- recording
  const R = (JT.rec = {});
  let cur = null; // {rec, stream, chunks, start, ctx, raf}

  R.stopAll = function () { if (cur) stopRec(true); stopPlayback(); };

  // autocorrelation pitch detector (monophonic, 70 Hz – 1.2 kHz)
  function detectPitch(buf, sr) {
    let rms = 0; for (let i = 0; i < buf.length; i++) rms += buf[i] * buf[i]; rms = Math.sqrt(rms / buf.length);
    if (rms < 0.01) return null;
    const minLag = Math.floor(sr / 1200), maxLag = Math.floor(sr / 70); let best = -1, bestV = 0;
    const c = new Float32Array(maxLag + 1);
    for (let lag = minLag; lag <= maxLag; lag++) { let s = 0; for (let i = 0; i < buf.length - lag; i++) s += buf[i] * buf[i + lag]; c[lag] = s; }
    let c0 = 0; for (let i = 0; i < buf.length; i++) c0 += buf[i] * buf[i];
    // first strong peak after the initial dip
    let dip = minLag; while (dip < maxLag && c[dip] > c[dip + 1]) dip++;
    for (let lag = dip; lag <= maxLag; lag++) if (c[lag] > bestV) { bestV = c[lag]; best = lag; }
    if (best < 0 || bestV / c0 < 0.5) return null;
    const a = c[best - 1] || c[best], b = c[best], d = c[best + 1] || c[best];
    const shift = (a - d) / (2 * (a - 2 * b + d) || 1);
    const f = sr / (best + shift);
    return { freq: f, midi: 69 + 12 * Math.log2(f / 440) };
  }
  R.detectPitch = detectPitch;

  function expectedMidis(S) { // notes in the beats currently being played (from alphaTab cursor)
    const out = [];
    try {
      const beats = S.api.activeBeats || S._active;
      if (beats) for (const b of beats) for (const n of b.notes || []) out.push(n.realValue);
    } catch { /* ignore */ }
    return out;
  }

  function stopPlayback() { if (R.audio) { R.audio.pause(); R.audio = null; } }

  async function startRec(S, feedback, ui) {
    if (cur) return;
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }); }
    catch (e) { return JT.toast('Microphone unavailable: ' + e.message); }
    const rec = new MediaRecorder(stream), chunks = [];
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    cur = { rec, stream, chunks, start: performance.now(), score: { frames: 0, hits: 0 }, shown: ui };
    S.api.activeBeatsChanged && S.api.activeBeatsChanged.on((e) => { S._active = e.activeBeats; });
    if (feedback) {
      const ctx = new (window.AudioContext || window.webkitAudioContext)(); cur.ctx = ctx;
      const an = ctx.createAnalyser(); an.fftSize = 4096; ctx.createMediaStreamSource(stream).connect(an);
      const buf = new Float32Array(an.fftSize);
      const tick = () => {
        if (!cur) return;
        an.getFloatTimeDomainData(buf);
        const p = detectPitch(buf, ctx.sampleRate);
        const exp = expectedMidis(S);
        if (p) {
          const m = Math.round(p.midi), cents = Math.round((p.midi - m) * 100);
          let txt = `Heard ${noteName(m)} (${cents >= 0 ? '+' : ''}${cents}¢)`;
          if (exp.length) {
            cur.score.frames++;
            const ok = exp.some((e) => Math.abs(((e - p.midi + 6) % 12 + 12) % 12 - 6) < 0.5);
            if (ok) cur.score.hits++;
            txt += ` · expected ${exp.map(noteName).join('/')} ${ok ? '✓' : '✗'}`;
          }
          cur.shown.textContent = txt;
        }
        cur.raf = requestAnimationFrame(tick);
      };
      tick();
    }
    rec.start(250);
    S.api.stop(); S.api.play();
    cur.songStartWall = performance.now();
    JT.toast('Recording…');
  }

  async function stopRec(silent) {
    if (!cur) return;
    const c = cur; cur = null; cancelAnimationFrame(c.raf);
    const done = new Promise((r) => { c.rec.onstop = r; }); c.rec.stop(); await done;
    c.stream.getTracks().forEach((t) => t.stop()); if (c.ctx) c.ctx.close();
    const S = JT.player.current(); if (!S) return;
    S.api.pause();
    const blob = new Blob(c.chunks, { type: c.rec.mimeType || 'audio/webm' });
    const pct = c.score.frames > 20 ? Math.round((c.score.hits / c.score.frames) * 100) : null;
    const take = { id: JT.uid(), songId: S.song.id, profile: JT.profiles.current().id, ts: Date.now(), blob, latencyMs: JT.settings.get('latencyMs'), speed: S.speed, accuracy: pct, mime: blob.type };
    await JT.db.put('takes', take);
    if (!silent) JT.toast(pct != null ? `Take saved · pitch match ${pct}%` : 'Take saved');
    if (!silent && S.panelTab === 'tools') JT.player.rebuildPanel && JT.player.rebuildPanel();
  }

  R.panel = function (b, S) {
    const live = h('div', { class: 'hint', id: 'pitch-live' }, JT.settings.get('pitchFeedback') ? 'Pitch feedback appears here while recording.' : '');
    b.append(h('div', { class: 'row wrap' },
      h('button', { id: 'rec-btn', onclick: async (e) => { if (cur) { await stopRec(); e.target.textContent = '● Record'; refresh(); } else { await startRec(S, JT.settings.get('pitchFeedback'), live); e.target.textContent = '■ Stop'; } } }, '● Record'),
      h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: JT.settings.get('pitchFeedback'), onchange: (e) => JT.settings.set('pitchFeedback', e.target.checked) }), 'Pitch feedback (single notes)'),
      h('label', {}, 'Latency ', h('input', { class: 'num wide', type: 'number', step: 5, value: JT.settings.get('latencyMs'), onchange: (e) => JT.settings.set('latencyMs', +e.target.value) }), ' ms')));
    b.append(live);
    b.append(h('p', { class: 'hint' }, 'Use headphones. Latency is how late your recording lags the backing; raise it until takes line up when replayed.'));
    const list = h('div', {}); b.append(list);
    async function refresh() {
      const takes = (await JT.db.all('takes')).filter((t) => t.songId === S.song.id).sort((a, b) => b.ts - a.ts);
      list.innerHTML = '';
      takes.forEach((t) => list.append(h('div', { class: 'row' },
        h('span', {}, new Date(t.ts).toLocaleString() + ` · ${Math.round(t.speed * 100)}%` + (t.accuracy != null ? ` · ${t.accuracy}% pitch` : '')),
        h('button', { onclick: () => replay(S, t) }, '▶ Replay with tab'),
        h('button', { onclick: () => JT.saveFile(`take-${t.id}.webm`, t.blob) }, 'Save'),
        h('button', { onclick: async () => { await JT.db.del('takes', t.id); refresh(); } }, '✕'))));
    }
    refresh();
  };
  function replay(S, t) {
    stopPlayback();
    const a = (R.audio = new Audio(URL.createObjectURL(t.blob)));
    S.api.playbackSpeed = t.speed || S.speed; S.api.stop();
    const lat = t.latencyMs || 0;
    // start the tab, and the take after the latency offset so both line up
    S.api.play();
    if (lat >= 0) setTimeout(() => a.play(), 0), (a.currentTime = lat / 1000);
    else setTimeout(() => a.play(), -lat);
    JT.toast('Replaying take');
  }

  // ---------------------------------------------------------------- voice commands
  const V = (JT.voice = {});
  let recog = null;
  V.supported = () => !!(window.SpeechRecognition || window.webkitSpeechRecognition);
  V.handle = function (txt) {
    const S = JT.player.current(); if (!S) return false;
    txt = txt.toLowerCase().trim();
    const n = (re) => { const m = txt.match(re); return m ? +m[1] : null; };
    let m;
    if ((m = txt.match(/loop (?:bars? )?(\d+) (?:to|through|-|two|too) (\d+)/))) { JT.player.cmd.loop(+m[1] - 1, +m[2] - 1); return true; }
    if ((m = txt.match(/(?:go to|jump to|bar) (?:bar )?(\d+)/))) { JT.player.cmd.seek(+m[1] - 1); return true; }
    if ((m = txt.match(/speed (?:to )?(\d+)/))) { JT.player.cmd.speed(+m[1] / 100); return true; }
    if (/(clear|stop) loop|no loop/.test(txt)) { JT.player.cmd.clearLoop(); return true; }
    if (/^(play|start|go)$|resume/.test(txt)) { JT.player.cmd.play(); return true; }
    if (/pause|^stop/.test(txt)) { JT.player.cmd.pause(); return true; }
    if (/faster|speed up/.test(txt)) { JT.player.cmd.speed(S.speed + 0.05); return true; }
    if (/slower|slow down/.test(txt)) { JT.player.cmd.speed(S.speed - 0.05); return true; }
    if (/count.?in (on|off)/.test(txt)) { JT.settings.set('countIn', /on/.test(txt)); S.api.countInVolume = /on/.test(txt) ? 1 : 0; return true; }
    if (/(next|previous) bar/.test(txt)) { JT.player.cmd.seek(S.bar + (/next/.test(txt) ? 1 : -1)); return true; }
    return n(/(\d+)/) === null && false;
  };
  V.panel = function (b) {
    if (!V.supported()) return b.append(h('p', { class: 'hint' }, 'Voice commands need a browser with speech recognition (Chrome). Not available in this WebView.'));
    const st = h('span', { class: 'hint' }, recog ? 'Listening…' : 'Off');
    b.append(h('div', { class: 'row' }, h('button', { onclick: () => { recog ? V.stop() : V.start(st); st.textContent = recog ? 'Listening…' : 'Off'; } }, 'Toggle voice control'), st));
    b.append(h('p', { class: 'hint' }, 'Say: “loop bars 12 to 16”, “speed 70”, “play”, “pause”, “faster”, “slower”, “next bar”, “clear loop”, “count in on”.'));
  };
  V.start = function (st) {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition; recog = new SR();
    recog.continuous = true; recog.interimResults = false; recog.lang = 'en-US';
    recog.onresult = (e) => { const t = e.results[e.results.length - 1][0].transcript; const ok = V.handle(t); JT.toast((ok ? '🎤 ' : '🎤 ? ') + t, 1500); };
    recog.onend = () => { if (recog) try { recog.start(); } catch { /* ignore */ } };
    recog.start();
  };
  V.stop = function () { const r = recog; recog = null; if (r) r.stop(); };

  // ---------------------------------------------------------------- chord chart (ChordPro / plain) + backing generator
  const DIAG = { // frets low E..high e; x = muted
    C: 'x32010', D: 'xx0232', E: '022100', F: '133211', G: '320003', A: 'x02220', B: 'x24442',
    Am: 'x02210', Bm: 'x24432', Cm: 'x35543', Dm: 'xx0231', Em: '022000', Fm: '133111', Gm: '355333',
    A7: 'x02020', B7: 'x21202', C7: 'x32310', D7: 'xx0212', E7: '020100', G7: '320001',
    Dsus4: 'xx0233', Asus4: 'x02230', Cmaj7: 'x32000', Fmaj7: 'xx3210', Amaj7: 'x02120', Em7: '022030', Am7: 'x02010', Dm7: 'xx0211',
  };
  function chordSvg(name, left) {
    const f = DIAG[name]; if (!f) return null;
    const strings = f.split(''); const order = left ? strings.slice().reverse() : strings;
    let s = '<svg viewBox="0 0 60 70" width="54" height="64">';
    for (let i = 0; i < 6; i++) s += `<line x1="${8 + i * 9}" y1="14" x2="${8 + i * 9}" y2="64" stroke="currentColor" stroke-width="1"/>`;
    for (let j = 0; j < 6; j++) s += `<line x1="8" y1="${14 + j * 10}" x2="53" y2="${14 + j * 10}" stroke="currentColor" stroke-width="${j === 0 ? 3 : 1}"/>`;
    order.forEach((c, i) => {
      const x = 8 + i * 9;
      if (c === 'x') s += `<text x="${x}" y="10" font-size="9" text-anchor="middle" fill="currentColor">×</text>`;
      else if (c === '0') s += `<circle cx="${x}" cy="8" r="2.5" fill="none" stroke="currentColor"/>`;
      else s += `<circle cx="${x}" cy="${14 + (+c - 0.5) * 10}" r="3.6" fill="currentColor"/>`;
    });
    return s + '</svg>';
  }
  JT.chords = {
    parse: (text) => JT.lib.parseChordPro(text),
    render(text, opts = {}) {
      const { meta, lines } = JT.lib.parseChordPro(text);
      const root = h('div', { class: 'chart' });
      const seen = new Set(); const sectionChords = [];
      let section = null;
      for (const ln of lines) {
        if (ln.dir) {
          if (/^(start_of|so)/.test(ln.dir)) { section = h('div', { class: 'csec' }, h('div', { class: 'chead' }, ln.text || ln.dir.replace(/start_of_?/, '') || '')); root.append(section); }
          else if (/^(end_of|eo)/.test(ln.dir)) section = null;
          else if (/^(comment|c|ci|cb)$/.test(ln.dir)) (section || root).append(h('div', { class: 'cmt' }, ln.text));
          continue;
        }
        const raw = ln.raw; const target = section || root;
        if (!raw.trim()) { target.append(h('div', { class: 'gap' })); continue; }
        const parts = []; const re = /\[([^\]]+)\]/g; let last = 0, m; const cs = [];
        while ((m = re.exec(raw))) { parts.push({ chord: null, text: raw.slice(last, m.index) }); parts.push({ chord: m[1], text: '' }); last = re.lastIndex; }
        parts.push({ chord: null, text: raw.slice(last) });
        if (!cs.length && !/\[/.test(raw)) { // plain line or chord-only line "Am  F  C  G"
          const toks = raw.trim().split(/\s+/);
          if (toks.length && toks.every((t) => /^[A-G][#b]?(m|maj|min|dim|aug|sus|add|\d)*(\/[A-G][#b]?)?$/.test(t))) { toks.forEach((t) => seen.add(t.split('/')[0])); target.append(h('div', { class: 'lyric chordonly' }, raw)); continue; }
          target.append(h('div', { class: 'lyric' }, raw)); continue;
        }
        const row = h('div', { class: 'cl' });
        let cur2 = { chord: '', text: '' }; const segs = [];
        for (const p of parts) { if (p.chord) { if (cur2.chord || cur2.text) segs.push(cur2); cur2 = { chord: p.chord, text: '' }; seen.add(p.chord.split('/')[0]); } else cur2.text += p.text; }
        segs.push(cur2);
        segs.forEach((sg) => row.append(h('span', { class: 'seg' }, h('i', {}, sg.chord || ' '), h('b', {}, sg.text || ' '))));
        target.append(row);
      }
      if (opts.diagrams !== false && seen.size) {
        const box = h('div', { class: 'diagrams' });
        [...seen].forEach((c) => { const svg = chordSvg(c, opts.left); if (svg) { const d = h('div', { class: 'dg' }, h('div', {}, c)); d.insertAdjacentHTML('beforeend', svg); box.append(d); } });
        if (box.children.length) root.prepend(box);
      }
      return { el: root, meta, chords: [...seen] };
    },
    transpose(text, semis) {
      const up = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
      const fl = { Db: 'C#', Eb: 'D#', Gb: 'F#', Ab: 'G#', Bb: 'A#' };
      const sh = (c) => c.replace(/^([A-G][#b]?)/, (r) => up[(((up.indexOf(fl[r] || r) + semis) % 12) + 12) % 12]).replace(/\/([A-G][#b]?)/, (_, r) => '/' + up[(((up.indexOf(fl[r] || r) + semis) % 12) + 12) % 12]);
      let out = text.replace(/\[([^\]]+)\]/g, (_, c) => '[' + sh(c) + ']');
      out = out.split('\n').map((l) => { const t = l.trim().split(/\s+/); return t.length && t.every((x) => /^[A-G][#b]?(m|maj|min|dim|aug|sus|add|\d)*(\/[A-G][#b]?)?$/.test(x)) ? l.replace(/[A-G][#b]?(?:m|maj|min|dim|aug|sus|add|\d)*(?:\/[A-G][#b]?)?/g, sh) : l; }).join('\n');
      return out;
    },
    /** Build an alphaTex backing track (bass roots + drums) from a ChordPro text. One bar per chord change line-segment. */
    backingTex(text, tempo = 100) {
      const { meta, lines } = JT.lib.parseChordPro(text);
      const roots = []; const chordRe = /^([A-G][#b]?)/;
      const semi = { C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11 };
      for (const ln of lines) {
        if (ln.dir) continue;
        const cs = []; (ln.raw || '').replace(/\[([^\]]+)\]/g, (_, c) => cs.push(c));
        if (!cs.length) { const t = (ln.raw || '').trim().split(/\s+/); if (t.length && t.every((x) => /^[A-G][#b]?(m|maj|min|dim|aug|sus|add|\d)*(\/[A-G][#b]?)?$/.test(x))) cs.push(...t); }
        cs.forEach((c) => { const m = c.match(chordRe); if (m) roots.push(semi[m[1]]); });
      }
      if (!roots.length) throw new Error('No chords found');
      // bass on E1 string (string 4): fret = semitone above E; wrap roots >= 12 down (A=5 ... keep fret < 12)
      const fretFor = (s) => ((s - 4 + 12) % 12);
      const bass = roots.map((r) => { const f = fretFor(r); return `${f}.4.4 ${f}.4.4 ${f}.4.4 ${f}.4.4 |`; }).join('\n');
      const dr = roots.map(() => ':8 (36 42) 42 (38 42) 42 (36 42) 42 (38 42) 42 |').join('\n');
      return `\\title "${(meta.title || 'Backing').replace(/"/g, '')} (backing)"\n\\tempo ${tempo}\n\\ts 4 4\n.\n\\track "Bass" "Bass"\n\\staff{tabs}\n\\tuning E1 A1 D2 G2\n\\instrument 33\n${bass}\n\n\\track "Drums" "Drums"\n\\staff{score}\n\\instrument percussion\n${dr}\n`;
    },
  };
})();
