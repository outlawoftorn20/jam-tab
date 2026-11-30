/* Jam Tab app shell: router + library, setlists, practice, settings, editor, chords, server views. */
(function () {
  'use strict';
  const JT = window.JT;
  const { h, $, esc } = JT;
  const view = () => $('#view');
  const INSTR = ['guitar', 'bass', 'drums', 'vocals'];
  const state = { q: '', instr: '', tab: 'all', sort: 'title' };

  // ---------------------------------------------------------------- router
  const routes = [
    [/^#?\/?$|^#\/library$/, () => libraryView()],
    [/^#\/song\/([^/]+)$/, (id) => JT.player.open(id)],
    [/^#\/chords\/([^/]+)$/, (id) => chordsView(id)],
    [/^#\/edit\/([^/]+)$/, (id) => editorView(id)],
    [/^#\/compare\/([^/]+)\/([^/]+)$/, (a, b) => compareView(a, b)],
    [/^#\/setlists$/, () => setlistsView()],
    [/^#\/setlist\/([^/]+)$/, (id) => setlistView(id)],
    [/^#\/setlist\/([^/]+)\/play\/(\d+)$/, (id, i) => playSetlist(id, +i)],
    [/^#\/practice$/, () => practiceView()],
    [/^#\/settings$/, () => settingsView()],
    [/^#\/server$/, () => serverView()],
  ];
  let navToken = 0;
  async function route() {
    const tok = ++navToken;
    const hash = location.hash || '#/library';
    if (!/^#\/song\/|\/play\//.test(hash)) await JT.player.close();
    document.body.classList.toggle('inplayer', /^#\/song\/|\/play\//.test(hash));
    JT.$$('.nav a').forEach((a) => a.classList.toggle('on', hash.startsWith(a.getAttribute('href')) || (a.getAttribute('href') === '#/library' && /^#\/(song|chords|edit|compare)/.test(hash))));
    for (const [re, fn] of routes) {
      const m = hash.match(re);
      if (m) { try { await fn(...m.slice(1)); } catch (e) { console.error(e); if (tok === navToken) view().innerHTML = `<div class="empty">Something went wrong: ${esc(e.message)}</div>`; } return; }
    }
    location.hash = '#/library';
  }
  window.addEventListener('hashchange', route);

  // ---------------------------------------------------------------- importing
  JT.importFiles = async function (files) {
    let ok = 0, last = null;
    for (const f of files) {
      try { last = await JT.lib.importFile(f.name, await f.arrayBuffer()); ok++; }
      catch (e) { console.error(e); JT.toast(`${f.name}: ${e.message}`, 4000); }
    }
    if (ok) { JT.toast(`Imported ${ok} file${ok > 1 ? 's' : ''}`); if (/library|^#?$/.test(location.hash) || !location.hash) libraryView(); }
    return last;
  };
  // Android shell calls this for share / "open with" intents.
  JT.nativeImport = async function (name, b64) {
    const bin = atob(b64); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    const s = await JT.importFiles([new File([u], name)]);
    if (s) location.hash = s.kind === 'chordpro' ? '#/chords/' + s.id : '#/song/' + s.id;
  };
  function pickFiles(group) {
    const inp = h('input', { type: 'file', multiple: true, accept: JT.lib.ACCEPT, onchange: async () => { if (inp.files.length) { await JT.importFiles(Array.from(inp.files)); } } });
    inp.click();
  }
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => { e.preventDefault(); if (e.dataTransfer.files.length) JT.importFiles(Array.from(e.dataTransfer.files)); });

  // ---------------------------------------------------------------- library
  async function libraryView() {
    const v = view(); v.innerHTML = '';
    const songs = await JT.lib.songs();
    const wrap = h('div', { class: 'page' });
    const head = h('div', { class: 'lhead' },
      h('input', { type: 'search', id: 'q', placeholder: 'Search title, artist…', value: state.q, oninput: (e) => { state.q = e.target.value; paint(); } }),
      h('button', { class: 'primary', onclick: () => pickFiles() }, '＋ Import'),
      h('button', { onclick: () => menuNew() }, 'New…'));
    const tabs = h('div', { class: 'chips' },
      [['all', 'All'], ['fav', '★ Favourites'], ['recent', 'Recent']].map(([k, t]) => h('button', { class: 'chip' + (state.tab === k ? ' on' : ''), onclick: () => { state.tab = k; libraryView(); } }, t)),
      h('span', { class: 'sep' }),
      INSTR.map((i) => h('button', { class: 'chip' + (state.instr === i ? ' on' : ''), onclick: () => { state.instr = state.instr === i ? '' : i; libraryView(); } }, i)),
      h('select', { onchange: (e) => { state.sort = e.target.value; paint(); }, 'aria-label': 'Sort' }, [['title', 'Title'], ['artist', 'Artist'], ['added', 'Newest'], ['plays', 'Most played']].map(([k, t]) => h('option', { value: k, selected: state.sort === k }, t))));
    const list = h('div', { class: 'songs' });
    wrap.append(head, tabs, list);
    if (!songs.length) wrap.append(h('div', { class: 'empty' }, h('p', {}, 'Your library is empty.'), h('p', {}, 'Import Guitar Pro (.gp, .gp5…), MusicXML or alphaTex files, or load a demo song.'), h('button', { class: 'primary', onclick: async () => { const s = await JT.lib.importFile('Demo - Jam Tab Blues.tex', new TextEncoder().encode(JT.DEMO_TEX)); JT.toast('Demo added'); libraryView(); } }, 'Add demo song')));
    v.append(wrap);
    function paint() {
      const q = state.q.toLowerCase();
      let rows = songs.filter((s) => (!q || (s.title + ' ' + s.artist + ' ' + s.album).toLowerCase().includes(q)) && (!state.instr || s.tracks.some((t) => t.instrument === state.instr)) && (state.tab !== 'fav' || s.fav));
      if (state.tab === 'recent') rows = rows.filter((s) => s.lastPlayed).sort((a, b) => b.lastPlayed - a.lastPlayed).slice(0, 40);
      else rows.sort((a, b) => state.sort === 'added' ? b.added - a.added : state.sort === 'plays' ? (b.plays || 0) - (a.plays || 0) : (a[state.sort] || '').localeCompare(b[state.sort] || ''));
      // collapse revisions of the same group under the newest
      list.innerHTML = '';
      rows.forEach((s) => list.append(songRow(s)));
      if (songs.length && !rows.length) list.append(h('div', { class: 'empty' }, 'No songs match.'));
    }
    paint();
  }
  function songRow(s) {
    const pct = s.bars ? Math.round(((s.learned || []).length / s.bars) * 100) : 0;
    const ins = [...new Set(s.tracks.map((t) => t.instrument))].filter((x) => x !== 'other');
    return h('div', { class: 'song', onclick: (e) => { if (e.target.closest('button')) return; location.hash = (s.kind === 'chordpro' ? '#/chords/' : '#/song/') + s.id; } },
      h('div', { class: 'sinfo' }, h('b', {}, s.title || 'Untitled', s.rev ? h('em', {}, ' · ' + s.rev) : ''), h('span', {}, [s.artist, s.bars ? s.bars + ' bars' : '', s.tempo ? '♩=' + Math.round(s.tempo) : ''].filter(Boolean).join(' · ')),
        h('div', { class: 'tags' }, ins.map((i) => h('i', {}, i)), s.videos.length ? h('i', { class: 'vid' }, '▶ video') : null, s.kind === 'chordpro' ? h('i', {}, 'chords') : null)),
      pct ? h('div', { class: 'ring', title: pct + '% learned' }, pct + '%') : null,
      h('button', { class: 'ib', title: 'Favourite', onclick: async () => { s.fav = !s.fav; await JT.lib.save(s); libraryView(); } }, s.fav ? '★' : '☆'),
      h('button', { class: 'ib', title: 'More', onclick: () => songMenu(s) }, '⋯'));
  }
  function menuNew() {
    dialog('Create', [
      ['Blank tab (alphaTex editor)', async () => { const s = await JT.lib.importFile('New tab.tex', new TextEncoder().encode(BLANK_TEX)); location.hash = '#/edit/' + s.id; }],
      ['Paste ChordPro / plain-text chords', async () => { location.hash = '#/edit/new-chordpro'; }],
      ['Add demo song', async () => { await JT.lib.importFile('Demo - Jam Tab Blues.tex', new TextEncoder().encode(JT.DEMO_TEX)); libraryView(); }],
    ]);
  }
  const BLANK_TEX = '\\title "New tab"\n\\tempo 100\n.\n\\track "Guitar"\n\\staff{score tabs}\n\\instrument 25\n:4 0.6 3.6 5.6 3.6 | 0.5 2.5 3.5 2.5 | 0.6 3.6 5.6 3.6 | 0.6 {v} 3.6 5.6 3.6 |\n';
  function dialog(title, items, extra) {
    const d = h('div', { class: 'modal', onclick: (e) => { if (e.target === d) d.remove(); } },
      h('div', { class: 'card' }, h('h3', {}, title), extra || null, items.map(([t, fn, cls]) => h('button', { class: 'menuitem ' + (cls || ''), onclick: async () => { d.remove(); await fn(); } }, t)), h('button', { class: 'menuitem dim', onclick: () => d.remove() }, 'Cancel')));
    document.body.append(d);
  }
  function songMenu(s) {
    dialog(s.title || 'Song', [
      ['Edit info', () => editInfo(s)],
      s.kind === 'tex' ? ['Edit alphaTex', () => { location.hash = '#/edit/' + s.id; }] : null,
      s.kind !== 'chordpro' ? ['Add another version (revision)…', () => addRevision(s)] : null,
      ['Compare versions…', () => compareMenu(s)],
      ['Add to setlist…', () => addToSetlist(s)],
      ['Export original file', async () => JT.saveFile(`${s.title}.${s.ext}`, new Blob([await JT.lib.bytes(s.id)]))],
      JT.server.me ? ['Send to server (transcribe/convert)…', () => serverSongAction(s)] : null,
      ['Delete', async () => { if (await JT.confirm(`Delete “${s.title}”?`)) { await JT.lib.remove(s.id); libraryView(); } }, 'danger'],
    ].filter(Boolean));
  }
  async function editInfo(s) {
    const t = await JT.prompt('Title', s.title); if (t == null) return;
    const a = await JT.prompt('Artist', s.artist); if (a == null) return;
    s.title = t; s.artist = a; await JT.lib.save(s); libraryView();
  }
  async function addRevision(s) {
    const inp = h('input', { type: 'file', accept: JT.lib.ACCEPT, onchange: async () => {
      const f = inp.files[0]; if (!f) return;
      const label = (await JT.prompt('Label for the new version (e.g. “Plus 2024”)', 'v2')) || 'v2';
      const group = s.group || JT.uid();
      if (!s.group) { s.group = group; s.rev = s.rev || 'v1'; await JT.lib.save(s); }
      const n = await JT.lib.importFile(f.name, await f.arrayBuffer(), { group, rev: label });
      n.title = s.title; n.artist = s.artist || n.artist; await JT.lib.save(n); JT.toast('Version added'); libraryView();
    } }); inp.click();
  }
  async function compareMenu(s) {
    const all = (await JT.lib.songs()).filter((x) => x.id !== s.id && x.kind !== 'chordpro' && (x.group && x.group === s.group || x.title === s.title || true));
    if (!all.length) return JT.toast('No other songs to compare with');
    const sel = h('select', {}, all.map((x) => h('option', { value: x.id }, `${x.title} ${x.rev ? '(' + x.rev + ')' : ''} – ${x.artist || x.ext}`)));
    dialog('Compare with…', [['Compare', () => { location.hash = `#/compare/${s.id}/${sel.value}`; }]], sel);
  }

  // ---------------------------------------------------------------- compare revisions
  async function compareView(a, b) {
    const v = view(); v.innerHTML = '';
    const [sa, sb] = await Promise.all([JT.lib.song(a), JT.lib.song(b)]);
    const wrap = h('div', { class: 'page' }, h('button', { onclick: () => history.back() }, '‹ Back'), h('h2', {}, 'Compare versions'));
    const table = h('table', { class: 'cmp' }, h('tr', {}, h('th', {}), h('th', {}, `${sa.title} ${sa.rev}`), h('th', {}, `${sb.title} ${sb.rev}`)));
    const row = (k, x, y) => table.append(h('tr', { class: String(x) !== String(y) ? 'diff' : '' }, h('td', {}, k), h('td', {}, x), h('td', {}, y)));
    row('Bars', sa.bars, sb.bars); row('Tempo', Math.round(sa.tempo), Math.round(sb.tempo)); row('Tracks', sa.tracks.map((t) => t.name).join(', '), sb.tracks.map((t) => t.name).join(', ')); row('Format', sa.ext, sb.ext); row('Size', sa.size, sb.size);
    wrap.append(table);
    const cols = h('div', { class: 'cmpcols' });
    for (const s of [sa, sb]) {
      const box = h('div', { class: 'cmpbox' }, h('h4', {}, `${s.title} ${s.rev}`)); const el = h('div', {}); box.append(el); cols.append(box);
      const buf = await JT.lib.bytes(s.id);
      const api = new alphaTab.AlphaTabApi(el, { core: { fontDirectory: 'vendor/font/' }, display: { scale: 0.6, resources: themeRes() }, player: { enablePlayer: false } });
      if (s.kind === 'tex') api.tex(new TextDecoder().decode(buf)); else api.load(new Uint8Array(buf));
    }
    wrap.append(cols); v.append(wrap);
  }
  function themeRes() { return JT.settings.get('theme') === 'light' ? { mainGlyphColor: '#111', staffLineColor: '#777', barSeparatorColor: '#222', scoreInfoColor: '#000' } : { mainGlyphColor: '#eceff4', staffLineColor: '#8a93a3', barSeparatorColor: '#c3c9d4', scoreInfoColor: '#fff' }; }

  // ---------------------------------------------------------------- alphaTex editor / new chordpro
  async function editorView(id) {
    const v = view(); v.innerHTML = '';
    let song = null, text = '', isChord = false;
    if (id === 'new-chordpro') { isChord = true; text = '{title: New song}\n{artist: }\n\n{start_of_verse}\n[Am]Words go [F]here with [C]chords in [G]brackets\n{end_of_verse}\n'; }
    else { song = await JT.lib.song(id); text = new TextDecoder().decode(await JT.lib.bytes(id)); isChord = song.kind === 'chordpro'; }
    const ta = h('textarea', { class: 'code', spellcheck: false }, text);
    const prev = h('div', { class: 'preview' });
    const msg = h('div', { class: 'hint' });
    let api;
    const render = JT.debounce(() => {
      msg.textContent = '';
      if (isChord) { prev.innerHTML = ''; prev.append(JT.chords.render(ta.value).el); return; }
      try { JT.lib.parseTex(ta.value); } catch (e) { msg.textContent = 'alphaTex: ' + (e.message || e); return; }
      if (!api) { prev.innerHTML = ''; api = new alphaTab.AlphaTabApi(prev, { core: { fontDirectory: 'vendor/font/' }, display: { scale: 0.8, resources: themeRes() }, player: { enablePlayer: false } }); }
      api.tex(ta.value);
    }, 400);
    ta.addEventListener('input', render);
    const save = async () => {
      const bytes = new TextEncoder().encode(ta.value);
      if (!song) { song = await JT.lib.importFile('new.' + (isChord ? 'cho' : 'tex'), bytes); }
      else {
        const meta = isChord ? (() => { const m = JT.lib.parseChordPro(ta.value).meta; return { title: m.title || song.title, artist: m.artist || song.artist }; })() : JT.lib.scoreMeta(JT.lib.parseTex(ta.value));
        Object.assign(song, meta, { size: bytes.length }); if (!isChord) song.sections = JT.lib.sectionsOf(JT.lib.parseTex(ta.value));
        await JT.db.put('blobs', { id: song.id, data: bytes.buffer }); await JT.lib.save(song);
      }
      JT.toast('Saved');
    };
    v.append(h('div', { class: 'page editor' },
      h('div', { class: 'row' }, h('button', { onclick: () => history.back() }, '‹ Back'), h('b', {}, isChord ? 'ChordPro editor' : 'alphaTex editor'),
        h('button', { class: 'primary', onclick: save }, 'Save'), h('button', { onclick: async () => { await save(); location.hash = (isChord ? '#/chords/' : '#/song/') + song.id; } }, 'Save & open'),
        !isChord ? h('a', { href: 'https://alphatab.net/docs/alphatex/introduction', target: '_blank', rel: 'noopener' }, 'alphaTex reference') : null),
      msg, h('div', { class: 'split' }, ta, prev)));
    render();
  }

  // ---------------------------------------------------------------- chords view
  async function chordsView(id) {
    const v = view(); v.innerHTML = '';
    const s = await JT.lib.song(id); let text = new TextDecoder().decode(await JT.lib.bytes(id)); let semis = 0;
    const out = h('div', { class: 'chartwrap' });
    const draw = () => { out.innerHTML = ''; const t = semis ? JT.chords.transpose(text, semis) : text; const r = JT.chords.render(t, { left: JT.settings.get('leftHanded') }); out.append(r.el); out.style.fontSize = JT.settings.get('stageFont') / 100 + 'em'; };
    const sc = { id: null };
    v.append(h('div', { class: 'page' },
      h('div', { class: 'row wrap' }, h('button', { onclick: () => history.back() }, '‹ Back'), h('b', {}, s.title), h('span', { class: 'dim' }, s.artist), h('span', { class: 'grow' }),
        h('button', { onclick: () => { semis--; draw(); } }, '♭'), h('span', {}, 'Key'), h('button', { onclick: () => { semis++; draw(); } }, '♯'),
        h('button', { onclick: () => { const x = JT.settings.get('stageFont'); JT.settings.set('stageFont', Math.max(80, x - 10)); draw(); } }, 'A−'), h('button', { onclick: () => { JT.settings.set('stageFont', Math.min(300, JT.settings.get('stageFont') + 10)); draw(); } }, 'A+'),
        h('button', { onclick: () => { if (sc.id) { clearInterval(sc.id); sc.id = null; } else sc.id = setInterval(() => window.scrollBy(0, 1), 60); } }, 'Auto-scroll'),
        h('button', { onclick: () => { location.hash = '#/edit/' + s.id; } }, 'Edit'),
        h('button', { onclick: async () => {
          try {
            const tex = JT.chords.backingTex(semis ? JT.chords.transpose(text, semis) : text, +(await JT.prompt('Tempo (BPM)', '100')) || 100);
            const n = await JT.lib.importFile(s.title + ' (backing).tex', new TextEncoder().encode(tex)); JT.toast('Backing track created'); location.hash = '#/song/' + n.id;
          } catch (e) { JT.toast('Could not generate: ' + e.message, 4000); }
        } }, 'Backing (bass+drums)'),
        JT.server.me ? h('button', { onclick: () => serverSongAction(s) }, 'Convert to tab (server LLM)') : null),
      out));
    draw();
    v.querySelector('.page').addEventListener('remove', () => clearInterval(sc.id));
    window.addEventListener('hashchange', () => clearInterval(sc.id), { once: true });
  }

  // ---------------------------------------------------------------- setlists
  async function setlistsView() {
    const v = view(); v.innerHTML = '';
    const lists = await JT.lib.setlists();
    const page = h('div', { class: 'page' }, h('div', { class: 'row' }, h('h2', {}, 'Setlists'), h('button', { class: 'primary', onclick: async () => { const n = await JT.prompt('Setlist name', 'Gig'); if (n) { const s = await JT.lib.newSetlist(n); location.hash = '#/setlist/' + s.id; } } }, '＋ New')));
    if (!lists.length) page.append(h('div', { class: 'empty' }, 'No setlists yet. Create one, then add songs from the library (⋯ → Add to setlist).'));
    lists.forEach((l) => page.append(h('div', { class: 'song', onclick: () => { location.hash = '#/setlist/' + l.id; } }, h('div', { class: 'sinfo' }, h('b', {}, l.name), h('span', {}, l.items.length + ' songs')))));
    v.append(page);
  }
  async function setlistView(id) {
    const v = view(); v.innerHTML = '';
    const sl = await JT.db.get('setlists', id); const songs = new Map((await JT.lib.songs()).map((s) => [s.id, s]));
    const save = () => JT.db.put('setlists', sl);
    const page = h('div', { class: 'page' }, h('div', { class: 'row wrap' }, h('button', { onclick: () => { location.hash = '#/setlists'; } }, '‹ Setlists'), h('h2', { class: 'grow' }, sl.name),
      h('button', { class: 'primary', onclick: () => { location.hash = `#/setlist/${id}/play/0`; } }, '▶ Play (stage mode)'),
      h('button', { onclick: async () => { const n = await JT.prompt('Rename', sl.name); if (n) { sl.name = n; await save(); setlistView(id); } } }, 'Rename'),
      h('button', { onclick: async () => { if (await JT.confirm('Delete setlist?')) { await JT.db.del('setlists', id); location.hash = '#/setlists'; } } }, 'Delete')));
    sl.items.forEach((it, i) => {
      const s = songs.get(it.songId); if (!s) return;
      page.append(h('div', { class: 'sitem' },
        h('div', { class: 'sinfo' }, h('b', {}, `${i + 1}. ${s.title}`), h('span', {}, s.artist)),
        h('label', {}, 'Speed ', h('input', { class: 'num', type: 'number', min: 25, max: 200, value: it.speed || '', placeholder: '—', onchange: async (e) => { it.speed = +e.target.value || null; await save(); } }), '%'),
        h('label', {}, 'Pitch ', h('input', { class: 'num', type: 'number', min: -12, max: 12, value: it.pitch || 0, onchange: async (e) => { it.pitch = +e.target.value; await save(); } })),
        s.tracks.length > 1 ? h('label', {}, 'Mute ', h('select', { onchange: async (e) => { const t = e.target.value; it.tracks = t === '' ? null : { [t]: { mute: true } }; await save(); } }, h('option', { value: '' }, '—'), s.tracks.map((t, k) => h('option', { value: k, selected: it.tracks && it.tracks[k] }, t.name)))) : null,
        h('input', { class: 'grow', type: 'text', placeholder: 'Notes (stage mode)', value: it.notes || '', onchange: async (e) => { it.notes = e.target.value; await save(); } }),
        h('button', { class: 'ib', onclick: async () => { if (i) { [sl.items[i - 1], sl.items[i]] = [sl.items[i], sl.items[i - 1]]; await save(); setlistView(id); } } }, '↑'),
        h('button', { class: 'ib', onclick: async () => { if (i < sl.items.length - 1) { [sl.items[i + 1], sl.items[i]] = [sl.items[i], sl.items[i + 1]]; await save(); setlistView(id); } } }, '↓'),
        h('button', { class: 'ib', onclick: async () => { sl.items.splice(i, 1); await save(); setlistView(id); } }, '✕'),
        h('button', { class: 'ib', onclick: () => { location.hash = `#/setlist/${id}/play/${i}`; } }, '▶')));
    });
    if (!sl.items.length) page.append(h('div', { class: 'empty' }, 'Empty. Use ⋯ → “Add to setlist” on a song.'));
    v.append(page);
  }
  async function addToSetlist(s) {
    const lists = await JT.lib.setlists();
    const items = lists.map((l) => [l.name, async () => { const d = s.defaults || {}; l.items.push({ songId: s.id, speed: d.speed ? Math.round(d.speed * 100) : null, pitch: d.pitch || 0, notes: '' }); await JT.db.put('setlists', l); JT.toast('Added to ' + l.name); }]);
    items.push(['＋ New setlist…', async () => { const n = await JT.prompt('Setlist name', 'Gig'); if (!n) return; const l = await JT.lib.newSetlist(n); l.items.push({ songId: s.id, speed: null, pitch: 0, notes: '' }); await JT.db.put('setlists', l); JT.toast('Added'); }]);
    dialog('Add to setlist', items);
  }
  async function playSetlist(id, i) {
    const sl = await JT.db.get('setlists', id); const it = sl.items[i];
    if (!it) { location.hash = '#/setlist/' + id; return; }
    await JT.player.open(it.songId, { setlist: sl, index: i, item: it, stage: true });
  }

  // ---------------------------------------------------------------- practice
  async function practiceView() {
    const v = view(); v.innerHTML = '';
    const logs = await JT.lib.logs(); const songs = await JT.lib.songs(); const byId = new Map(songs.map((s) => [s.id, s]));
    const now = Date.now(), day = 864e5;
    const sum = (from) => logs.filter((l) => l.ts >= from).reduce((a, l) => a + l.seconds, 0);
    const goal = JT.LS.get('jt.goal.' + JT.profiles.current().id, 30);
    const todayStart = new Date(); todayStart.setHours(0, 0, 0, 0);
    const today = sum(todayStart.getTime());
    const per = new Map(); logs.forEach((l) => per.set(l.songId, (per.get(l.songId) || 0) + l.seconds));
    const page = h('div', { class: 'page' }, h('h2', {}, 'Practice log'),
      h('div', { class: 'stats' },
        stat('Today', JT.fmtDur(today)), stat('7 days', JT.fmtDur(sum(now - 7 * day))), stat('All time', JT.fmtDur(sum(0))), stat('Streak', JT.lib.streak(logs) + ' d')),
      h('div', { class: 'row' }, 'Daily goal ', h('input', { class: 'num', type: 'number', min: 5, max: 600, value: goal, onchange: (e) => { JT.LS.set('jt.goal.' + JT.profiles.current().id, +e.target.value); practiceView(); } }), ' min',
        h('div', { class: 'progress' }, h('i', { style: `width:${Math.min(100, Math.round((today / 60 / goal) * 100))}%` })), h('span', {}, Math.min(100, Math.round((today / 60 / goal) * 100)) + '%')));
    // last 14 days bars
    const bars = h('div', { class: 'daybars' });
    for (let d = 13; d >= 0; d--) { const st = new Date(); st.setHours(0, 0, 0, 0); st.setDate(st.getDate() - d); const t = logs.filter((l) => l.ts >= st.getTime() && l.ts < st.getTime() + day).reduce((a, l) => a + l.seconds, 0); bars.append(h('div', { class: 'db', title: `${st.toDateString()}: ${JT.fmtDur(t)}` }, h('i', { style: `height:${Math.min(100, (t / 60 / goal) * 100)}%` }), h('span', {}, st.getDate()))); }
    page.append(bars);
    const stale = songs.filter((s) => s.plays && now - s.lastPlayed > 14 * day).sort((a, b) => a.lastPlayed - b.lastPlayed).slice(0, 6);
    if (stale.length) { page.append(h('h3', {}, 'Worth revisiting'), ...stale.map((s) => h('div', { class: 'song', onclick: () => { location.hash = '#/song/' + s.id; } }, h('div', { class: 'sinfo' }, h('b', {}, s.title), h('span', {}, `Last played ${Math.round((now - s.lastPlayed) / day)} days ago`))))); }
    page.append(h('h3', {}, 'Time per song'));
    [...per.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15).forEach(([id, sec]) => { const s = byId.get(id); if (!s) return; const pct = s.bars ? Math.round(((s.learned || []).length / s.bars) * 100) : 0; page.append(h('div', { class: 'song', onclick: () => { location.hash = '#/song/' + id; } }, h('div', { class: 'sinfo' }, h('b', {}, s.title), h('span', {}, `${JT.fmtDur(sec)} practised · ${pct}% of bars learned`)), h('div', { class: 'progress sm' }, h('i', { style: `width:${pct}%` })))); });
    if (!logs.length) page.append(h('div', { class: 'empty' }, 'Nothing logged yet. Time is logged automatically while you play a song.'));
    v.append(page);
  }
  const stat = (k, val) => h('div', { class: 'stat' }, h('b', {}, val), h('span', {}, k));

  // ---------------------------------------------------------------- settings
  async function settingsView() {
    const v = view(); v.innerHTML = '';
    const set = JT.settings.all(); const profs = JT.profiles.list(); const cur = JT.profiles.current();
    const sel = (key, opts) => h('select', { onchange: (e) => { JT.settings.set(key, e.target.value); JT.applyTheme(); } }, opts.map(([val, t]) => h('option', { value: val, selected: String(set[key]) === val }, t)));
    const page = h('div', { class: 'page settings' }, h('h2', {}, 'Settings'),
      h('h3', {}, 'Profile'),
      h('div', { class: 'row wrap' }, h('select', { onchange: (e) => { JT.profiles.set(e.target.value); JT.applyTheme(); settingsView(); } }, profs.map((p) => h('option', { value: p.id, selected: p.id === cur.id }, p.name))),
        h('button', { onclick: async () => { const n = await JT.prompt('New profile name'); if (n) { const p = JT.profiles.add(n); JT.profiles.set(p.id); JT.applyTheme(); settingsView(); } } }, '＋ Add'),
        h('button', { onclick: async () => { const n = await JT.prompt('Rename profile', cur.name); if (n) { JT.profiles.rename(cur.id, n); settingsView(); } } }, 'Rename'),
        profs.length > 1 ? h('button', { onclick: async () => { if (await JT.confirm(`Remove profile “${cur.name}” from the list? Its songs stay in storage but become hidden.`)) { JT.profiles.remove(cur.id); JT.profiles.set(JT.profiles.list()[0].id); settingsView(); } } }, 'Remove') : null),
      h('p', { class: 'hint' }, 'Each profile has its own library, setlists, practice log, progress and settings.'),
      h('h3', {}, 'Appearance & accessibility'),
      row('Theme', sel('theme', [['dark', 'Dark'], ['light', 'Light'], ['contrast', 'High contrast']])),
      row('Cursor colour', sel('cursorColor', [['blue', 'Blue'], ['orange', 'Orange (colour-blind safe)'], ['green', 'Green'], ['magenta', 'Magenta'], ['yellow', 'Yellow']])),
      row('Interface text size', h('input', { type: 'range', min: 80, max: 200, step: 10, value: set.fontScale, onchange: (e) => { JT.settings.set('fontScale', +e.target.value); JT.applyTheme(); } })),
      row('Default tab zoom %', h('input', { class: 'num', type: 'number', min: 50, max: 250, step: 10, value: set.zoom, onchange: (e) => JT.settings.set('zoom', +e.target.value) })),
      row('Stage-mode text size %', h('input', { class: 'num', type: 'number', min: 80, max: 300, step: 10, value: set.stageFont, onchange: (e) => JT.settings.set('stageFont', +e.target.value) })),
      row('Left-handed chord diagrams', h('input', { type: 'checkbox', checked: set.leftHanded, onchange: (e) => JT.settings.set('leftHanded', e.target.checked) })),
      row('Show standard notation by default', h('input', { type: 'checkbox', checked: set.showStandard, onchange: (e) => JT.settings.set('showStandard', e.target.checked) })),
      h('h3', {}, 'Playback'),
      row('Speed button step %', h('input', { class: 'num', type: 'number', min: 1, max: 25, value: set.speedStep, onchange: (e) => JT.settings.set('speedStep', +e.target.value) })),
      h('h3', {}, 'Controls'),
      h('p', { class: 'hint' }, 'Bluetooth page-turner/foot pedals that send keys work as: Right/PageDown = next bar, Left/PageUp = previous bar, Space/Play = play-pause, Up/Down = speed, L = loop, Home = to start, Next/Previous track = next/previous song in a setlist.'),
      h('h3', {}, 'Library backup'),
      h('div', { class: 'row wrap' },
        h('button', { onclick: async () => { JT.saveFile(`jamtab-backup-${new Date().toISOString().slice(0, 10)}.zip`, await JT.lib.exportAll()); } }, 'Export full library (zip)'),
        h('button', { onclick: async () => { JT.saveFile('jamtab-text-data.zip', await JT.lib.exportTextOnly()); } }, 'Export text data only (for git)'),
        h('button', { onclick: () => { const i = h('input', { type: 'file', accept: '.zip', onchange: async () => { try { const n = await JT.lib.importBackup(await i.files[0].arrayBuffer()); JT.toast(`Restored ${n} songs`); settingsView(); } catch (e) { JT.toast('Restore failed: ' + e.message, 4000); } } }); i.click(); } }, 'Restore from zip')),
      h('p', { class: 'hint' }, 'Do not put licensed Guitar Pro files or audio in a hosted git repo; the text-only export contains only metadata, setlists, alphaTex and ChordPro sources.'),
      h('h3', {}, 'Home server (optional)'),
      serverSettings(),
      h('h3', {}, 'About'),
      h('p', {}, `Jam Tab ${JT.VERSION} · alphaTab ${alphaTab.VersionInfo ? alphaTab.VersionInfo.version : ''} · ${navigator.onLine ? 'online' : 'offline'} · works fully offline except YouTube and the server.`),
      h('div', { class: 'row' }, h('button', { onclick: async () => { if (await JT.confirm('Delete ALL songs and data on this device?')) { for (const s of ['songs', 'blobs', 'setlists', 'log', 'routines', 'takes']) await JT.db.clear(s); JT.toast('Cleared'); } } }, 'Erase everything on this device')));
    v.append(page);
  }
  const row = (label, el) => h('div', { class: 'row spread' }, h('span', {}, label), el);
  function serverSettings() {
    const box = h('div', {});
    const cfg = JT.server.cfg();
    const pinHash = JT.LS.get('jt.adminpin', null);
    const draw = () => {
      box.innerHTML = '';
      if (JT.server.me) box.append(h('p', {}, `Connected as ${JT.server.me.user}.`), h('button', { onclick: () => { location.hash = '#/server'; } }, 'Open server tools'));
      else box.append(h('p', { class: 'hint' }, JT.server.enabled() ? 'Server is configured but not reachable right now. Server features are greyed out; everything else works.' : 'Not configured. All core features work without it.'));
      box.append(h('button', { onclick: async () => {
        const stored = JT.LS.get('jt.adminpin', null);
        const pin = await JT.prompt(stored ? 'Admin PIN' : 'Set an admin PIN to protect server settings');
        if (!pin) return;
        const hsh = await sha(pin);
        if (!stored) JT.LS.set('jt.adminpin', hsh); else if (stored !== hsh) return JT.toast('Wrong PIN');
        unlocked();
      } }, 'Admin: server settings'));
    };
    const unlocked = () => {
      box.innerHTML = '';
      const url = h('input', { type: 'url', class: 'grow', placeholder: 'https://chimera.lan:8443', value: cfg.server || '' });
      const tok = h('input', { type: 'password', class: 'grow', placeholder: 'Device token', value: cfg.token || '' });
      box.append(h('div', { class: 'col' }, url, tok), h('div', { class: 'row' },
        h('button', { class: 'primary', onclick: async () => { JT.server.setCfg({ server: url.value.trim(), token: tok.value.trim() }); await JT.server.probe(); JT.toast(JT.server.me ? 'Connected as ' + JT.server.me.user : 'Could not connect'); draw(); } }, 'Save & test'),
        h('button', { onclick: () => { JT.server.setCfg({}); JT.server.me = null; document.documentElement.dataset.server = 'off'; draw(); } }, 'Remove'),
        h('button', { onclick: draw }, 'Lock')),
        h('p', { class: 'hint' }, 'The app only ever stores a per-device API token for this one service.'));
    };
    draw(); return box;
  }
  async function sha(s) { const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)); return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join(''); }

  // ---------------------------------------------------------------- server tools
  async function serverView() {
    const v = view(); v.innerHTML = '';
    await JT.server.probe();
    const page = h('div', { class: 'page' }, h('h2', {}, 'Home server'));
    if (!JT.server.me) { page.append(h('div', { class: 'empty' }, 'Server unavailable. Core features are unaffected.')); v.append(page); return; }
    const me = JT.server.me;
    page.append(h('p', {}, `Signed in as ${me.user} (${me.role}). Engines: ${Object.entries(me.features || {}).map(([k, on]) => k + (on ? ' ✓' : ' ✗')).join(', ')}`));
    page.append(h('h3', {}, 'Backup'),
      h('div', { class: 'row wrap' },
        h('button', { class: 'primary', onclick: async () => { try { const blob = await JT.lib.exportAll(); const r = await JT.server.fetch('/v1/backup', { method: 'PUT', body: blob, headers: { 'Content-Type': 'application/zip' }, timeout: 120000 }); JT.toast(r.ok ? 'Backed up' : 'Backup failed (' + r.status + ')'); serverView(); } catch (e) { JT.toast('Backup failed: ' + e.message); } } }, 'Back up now')));
    const bl = h('div', {}); page.append(bl);
    try {
      const list = await (await JT.server.fetch('/v1/backup')).json();
      list.forEach((b) => bl.append(h('div', { class: 'row' }, h('span', {}, `${new Date(b.ts * 1000).toLocaleString()} · ${(b.size / 1048576).toFixed(1)} MB`),
        h('button', { onclick: async () => { if (!(await JT.confirm('Restore this backup into the app? Existing songs with the same id are overwritten.'))) return; const r = await JT.server.fetch('/v1/backup/' + encodeURIComponent(b.name), { timeout: 120000 }); const n = await JT.lib.importBackup(await r.arrayBuffer()); JT.toast(`Restored ${n} songs`); } }, 'Restore'))));
      if (!list.length) bl.append(h('p', { class: 'hint' }, 'No backups yet.'));
    } catch { /* ignore */ }
    page.append(h('h3', {}, 'Jobs'),
      h('div', { class: 'row wrap' },
        h('button', { disabled: !me.features.transcribe, onclick: () => uploadAudio('transcribe') }, 'Transcribe audio → tab'),
        h('button', { disabled: !me.features.stems, onclick: () => uploadAudio('stems') }, 'Separate stems (own audio)')),
      h('p', { class: 'hint' }, 'Only upload audio you own. YouTube audio is never sent anywhere.'));
    const jl = h('div', {}); page.append(jl); v.append(page);
    const loadJobs = async () => {
      try {
        const jobs = await (await JT.server.fetch('/v1/jobs')).json(); jl.innerHTML = '';
        jobs.forEach((j) => jl.append(h('div', { class: 'row' }, h('span', {}, `${j.kind} · ${j.filename} · ${j.status}${j.error ? ' – ' + j.error : ''}`),
          j.status === 'done' ? h('button', { onclick: () => fetchResult(j) }, 'Import result') : null)));
        if (!jobs.length) jl.append(h('p', { class: 'hint' }, 'No jobs.'));
        if (jobs.some((j) => j.status === 'queued' || j.status === 'running') && location.hash === '#/server') setTimeout(loadJobs, 3000);
      } catch { /* ignore */ }
    };
    loadJobs();
  }
  function uploadAudio(kind) {
    const inp = h('input', { type: 'file', accept: 'audio/*,.wav,.mp3,.flac,.m4a,.ogg', onchange: async () => {
      const f = inp.files[0]; if (!f) return;
      const r = await JT.server.fetch('/v1/jobs?kind=' + kind, { method: 'POST', body: f, headers: { 'X-Filename': encodeURIComponent(f.name), 'Content-Type': 'application/octet-stream' }, timeout: 300000 });
      JT.toast(r.ok ? 'Queued' : 'Rejected (' + r.status + ')'); serverView();
    } }); inp.click();
  }
  async function fetchResult(j) {
    const r = await JT.server.fetch(`/v1/jobs/${j.id}/result`, { timeout: 120000 }); if (!r.ok) return JT.toast('No result');
    const name = decodeURIComponent((r.headers.get('X-Filename') || 'result.gp'));
    if (/\.(gp\w*|tex|xml|musicxml)$/i.test(name)) { const s = await JT.lib.importFile(name, await r.arrayBuffer()); JT.toast('Imported'); location.hash = '#/song/' + s.id; }
    else JT.saveFile(name, await r.blob());
  }
  async function serverSongAction(s) {
    if (s.kind === 'chordpro') {
      const r = await JT.server.fetch('/v1/jobs?kind=text2tex', { method: 'POST', body: await JT.lib.bytes(s.id), headers: { 'X-Filename': encodeURIComponent(s.title + '.txt'), 'Content-Type': 'application/octet-stream' } });
      JT.toast(r.ok ? 'Queued on server: see Server tools' : 'Rejected (' + r.status + ')'); return;
    }
    JT.toast('Open Server tools to upload audio for this song'); location.hash = '#/server';
  }

  // ---------------------------------------------------------------- boot
  async function boot() {
    JT.applyTheme();
    JT.$$('.nav a').forEach((a) => a.addEventListener('click', () => { if (a.getAttribute('href') === location.hash) route(); }));
    JT.server.probe();
    window.addEventListener('online', () => JT.server.probe());
    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
    await route();
  }
  JT.boot = boot;
})();
