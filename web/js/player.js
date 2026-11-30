/* Jam Tab player screen: alphaTab rendering/playback, mixer, practice tools, video play-along, sync editor. */
(function () {
  'use strict';
  const JT = window.JT;
  const { h, $, esc } = JT;
  const P = (JT.player = {});
  const SF_URL = 'vendor/soundfont/sonivox.sf2';
  const THEMES = {
    dark: { mainGlyphColor: '#eceff4', secondaryGlyphColor: 'rgba(236,239,244,0.55)', staffLineColor: '#8a93a3', barSeparatorColor: '#c3c9d4', barNumberColor: '#f2b04a', scoreInfoColor: '#ffffff' },
    light: { mainGlyphColor: '#111111', secondaryGlyphColor: 'rgba(0,0,0,0.5)', staffLineColor: '#777777', barSeparatorColor: '#222222', barNumberColor: '#b35c00', scoreInfoColor: '#000000' },
    contrast: { mainGlyphColor: '#ffffff', secondaryGlyphColor: '#ffffff', staffLineColor: '#ffffff', barSeparatorColor: '#ffffff', barNumberColor: '#ffff00', scoreInfoColor: '#ffff00' },
  };
  let S = null; // current session

  P.close = async function () {
    if (!S) return;
    flushPractice();
    stopWake();
    JT.rec && JT.rec.stopAll();
    try { S.api.destroy(); } catch { /* ignore */ }
    if (S.vid) S.vid.destroy();
    clearInterval(S.poll);
    document.removeEventListener('keydown', S.onKey);
    S = null;
    document.body.classList.remove('stage', 'tv');
  };
  P.current = () => S;
  P.cmd = {
    loop: (a, b) => S && S.bars.length && setLoopBars(a, b), seek: (i) => S && seekBar(i), speed: (x) => S && setSpeed(x),
    clearLoop: () => S && clearLoop(), play: () => S && S.api.play(), pause: () => S && S.api.pause(),
  };
  P.rebuildPanel = () => renderPanel();

  // ---------------------------------------------------------------- open
  P.open = async function (songId, ctx = {}) {
    await P.close();
    const view = $('#view');
    const song = await JT.lib.song(songId);
    if (!song) { JT.toast('Song not found'); location.hash = '#/library'; return; }
    if (song.kind === 'chordpro') { location.hash = '#/chords/' + songId; return; }
    const set = JT.settings.all();
    S = {
      song, ctx, view, speed: 1, loop: null, loopOn: false, pitch: 0, bars: [], tick: 0, bar: 0,
      mix: {}, display: null, layout: set.layout, zoom: set.zoom, mode: 'synth', videoId: null,
      playSecs: 0, playStart: 0, loopWrap: 0, lastTick: 0, trainer: { on: false, loops: 0 }, routine: null, syncEdit: false, panelTab: 'tracks',
      ready: false, learnedSet: new Set(song.learned || []),
    };
    const d = song.defaults || {};
    if (ctx.item) { if (ctx.item.speed) S.speed = ctx.item.speed / 100; if (ctx.item.pitch) S.pitch = ctx.item.pitch; }
    else { if (d.speed) S.speed = d.speed; if (d.pitch) S.pitch = d.pitch; }
    S.mix = JSON.parse(JSON.stringify(d.mix || {}));
    if (ctx.item && ctx.item.tracks) S.mix = ctx.item.tracks;
    S.display = (ctx.item && ctx.item.display) || d.display || null;
    S.videoId = (song.videos[0] || {}).id || null;

    view.innerHTML = '';
    view.append(layoutDom());
    bindStatic();
    S.onKey = onKey; document.addEventListener('keydown', S.onKey);
    await build();
    JT.lib.touch(song.id);
    if (set.stageOnOpen || ctx.stage) toggleStage(true);
  };

  function layoutDom() {
    const s = S.song, c = S.ctx;
    return h('div', { class: 'player', id: 'player' },
      h('div', { class: 'ptop' },
        h('button', { class: 'ib', id: 'p-back', title: 'Back', 'aria-label': 'Back' }, '‹'),
        h('div', { class: 'ptitle' }, h('b', {}, s.title || 'Untitled'), h('span', {}, [s.artist, c.setlist ? `Set: ${c.setlist.name} (${c.index + 1}/${c.setlist.items.length})` : ''].filter(Boolean).join(' · '))),
        c.setlist ? h('button', { class: 'ib', id: 'p-prev', title: 'Previous song' }, '⏮') : null,
        c.setlist ? h('button', { class: 'ib', id: 'p-next', title: 'Next song' }, '⏭') : null,
        h('button', { class: 'ib', id: 'p-fav', title: 'Favourite' }, s.fav ? '★' : '☆'),
        h('button', { class: 'ib', id: 'p-stage', title: 'Stage mode' }, 'Stage'),
        h('button', { class: 'ib', id: 'p-tv', title: 'TV layout' }, 'TV'),
        h('button', { class: 'ib', id: 'p-panel', title: 'Panels' }, '☰')),
      h('div', { class: 'banner hidden', id: 'p-banner' }),
      h('div', { class: 'stage-notes hidden', id: 'p-notes' }),
      h('div', { class: 'pmain' },
        h('div', { class: 'pvideo hidden', id: 'pvideo' }, h('div', { id: 'pvideo-el' }), h('div', { class: 'vmsg', id: 'pvideo-msg' })),
        h('div', { class: 'pscore', id: 'pscroll' }, h('div', { id: 'at' })),
        h('aside', { class: 'panel hidden', id: 'ppanel' })),
      h('div', { class: 'loading', id: 'p-loading' }, 'Loading…'),
      transportDom());
  }

  function transportDom() {
    return h('div', { class: 'transport' },
      h('button', { class: 'tb', id: 't-stop', title: 'Stop (to start)' }, '■'),
      h('button', { class: 'tb big', id: 't-play', title: 'Play/Pause (Space)' }, '▶'),
      h('div', { class: 'tinfo' }, h('span', { id: 't-bar' }, 'Bar 1'), h('span', { id: 't-time', class: 'dim' }, '0:00 / 0:00')),
      h('div', { class: 'tgroup' },
        h('button', { class: 'tb sm', id: 't-slower', title: 'Slower' }, '−'),
        h('label', { class: 'spd' }, h('input', { type: 'range', id: 't-speed', min: 25, max: 200, step: 1 }), h('span', { id: 't-speedv' }, '100%')),
        h('button', { class: 'tb sm', id: 't-faster', title: 'Faster' }, '+')),
      h('button', { class: 'tb tog', id: 't-loop', title: 'Loop (L)' }, 'Loop'),
      h('button', { class: 'tb tog', id: 't-count', title: 'Count-in' }, 'Count'),
      h('button', { class: 'tb tog', id: 't-metro', title: 'Metronome' }, 'Click'),
      h('div', { class: 'tgroup' },
        h('button', { class: 'tb sm', id: 't-pm' }, '♭'),
        h('span', { id: 't-pitch', class: 'pitchv', title: 'Pitch shift in semitones' }, '0'),
        h('button', { class: 'tb sm', id: 't-pp' }, '♯')));
  }

  // ---------------------------------------------------------------- alphaTab setup
  function apiSettings() {
    const set = JT.settings.all();
    const theme = THEMES[set.theme] || THEMES.light;
    const profileMap = { both: 'scoretab', tab: 'tab', score: 'score' };
    const stave = (S.display && S.display.stave) || (set.showStandard ? 'both' : 'tab');
    return {
      core: { fontDirectory: 'vendor/font/', useWorkers: true },
      display: { layoutMode: S.layout === 'horizontal' ? 'horizontal' : 'page', scale: S.zoom / 100, staveProfile: profileMap[stave] || 'scoretab', resources: theme },
      notation: { rhythmMode: 'showwithbars' },
      player: {
        enablePlayer: true, enableCursor: true, enableUserInteraction: true, enableElementHighlighting: true,
        soundFont: SF_URL, scrollElement: $('#pscroll'), scrollMode: set.autoScroll ? 'continuous' : 'off', scrollOffsetY: -30,
        playerMode: S.mode === 'video' ? 'enabledexternalmedia' : 'enabledsynthesizer',
      },
    };
  }

  async function build() {
    const el = $('#at');
    S.ready = false; $('#p-loading').classList.remove('hidden');
    const api = (S.api = new alphaTab.AlphaTabApi(el, apiSettings()));
    api.error.on((e) => { console.error('alphaTab', e); JT.toast('Render error: ' + (e.message || e)); $('#p-loading').classList.add('hidden'); });
    api.scoreLoaded.on(onScore);
    api.renderFinished.on(() => { $('#p-loading').classList.add('hidden'); });
    api.playerReady.on(onPlayerReady);
    api.playerStateChanged.on(onState);
    api.playerPositionChanged.on(onPos);
    api.playerFinished.on(() => { S.loopWrap = 0; });
    api.playbackRangeChanged.on((e) => {
      const r = e.playbackRange;
      if (r) { S.loop = { start: r.startTick, end: r.endTick }; api.isLooping = true; S.loopOn = true; } else { S.loop = null; }
      syncToggles(); renderLoopInfo();
    });
    el.addEventListener('click', (e) => {
      if (!S || !S.pick || !S.api.renderer.boundsLookup) return;
      const r = el.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
      let i = -1;
      for (const sys of S.api.renderer.boundsLookup.staffSystems) {
        const sb = sys.realBounds; if (y < sb.y || y > sb.y + sb.h) continue;
        for (const b of sys.bars) { const bb = b.realBounds; if (x >= bb.x && x <= bb.x + bb.w) { i = b.index; break; } }
        if (i >= 0) break;
      }
      if (i < 0) return;
      if (S.pick.first == null) { S.pick.first = i; JT.toast(`Start bar ${i + 1}. Now tap the last bar of the loop`); return; }
      const a = S.pick.first; S.pick = null; setLoopBars(Math.min(a, i), Math.max(a, i)); $('#t-pickloop') && ($('#t-pickloop').textContent = 'Pick bars on tab');
    });
    api.soundFontLoad.on((e) => { $('#p-loading').textContent = `Loading sound… ${Math.round((e.loaded / e.total) * 100)}%`; });
    const buf = await JT.lib.bytes(S.song.id);
    if (S.song.kind === 'tex') api.tex(new TextDecoder().decode(buf), S.initialTracks);
    else api.load(new Uint8Array(buf), S.initialTracks);
    const sfPromise = JT.settings.get('soundfont') === 'custom' ? loadCustomSf() : null;
    if (sfPromise) sfPromise.catch(() => {});
  }

  async function loadCustomSf() {
    const b = await JT.db.get('blobs', 'sf:custom');
    if (b && S && S.api) S.api.loadSoundFont(new Uint8Array(b.data), false);
  }

  function onScore(score) {
    S.score = score;
    S.bars = score.masterBars.map((mb) => ({ start: mb.start, dur: mb.calculateDuration(), section: mb.section ? mb.section.text : '' }));
    S.endTick = S.bars.length ? S.bars[S.bars.length - 1].start + S.bars[S.bars.length - 1].dur : 0;
    if (!S.display || !S.display.tracks) {
      let first = score.tracks.findIndex((t) => JT.lib.classify(t) !== 'drums');
      S.display = Object.assign({}, S.display, { tracks: [first < 0 ? 0 : first] });
    }
    // render chosen tracks (api.load shows track 0 by default)
    const want = S.display.tracks.filter((i) => score.tracks[i]);
    if (want.length !== 1 || want[0] !== 0) setTimeout(() => S && S.api.renderTracks(want.map((i) => score.tracks[i])), 0);
    renderPanel();
    renderLoopInfo();
    $('#t-bar').textContent = 'Bar 1 / ' + S.bars.length;
  }

  function onPlayerReady() {
    const api = S.api, set = JT.settings.all();
    S.ready = true;
    api.playbackSpeed = S.speed;
    api.masterVolume = set.masterVol;
    api.metronomeVolume = set.metronome ? set.metroVol : 0;
    api.countInVolume = set.countIn ? 1 : 0;
    api.isLooping = S.loopOn;
    S.score.tracks.forEach((t, i) => {
      const m = S.mix[i]; if (!m) return;
      if (m.vol != null) api.changeTrackVolume([t], m.vol);
      if (m.mute) api.changeTrackMute([t], true);
      if (m.solo) api.changeTrackSolo([t], true);
    });
    applyPitch();
    if (S.loop) api.playbackRange = { startTick: S.loop.start, endTick: S.loop.end };
    if (S.mode === 'video') attachVideoHandler();
    syncToggles(); updateSpeedUi();
    if (S.pendingPlay) { S.pendingPlay = false; api.play(); }
  }

  function applyPitch() {
    if (!S.score || !S.api) return;
    S.score.tracks.forEach((t) => { if (!(t.staves[0] && t.staves[0].isPercussion)) S.api.changeTrackTranspositionPitch([t], S.pitch); });
    $('#t-pitch').textContent = (S.pitch > 0 ? '+' : '') + S.pitch;
  }

  // ---------------------------------------------------------------- position & state
  function barAtTick(t) {
    let lo = 0, hi = S.bars.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (S.bars[m].start <= t) lo = m; else hi = m - 1; }
    return lo;
  }
  function onPos(e) {
    S.tick = e.currentTick; S.time = e.currentTime; S.endTime = e.endTime;
    const b = barAtTick(e.currentTick);
    if (b !== S.bar || !S.barShown) { S.bar = b; S.barShown = true; $('#t-bar').textContent = `Bar ${b + 1} / ${S.bars.length}`; }
    $('#t-time').textContent = `${JT.fmtTime(e.currentTime)} / ${JT.fmtTime(e.endTime)}`;
    // loop wrap detection (for speed trainer & routines)
    if (S.loopOn && S.loop && e.currentTick < S.lastTick - 200 && S.lastTick > S.loop.start + 100) onLoopWrap();
    S.lastTick = e.currentTick;
    if (S.panelTab === 'video' && S.vid) updateDiag();
  }
  function onState(e) {
    const playing = e.state === 1;
    $('#t-play').textContent = playing ? '❚❚' : '▶';
    if (playing) { S.playStart = performance.now(); startWake(); } else { accumulate(); stopWake(); }
    if (e.stopped) { S.lastTick = 0; }
  }
  function accumulate() { if (S.playStart) { S.playSecs += (performance.now() - S.playStart) / 1000; S.playStart = 0; } }
  function flushPractice() {
    if (!S) return; accumulate();
    const bars = S.loop ? [barAtTickSafe(S.loop.start), barAtTickSafe(S.loop.end - 1)] : null;
    if (S.playSecs >= 5) JT.lib.logPractice(S.song.id, S.playSecs, { speed: Math.round(S.speed * 100), bars });
    S.playSecs = 0;
  }
  const barAtTickSafe = (t) => (S.bars.length ? barAtTick(t) : 0);

  function onLoopWrap() {
    const set = JT.settings.all();
    S.loopWrap++;
    if (S.routine) return routineAdvance();
    if (S.trainer.on) {
      S.trainer.loops++;
      if (S.trainer.loops >= set.trainerLoops) {
        S.trainer.loops = 0;
        const next = Math.min(set.trainerMax / 100, Math.round((S.speed * 100 + set.trainerStep)) / 100);
        if (next > S.speed) { setSpeed(next); JT.toast(`Speed trainer: ${Math.round(next * 100)}%`); }
        else { JT.toast('Speed trainer reached target'); S.trainer.on = false; renderPanel(); }
      }
    }
  }

  // ---------------------------------------------------------------- controls
  function setSpeed(x) {
    S.speed = Math.max(0.25, Math.min(2, Math.round(x * 100) / 100));
    if (S.api) S.api.playbackSpeed = S.speed;
    updateSpeedUi(); saveDefaultsSoon();
  }
  function updateSpeedUi() {
    $('#t-speed').value = Math.round(S.speed * 100); $('#t-speedv').textContent = Math.round(S.speed * 100) + '%';
    if (S.vid && S.mode === 'video') { const r = S.vid.setRate(S.speed); if (Math.abs(r - S.speed) > 0.01) $('#t-speedv').textContent = `${Math.round(S.speed * 100)}% (video ${Math.round(r * 100)}%)`; }
  }
  const saveDefaultsSoon = JT.debounce(async () => {
    if (!S) return; const s = await JT.lib.song(S.song.id);
    s.defaults = Object.assign({}, s.defaults, { speed: S.speed, pitch: S.pitch, mix: S.mix, display: S.display });
    await JT.lib.save(s); S.song = Object.assign(S.song, { defaults: s.defaults });
  }, 600);

  function syncToggles() {
    const set = JT.settings.all();
    $('#t-loop').classList.toggle('on', !!S.loopOn);
    $('#t-count').classList.toggle('on', set.countIn);
    $('#t-metro').classList.toggle('on', set.metronome);
  }
  function togglePlay() { if (!S.ready) { S.pendingPlay = true; return; } S.api.playPause(); }
  function seekBar(i) {
    i = Math.max(0, Math.min(S.bars.length - 1, i));
    S.api.tickPosition = S.bars[i].start; S.bar = i;
  }
  function setLoopBars(a, b) {
    a = Math.max(0, Math.min(a, b)); b = Math.min(S.bars.length - 1, Math.max(a, b));
    S.loop = { start: S.bars[a].start, end: S.bars[b].start + S.bars[b].dur - 1 };
    S.api.playbackRange = { startTick: S.loop.start, endTick: S.loop.end }; S.api.isLooping = true; S.loopOn = true; S.lastTick = 0; S.trainer.loops = 0;
    syncToggles(); renderLoopInfo();
  }
  function clearLoop() {
    S.loop = null; S.loopOn = false; S.api.playbackRange = null; S.api.isLooping = false; syncToggles(); renderLoopInfo();
  }
  function loopBars() { return S.loop ? [barAtTick(S.loop.start), barAtTick(S.loop.end)] : null; }
  function renderLoopInfo() {
    const el = $('#loop-info'); if (!el || !S.bars.length) return;
    const lb = loopBars();
    el.textContent = lb ? `Looping bars ${lb[0] + 1}–${lb[1] + 1}` : 'No loop range (select bars on the tab, or use the fields)';
    const a = $('#loop-a'), b = $('#loop-b'); if (a && lb) { a.value = lb[0] + 1; b.value = lb[1] + 1; }
  }

  function bindStatic() {
    $('#p-back').onclick = () => history.back();
    $('#t-play').onclick = togglePlay;
    $('#t-stop').onclick = () => { S.api.stop(); };
    $('#t-speed').oninput = (e) => setSpeed(e.target.value / 100);
    $('#t-slower').onclick = () => setSpeed(S.speed - JT.settings.get('speedStep') / 100);
    $('#t-faster').onclick = () => setSpeed(S.speed + JT.settings.get('speedStep') / 100);
    $('#t-loop').onclick = () => {
      if (S.loopOn) { S.loopOn = false; S.api.isLooping = false; S.api.playbackRange = null; S.loop = null; syncToggles(); renderLoopInfo(); }
      else if (S.loop) { S.loopOn = true; S.api.isLooping = true; syncToggles(); }
      else setLoopBars(0, S.bars.length - 1);
    };
    $('#t-count').onclick = () => { const v = !JT.settings.get('countIn'); JT.settings.set('countIn', v); S.api.countInVolume = v ? 1 : 0; syncToggles(); };
    $('#t-metro').onclick = () => { const v = !JT.settings.get('metronome'); JT.settings.set('metronome', v); S.api.metronomeVolume = v ? JT.settings.get('metroVol') : 0; syncToggles(); };
    $('#t-pm').onclick = () => { S.pitch = Math.max(-12, S.pitch - 1); applyPitch(); saveDefaultsSoon(); };
    $('#t-pp').onclick = () => { S.pitch = Math.min(12, S.pitch + 1); applyPitch(); saveDefaultsSoon(); };
    $('#p-panel').onclick = () => $('#ppanel').classList.toggle('hidden');
    $('#p-tv').onclick = () => toggleTv();
    $('#p-stage').onclick = () => toggleStage();
    $('#p-fav').onclick = async () => { const s = await JT.lib.song(S.song.id); s.fav = !s.fav; await JT.lib.save(s); S.song.fav = s.fav; $('#p-fav').textContent = s.fav ? '★' : '☆'; };
    if ($('#p-next')) {
      $('#p-next').onclick = () => gotoSetlist(1); $('#p-prev').onclick = () => gotoSetlist(-1);
    }
  }
  async function gotoSetlist(d) {
    const c = S.ctx, i = c.index + d; if (i < 0 || i >= c.setlist.items.length) return JT.toast('End of setlist');
    location.hash = `#/setlist/${c.setlist.id}/play/${i}`;
  }

  function onKey(e) {
    if (/input|textarea|select/i.test(e.target.tagName)) return;
    const k = e.key; let used = true;
    if (k === ' ' || k === 'MediaPlayPause') togglePlay();
    else if (k === 'ArrowRight' || k === 'PageDown') seekBar(S.bar + 1);
    else if (k === 'ArrowLeft' || k === 'PageUp') seekBar(S.bar - 1);
    else if (k === 'ArrowUp') setSpeed(S.speed + 0.05);
    else if (k === 'ArrowDown') setSpeed(S.speed - 0.05);
    else if (k === 'l' || k === 'L') $('#t-loop').click();
    else if (k === 'Home') S.api.stop();
    else if ((k === 't' || k === 'T') && S.syncEdit) syncTap();
    else if (k === 'MediaTrackNext') gotoSetlist(1);
    else if (k === 'MediaTrackPrevious') gotoSetlist(-1);
    else used = false;
    if (used) e.preventDefault();
  }

  // ---------------------------------------------------------------- stage / tv / wake lock
  let wake = null;
  async function startWake() { try { if (navigator.wakeLock && !wake && (S.stage || JT.settings.get('keepAwake') !== false)) { wake = await navigator.wakeLock.request('screen'); wake.addEventListener('release', () => { wake = null; }); } } catch { /* unsupported */ } if (window.AndroidBridge && AndroidBridge.keepScreenOn) AndroidBridge.keepScreenOn(true); }
  function stopWake() { try { if (wake) wake.release(); } catch { /* ignore */ } wake = null; if (window.AndroidBridge && AndroidBridge.keepScreenOn) AndroidBridge.keepScreenOn(false); }

  function toggleStage(force) {
    S.stage = force != null ? force : !S.stage;
    document.body.classList.toggle('stage', S.stage);
    const notes = $('#p-notes');
    const text = (S.ctx.item && S.ctx.item.notes) || S.song.notes;
    notes.textContent = text || ''; notes.classList.toggle('hidden', !(S.stage && text));
    notes.style.fontSize = JT.settings.get('stageFont') / 100 + 'em';
    S.zoom = S.stage ? Math.max(S.zoom, 130) : JT.settings.get('zoom');
    S.api.settings.display.scale = S.zoom / 100; S.api.updateSettings(); S.api.render();
    if (S.stage) startWake();
  }
  function toggleTv() {
    S.tv = !S.tv; document.body.classList.toggle('tv', S.tv);
    if (S.tv) { S.zoom = Math.max(S.zoom, 140); if (S.videoId) ensureVideo(); }
    S.api.settings.display.scale = S.zoom / 100; S.api.updateSettings(); S.api.render();
    JT.toast(S.tv ? 'TV layout: cast this screen from your system cast menu' : 'TV layout off');
  }

  // ---------------------------------------------------------------- panels
  const TABS = [['tracks', 'Tracks'], ['practice', 'Practice'], ['video', 'Video'], ['view', 'View'], ['tools', 'Tools']];
  function renderPanel() {
    const p = $('#ppanel'); if (!p || !S.score) return;
    const keepScroll = p.querySelector('.pbody') ? p.querySelector('.pbody').scrollTop : 0;
    p.innerHTML = '';
    p.append(h('div', { class: 'ptabs' }, TABS.map(([k, t]) => h('button', { class: S.panelTab === k ? 'on' : '', onclick: () => { S.panelTab = k; renderPanel(); } }, t))));
    const body = h('div', { class: 'pbody' });
    ({ tracks: panelTracks, practice: panelPractice, video: panelVideo, view: panelView, tools: panelTools })[S.panelTab](body);
    p.append(body); body.scrollTop = keepScroll; renderLoopInfo();
  }

  function panelTracks(b) {
    const tracks = S.score.tracks;
    b.append(h('p', { class: 'hint' }, 'Show = displayed on the tab. M = mute, S = solo (solo a track to hear only it; mute your own instrument to play along).'));
    tracks.forEach((t, i) => {
      const m = (S.mix[i] = S.mix[i] || {});
      const shown = S.display.tracks.includes(i);
      b.append(h('div', { class: 'trow' },
        h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: shown, onchange: (e) => {
          const set = new Set(S.display.tracks); e.target.checked ? set.add(i) : set.delete(i);
          if (!set.size) { e.target.checked = true; return; }
          S.display.tracks = [...set].sort((x, y) => x - y); S.api.renderTracks(S.display.tracks.map((k) => tracks[k])); saveDefaultsSoon();
        } }), h('span', {}, t.name || 'Track ' + (i + 1))),
        h('span', { class: 'ins' }, JT.lib.classify(t)),
        h('button', { class: 'ms' + (m.mute ? ' on' : ''), onclick: (e) => { m.mute = !m.mute; S.api.changeTrackMute([t], !!m.mute); e.target.classList.toggle('on', m.mute); saveDefaultsSoon(); } }, 'M'),
        h('button', { class: 'ms' + (m.solo ? ' on' : ''), onclick: (e) => { m.solo = !m.solo; S.api.changeTrackSolo([t], !!m.solo); e.target.classList.toggle('on', m.solo); saveDefaultsSoon(); } }, 'S'),
        h('input', { type: 'range', min: 0, max: 16, step: 1, value: m.vol == null ? 8 : m.vol * 8, title: 'Volume', oninput: (e) => { m.vol = +e.target.value / 8; S.api.changeTrackVolume([t], m.vol); saveDefaultsSoon(); } })));
    });
    b.append(h('div', { class: 'row' }, h('label', {}, 'Master volume ', h('input', { type: 'range', min: 0, max: 1.5, step: 0.05, value: JT.settings.get('masterVol'), oninput: (e) => { S.api.masterVolume = +e.target.value; JT.settings.set('masterVol', +e.target.value); } }))));
    b.append(h('div', { class: 'row' }, h('label', {}, 'Click volume ', h('input', { type: 'range', min: 0, max: 1.5, step: 0.05, value: JT.settings.get('metroVol'), oninput: (e) => { JT.settings.set('metroVol', +e.target.value); if (JT.settings.get('metronome')) S.api.metronomeVolume = +e.target.value; } }))));
    const sfRow = h('div', { class: 'row' }, h('span', {}, 'SoundFont: ' + (JT.settings.get('soundfont') === 'custom' ? 'custom .sf2' : 'built-in (Sonivox)') + ' '),
      h('button', { onclick: () => pickSoundFont() }, 'Load .sf2…'),
      JT.settings.get('soundfont') === 'custom' ? h('button', { onclick: async () => { JT.settings.set('soundfont', 'default'); JT.toast('Built-in sound restored'); await P.rebuild(); } }, 'Use built-in') : null);
    b.append(sfRow);
  }
  function pickSoundFont() {
    const inp = h('input', { type: 'file', accept: '.sf2', onchange: async () => {
      const f = inp.files[0]; if (!f) return;
      await JT.db.put('blobs', { id: 'sf:custom', data: await f.arrayBuffer() }); JT.settings.set('soundfont', 'custom');
      JT.toast('Loading SoundFont…'); await loadCustomSf(); renderPanel();
    } }); inp.click();
  }

  function panelPractice(b) {
    const set = JT.settings.all();
    b.append(h('h4', {}, 'Loop'));
    b.append(h('div', { class: 'row' }, 'Bars ', h('input', { id: 'loop-a', type: 'number', min: 1, max: S.bars.length, value: 1 }), ' to ', h('input', { id: 'loop-b', type: 'number', min: 1, max: S.bars.length, value: S.bars.length }),
      h('button', { onclick: () => setLoopBars(+$('#loop-a').value - 1, +$('#loop-b').value - 1) }, 'Loop'),
      h('button', { onclick: () => setLoopBars(S.bar, S.bar) }, 'This bar'),
      h('button', { id: 't-pickloop', onclick: (ev) => { if (S.pick) { S.pick = null; ev.target.textContent = 'Pick bars on tab'; return; } S.pick = { first: null }; ev.target.textContent = 'Cancel picking'; JT.toast('Tap the first bar of the loop on the tab'); } }, S.pick ? 'Cancel picking' : 'Pick bars on tab'),
      h('button', { onclick: clearLoop }, 'Clear')));
    b.append(h('div', { id: 'loop-info', class: 'hint' }));
    const secs = S.bars.map((x, i) => (x.section ? { name: x.section, bar: i } : null)).filter(Boolean);
    if (secs.length) {
      b.append(h('h4', {}, 'Sections'));
      b.append(h('div', { class: 'chips' }, secs.map((s, i) => h('button', { class: 'chip', onclick: () => setLoopBars(s.bar, (secs[i + 1] ? secs[i + 1].bar : S.bars.length) - 1) }, `${s.name} (${s.bar + 1})`))));
    }
    b.append(h('h4', {}, 'Speed trainer'));
    b.append(h('div', { class: 'row' }, h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: S.trainer.on, onchange: (e) => { S.trainer.on = e.target.checked; S.trainer.loops = 0; if (S.trainer.on && !S.loop) setLoopBars(Math.max(0, S.bar), Math.min(S.bars.length - 1, S.bar + 3)); } }), 'On'),
      ' +', numInput(set.trainerStep, 1, 25, (v) => JT.settings.set('trainerStep', v)), '% every ', numInput(set.trainerLoops, 1, 20, (v) => JT.settings.set('trainerLoops', v)), ' loops, up to ', numInput(set.trainerMax, 50, 200, (v) => JT.settings.set('trainerMax', v)), '%'));
    b.append(h('p', { class: 'hint' }, 'Counts completed loops. You decide when a run is clean by keeping the trainer on.'));

    b.append(h('h4', {}, 'Routines'));
    const rl = h('div', { id: 'routine-list' }); b.append(rl); loadRoutines(rl);

    b.append(h('h4', {}, 'Learned bars'));
    const total = S.bars.length, n = S.learnedSet.size;
    b.append(h('div', { class: 'row' }, h('div', { class: 'progress' }, h('i', { style: `width:${Math.round((n / Math.max(1, total)) * 100)}%` })), h('span', {}, `${n}/${total} (${Math.round((n / Math.max(1, total)) * 100)}%)`)));
    const grid = h('div', { class: 'barGrid' });
    S.bars.forEach((x, i) => grid.append(h('button', { class: 'bg' + (S.learnedSet.has(i) ? ' on' : '') + (i === S.bar ? ' cur' : ''), onclick: (e) => { toggleLearned(i); e.target.classList.toggle('on', S.learnedSet.has(i)); updateLearnedSummary(); } }, i + 1)));
    b.append(grid);
    b.append(h('div', { class: 'row' }, h('button', { onclick: () => { const lb = loopBars(); if (!lb) return JT.toast('Set a loop first'); for (let i = lb[0]; i <= lb[1]; i++) S.learnedSet.add(i); saveLearned(); renderPanel(); } }, 'Mark loop learned'),
      h('button', { onclick: () => { S.learnedSet.clear(); saveLearned(); renderPanel(); } }, 'Clear all')));
    renderLoopInfo();
  }
  const numInput = (v, min, max, on) => h('input', { type: 'number', class: 'num', min, max, value: v, onchange: (e) => on(+e.target.value) });
  function toggleLearned(i) { S.learnedSet.has(i) ? S.learnedSet.delete(i) : S.learnedSet.add(i); saveLearned(); }
  function updateLearnedSummary() { /* re-render lazily */ }
  async function saveLearned() { const s = await JT.lib.song(S.song.id); s.learned = [...S.learnedSet]; await JT.lib.save(s); }

  async function loadRoutines(el) {
    const rs = (await JT.lib.routines()).filter((r) => !r.songId || r.songId === S.song.id);
    el.innerHTML = '';
    if (S.routine) el.append(h('div', { class: 'hint' }, `Running “${S.routine.r.name}” – step ${S.routine.i + 1}/${S.routine.r.steps.length}: ${stepText(S.routine.r.steps[S.routine.i])}`), h('button', { onclick: () => { S.routine = null; renderPanel(); } }, 'Stop routine'));
    rs.forEach((r) => el.append(h('div', { class: 'row' }, h('b', {}, r.name), h('span', { class: 'dim' }, r.steps.map(stepText).join(' → ')), h('button', { onclick: () => routineStart(r) }, 'Start'),
      h('button', { onclick: async () => { await JT.db.del('routines', r.id); loadRoutines(el); } }, '✕'))));
    el.append(h('button', { onclick: async () => {
      const name = await JT.prompt('Routine name', 'Slow build');
      if (!name) return;
      const txt = await JT.prompt('Steps as speed% x loops, comma separated (applies to the current loop range, or whole song).\nExample: 70x3, 85x2, 100x1', '70x3, 85x2, 100x1');
      if (!txt) return;
      const steps = txt.split(',').map((s) => s.trim().match(/^(\d+)\s*[x×]\s*(\d+)$/)).filter(Boolean).map((m) => ({ speed: +m[1], loops: +m[2] }));
      if (!steps.length) return JT.toast('Could not read steps');
      const lb = loopBars(); const global = await JT.confirm('Make this routine available for all songs?\nOK = all songs, Cancel = this song only');
      await JT.db.put('routines', { id: JT.uid(), profile: JT.profiles.current().id, name, steps: steps.map((s) => Object.assign(s, lb ? { from: lb[0], to: lb[1] } : {})), songId: global ? null : S.song.id });
      loadRoutines(el);
    } }, '+ New routine'));
  }
  const stepText = (s) => `${s.speed}%×${s.loops}` + (s.from != null ? ` (bars ${s.from + 1}–${s.to + 1})` : '');
  function routineStart(r) {
    S.routine = { r, i: 0, count: 0 }; routineApply(); JT.toast('Routine started'); renderPanel(); S.api.play();
  }
  function routineApply() {
    const st = S.routine.r.steps[S.routine.i];
    setSpeed(st.speed / 100);
    const lb = loopBars();
    if (st.from != null) setLoopBars(st.from, st.to); else if (!lb) setLoopBars(0, S.bars.length - 1);
  }
  function routineAdvance() {
    S.routine.count++;
    const st = S.routine.r.steps[S.routine.i];
    if (S.routine.count < st.loops) return;
    S.routine.count = 0; S.routine.i++;
    if (S.routine.i >= S.routine.r.steps.length) { JT.toast('Routine complete 🎉'); S.routine = null; S.api.pause(); JT.lib.logPractice(S.song.id, 0.0001); }
    else { routineApply(); JT.toast('Next step: ' + stepText(S.routine.r.steps[S.routine.i])); }
    if (S.panelTab === 'practice') renderPanel();
  }

  function panelView(b) {
    const set = JT.settings.all();
    const sel = (opts, val, on) => h('select', { onchange: (e) => on(e.target.value) }, opts.map(([v, t]) => h('option', { value: v, selected: v === val }, t)));
    b.append(h('div', { class: 'row' }, 'Zoom ', h('input', { type: 'range', min: 50, max: 250, step: 5, value: S.zoom, onchange: (e) => { S.zoom = +e.target.value; S.api.settings.display.scale = S.zoom / 100; S.api.updateSettings(); S.api.render(); } })));
    b.append(h('div', { class: 'row' }, 'Layout ', sel([['page', 'Page (scroll down)'], ['horizontal', 'Horizontal (scroll sideways)']], S.layout, (v) => { S.layout = v; JT.settings.set('layout', v); S.api.settings.display.layoutMode = alphaTab.LayoutMode[v === 'horizontal' ? 'Horizontal' : 'Page']; S.api.updateSettings(); S.api.render(); })));
    b.append(h('div', { class: 'row' }, 'Notation ', sel([['both', 'Tab + standard'], ['tab', 'Tab only'], ['score', 'Standard only']], (S.display && S.display.stave) || (set.showStandard ? 'both' : 'tab'), async (v) => { S.display.stave = v; saveDefaultsSoon(); await P.rebuild(); })));
    b.append(h('div', { class: 'row' }, 'Theme ', sel([['dark', 'Dark'], ['light', 'Light'], ['contrast', 'High contrast']], set.theme, async (v) => { JT.settings.set('theme', v); JT.applyTheme(); await P.rebuild(); })));
    b.append(h('div', { class: 'row' }, 'Cursor colour ', sel([['blue', 'Blue'], ['orange', 'Orange'], ['green', 'Green'], ['magenta', 'Magenta'], ['yellow', 'Yellow']], set.cursorColor, (v) => { JT.settings.set('cursorColor', v); JT.applyTheme(); })));
    b.append(h('div', { class: 'row' }, h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: set.autoScroll, onchange: async (e) => { JT.settings.set('autoScroll', e.target.checked); await P.rebuild(); } }), 'Auto-scroll with the cursor')));
    b.append(h('div', { class: 'row' }, h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: !!S.chordDiagrams, onchange: (e) => { S.chordDiagrams = e.target.checked; const ne = S.api.settings.notation.elements; ne.set(alphaTab.NotationElement.ChordDiagrams, e.target.checked); S.api.updateSettings(); S.api.render(); } }), 'Chord diagrams (if the file has them)')));
    b.append(h('p', { class: 'hint' }, 'Lyrics and chord names are shown when the file contains them. Click bars on the tab to start there; drag to select a loop range.'));
  }

  function panelTools(b) {
    const s = S.song;
    b.append(h('h4', {}, 'Export & print'));
    b.append(h('div', { class: 'row wrap' },
      h('button', { onclick: () => S.api.print() }, 'Print…'),
      h('button', { onclick: () => S.api.downloadMidi() }, 'MIDI'),
      h('button', { onclick: exportGp }, 'Guitar Pro (.gp)'),
      h('button', { onclick: exportWav }, 'WAV'),
      h('button', { onclick: exportOriginal }, 'Original file')));
    b.append(h('p', { class: 'hint' }, 'MP3 export is not offered by alphaTab. WAV renders the synth mix (current mute/solo/speed settings).'));
    b.append(h('h4', {}, 'Song'));
    b.append(h('div', { class: 'row' }, 'Capo ', h('input', { class: 'num', type: 'number', min: 0, max: 12, value: s.capo || 0, onchange: async (e) => { const x = await JT.lib.song(s.id); x.capo = +e.target.value; await JT.lib.save(x); s.capo = x.capo; } }),
      h('span', { class: 'hint' }, tuningText())));
    b.append(h('div', { class: 'col' }, h('label', {}, 'Notes (shown in stage mode)'), h('textarea', { rows: 3, onchange: async (e) => { const x = await JT.lib.song(s.id); x.notes = e.target.value; await JT.lib.save(x); s.notes = x.notes; } }, s.notes || '')));
    b.append(h('h4', {}, 'Practice by recording'));
    JT.rec.panel(b, S);
    b.append(h('h4', {}, 'Voice commands'));
    JT.voice.panel(b);
  }
  function tuningText() {
    try { const t = S.score.tracks[S.display.tracks[0]]; const st = t.staves[0].stringTuning; return st && st.tunings.length ? 'Tuning: ' + st.tunings.map((x) => alphaTab.model.Tuning.getTextForTuning(x, true)).reverse().join(' ') : ''; } catch { return ''; }
  }
  async function exportOriginal() {
    const buf = await JT.lib.bytes(S.song.id); JT.saveFile(`${S.song.title}.${S.song.ext}`, new Blob([buf]));
  }
  function exportGp() {
    try {
      const ex = new alphaTab.exporter.Gp7Exporter();
      const data = ex.export(S.score, S.api.settings);
      JT.saveFile(`${S.song.title || 'song'}.gp`, new Blob([data], { type: 'application/octet-stream' }));
    } catch (e) { console.error(e); JT.toast('Export failed: ' + e.message); }
  }
  async function exportWav() {
    JT.toast('Rendering WAV…', 8000);
    try {
      const opts = new alphaTab.synth.AudioExportOptions(); opts.sampleRate = 44100; opts.masterVolume = JT.settings.get('masterVol'); opts.useSyncPoints = false;
      const exp = await S.api.exportAudio(opts); const chunks = []; let total = 0;
      for (;;) { const c = await exp.render(500); if (!c) break; chunks.push(c.samples); total += c.samples.length; if (total > 44100 * 2 * 60 * 20) break; }
      exp.destroy();
      const pcm = new Int16Array(total); let o = 0;
      for (const c of chunks) { for (let i = 0; i < c.length; i++) { const v = Math.max(-1, Math.min(1, c[i])); pcm[o++] = v < 0 ? v * 0x8000 : v * 0x7fff; } }
      const wav = new DataView(new ArrayBuffer(44)); const W = (p, s) => [...s].forEach((c, i) => wav.setUint8(p + i, c.charCodeAt(0)));
      W(0, 'RIFF'); wav.setUint32(4, 36 + pcm.length * 2, true); W(8, 'WAVEfmt '); wav.setUint32(16, 16, true); wav.setUint16(20, 1, true); wav.setUint16(22, 2, true);
      wav.setUint32(24, 44100, true); wav.setUint32(28, 44100 * 4, true); wav.setUint16(32, 4, true); wav.setUint16(34, 16, true); W(36, 'data'); wav.setUint32(40, pcm.length * 2, true);
      JT.saveFile(`${S.song.title || 'song'}.wav`, new Blob([wav.buffer, pcm.buffer], { type: 'audio/wav' })); JT.toast('WAV exported');
    } catch (e) { console.error(e); JT.toast('WAV export failed: ' + e.message); }
  }

  // ---------------------------------------------------------------- video play-along & tap-sync
  function panelVideo(b) {
    const s = S.song;
    b.append(h('p', { class: 'hint' }, 'Uses the standard embedded YouTube player. Audio comes from the video; the built-in synth is silent in video mode.'));
    const vs = h('div', {});
    s.videos.forEach((v, i) => vs.append(h('div', { class: 'row' },
      h('label', { class: 'chk' }, h('input', { type: 'radio', name: 'vsel', checked: v.id === S.videoId, onchange: async () => { S.videoId = v.id; if (S.vid) { S.vid.destroy(); S.vid = null; } await ensureVideo(); renderPanel(); } }), v.label || v.id),
      h('button', { onclick: async () => { const x = await JT.lib.song(s.id); x.videos.splice(i, 1); delete x.sync[v.id]; await JT.lib.save(x); s.videos = x.videos; s.sync = x.sync; if (S.videoId === v.id) { S.videoId = (x.videos[0] || {}).id || null; if (S.vid) { S.vid.destroy(); S.vid = null; } } renderPanel(); } }, '✕'))));
    b.append(vs);
    const url = h('input', { type: 'text', placeholder: 'YouTube link or id', class: 'grow' });
    const label = h('input', { type: 'text', placeholder: 'Label (optional)', class: 'grow' });
    b.append(h('div', { class: 'row wrap' }, url, label, h('button', { onclick: async () => {
      const id = JT.video.parseId(url.value); if (!id) return JT.toast('Not a valid YouTube link');
      const x = await JT.lib.song(s.id); x.videos.push({ id, label: label.value || 'Video ' + (x.videos.length + 1) }); await JT.lib.save(x); s.videos = x.videos;
      S.videoId = S.videoId || id; renderPanel();
    } }, 'Add')));
    if (!S.videoId) return;
    const pts = (s.sync[S.videoId] || []);
    const row = h('div', { class: 'row wrap' },
      h('button', { class: S.mode === 'video' ? 'on' : '', onclick: async () => {
        if (S.mode === 'video') { S.mode = 'synth'; } else { if (!pts.length) { JT.toast('Add sync points first (tap-along editor below)'); return; } S.mode = 'video'; }
        await P.rebuild(); renderPanel();
      } }, S.mode === 'video' ? 'Video mode ON (tap to return to synth)' : 'Play along with video'),
      h('button', { onclick: () => { $('#pvideo').classList.toggle('hidden'); if (!S.vid) ensureVideo(); } }, 'Show/hide video'));
    b.append(row);
    b.append(h('div', { id: 'diag', class: 'hint' }, 'Sync diagnostics appear while the video plays.'));
    b.append(h('h4', {}, 'Tap-along sync editor'));
    b.append(h('p', { class: 'hint' }, 'Play the video, then tap at the start of each bar (or section). Bars between taps are interpolated. Repeats: tap in the order bars appear on the tab (first pass).'));
    b.append(h('div', { class: 'row wrap' },
      h('button', { class: S.syncEdit ? 'on' : '', onclick: async () => { S.syncEdit = !S.syncEdit; if (S.syncEdit) { S.api.pause(); await ensureVideo(); S.nextTap = pts.length ? pts[pts.length - 1].bar + 1 : 0; } renderPanel(); } }, S.syncEdit ? 'Editing…' : 'Start editing')));
    if (S.syncEdit) {
      b.append(h('div', { class: 'row wrap' },
        h('button', { onclick: () => S.vid && (S.vid.playing ? S.vid.pause() : S.vid.play()) }, 'Video play/pause'),
        h('button', { onclick: () => S.vid && S.vid.seek(Math.max(0, S.vid.time() - 5000)) }, '−5s'),
        h('button', { onclick: () => S.vid && S.vid.seek(S.vid.time() + 5000) }, '+5s'),
        h('label', {}, 'Next bar ', h('input', { class: 'num', id: 'tap-next', type: 'number', min: 1, max: S.bars.length, value: (S.nextTap || 0) + 1, onchange: (e) => { S.nextTap = +e.target.value - 1; } }))));
      b.append(h('button', { class: 'tapbtn', onpointerdown: syncTap }, 'TAP bar start (T)'));
    }
    const list = h('div', { class: 'synclist' });
    pts.forEach((p, i) => list.append(h('div', { class: 'row' }, h('span', {}, 'Bar ' + (p.bar + 1)),
      h('input', { class: 'num wide', type: 'number', step: 10, value: Math.round(p.ms), onchange: (e) => editPoint(i, { ms: +e.target.value }) }), h('span', { class: 'dim' }, 'ms'),
      h('button', { onclick: () => editPoint(i, { ms: p.ms - 50 }) }, '−50'), h('button', { onclick: () => editPoint(i, { ms: p.ms + 50 }) }, '+50'),
      h('button', { onclick: () => S.vid && S.vid.seek(p.ms) }, '▶'), h('button', { onclick: () => editPoint(i, null) }, '✕'))));
    b.append(list);
    if (pts.length) b.append(h('button', { onclick: async () => { if (!(await JT.confirm('Delete all sync points for this video?'))) return; await savePoints([]); renderPanel(); } }, 'Clear sync points'));
  }
  async function savePoints(pts) {
    const x = await JT.lib.song(S.song.id); x.sync[S.videoId] = pts.sort((a, b) => a.bar - b.bar); await JT.lib.save(x); S.song.sync = x.sync;
    applySync();
  }
  async function editPoint(i, patch) {
    const pts = (S.song.sync[S.videoId] || []).slice();
    if (patch === null) pts.splice(i, 1); else Object.assign(pts[i], patch);
    await savePoints(pts); renderPanel();
  }
  async function syncTap() {
    if (!S.vid) return;
    const ms = S.vid.time(); const bar = S.nextTap || 0;
    if (bar >= S.bars.length) return JT.toast('Past the last bar');
    const pts = (S.song.sync[S.videoId] || []).filter((p) => p.bar !== bar);
    pts.push({ bar, ms }); S.nextTap = bar + 1;
    await savePoints(pts); JT.toast(`Bar ${bar + 1} @ ${(ms / 1000).toFixed(2)}s`, 900);
    if (S.panelTab === 'video') renderPanel();
  }
  function flatPoints() {
    const pts = (S.song.sync[S.videoId] || []).slice().sort((a, b) => a.bar - b.bar);
    if (!pts.length) return [];
    const out = [];
    const lastIdx = pts.length - 1;
    // back-extrapolate to bar 0 using the first interval
    const first = pts[0];
    const perBar0 = pts.length > 1 ? (pts[1].ms - pts[0].ms) / Math.max(1, pts[1].bar - pts[0].bar) : 2000;
    for (let b = 0; b < first.bar; b++) out.push({ barIndex: b, barPosition: 0, barOccurence: 0, millisecondOffset: Math.max(0, first.ms - (first.bar - b) * perBar0) });
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], n = pts[i + 1];
      if (!n) { out.push({ barIndex: a.bar, barPosition: 0, barOccurence: 0, millisecondOffset: a.ms }); continue; }
      for (let b = a.bar; b < n.bar; b++) out.push({ barIndex: b, barPosition: 0, barOccurence: 0, millisecondOffset: a.ms + ((n.ms - a.ms) * (b - a.bar)) / (n.bar - a.bar) });
    }
    // forward-extrapolate using the last interval so every bar is mapped
    const lp = pts[lastIdx], perBar = pts.length > 1 ? (lp.ms - pts[lastIdx - 1].ms) / Math.max(1, lp.bar - pts[lastIdx - 1].bar) : perBar0;
    for (let b = lp.bar + 1; b < S.bars.length; b++) out.push({ barIndex: b, barPosition: 0, barOccurence: 0, millisecondOffset: lp.ms + (b - lp.bar) * perBar });
    return out;
  }
  function applySync() {
    if (S.mode !== 'video' || !S.score || !S.api) return;
    try { S.score.applyFlatSyncPoints(flatPoints()); S.api.updateSyncPoints(); } catch (e) { console.error('sync', e); }
  }

  async function ensureVideo() {
    if (!S.videoId) return null;
    const wrap = $('#pvideo'); wrap.classList.remove('hidden');
    if (S.vid && S.vid.id === S.videoId) return S.vid;
    const msg = $('#pvideo-msg'); msg.textContent = 'Loading video…';
    try {
      S.vid = await JT.video.create($('#pvideo-el'), S.videoId, { onError: (m) => { msg.textContent = m; } });
      msg.textContent = ''; S.vid.setRate(S.speed);
      if (S.mode === 'video') attachVideoHandler();
    } catch (e) { msg.textContent = e.message + ' – video features need internet.'; S.vid = null; }
    return S.vid;
  }

  async function attachVideoHandler() {
    const vid = await ensureVideo();
    if (!vid || !S.api.player) return;
    const out = S.api.player.output;
    const handler = {
      get backingTrackDuration() { return vid.duration || 0; },
      get playbackRate() { return vid.rate; }, set playbackRate(v) { vid.setRate(v); },
      get masterVolume() { return 1; }, set masterVolume(v) { vid.setVolume(Math.min(1, v)); },
      seekTo(t) { vid.seek(t); },
      play() { vid.play(); },
      pause() { vid.pause(); },
    };
    out.handler = handler;
    clearInterval(S.poll);
    S.poll = setInterval(() => { if (vid.playing || S._pollOnce) { out.updatePosition(vid.time()); S._pollOnce = false; } }, 20);
    applySync();
    $('#p-banner').textContent = '● VIDEO MODE: sound comes from the video, the synth is silent';
    $('#p-banner').classList.remove('hidden');
    S.vid.setRate(S.speed);
  }
  function updateDiag() {
    const d = $('#diag'); if (!d || !S.vid) return; const st = S.vid.stats;
    d.textContent = `Video time ${(S.vid.time() / 1000).toFixed(2)}s · rate ${S.vid.rate}× · clock jitter avg ${st.n ? (st.sum / st.n).toFixed(0) : 0} ms, max ${st.max.toFixed(0)} ms (${st.n} samples)`;
  }

  // ---------------------------------------------------------------- rebuild (theme, mode, stave changes)
  P.rebuild = async function () {
    if (!S) return;
    flushPractice(); stopWake();
    const wasLoop = S.loop; S.initialTracks = (S.display && S.display.tracks) || undefined;
    clearInterval(S.poll);
    try { S.api.destroy(); } catch { /* ignore */ }
    $('#at').innerHTML = '';
    S.loop = wasLoop; S.barShown = false;
    if (S.mode !== 'video') { $('#p-banner').classList.add('hidden'); if (S.vid && !S.syncEdit && !S.tv) $('#pvideo').classList.add('hidden'); }
    await build();
  };
})();
