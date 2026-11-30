/* YouTube play-along (standard embedded IFrame player only: no download, no audio extraction, no control/ad changes). */
(function () {
  'use strict';
  const JT = window.JT;
  const V = (JT.video = {});

  V.parseId = function (url) {
    url = (url || '').trim();
    if (/^[\w-]{11}$/.test(url)) return url;
    try {
      const u = new URL(url);
      if (u.hostname === 'youtu.be') return u.pathname.slice(1, 12);
      if (u.searchParams.get('v')) return u.searchParams.get('v').slice(0, 11);
      const m = u.pathname.match(/\/(embed|shorts|live)\/([\w-]{11})/);
      if (m) return m[2];
    } catch { /* not a URL */ }
    return null;
  };

  let apiPromise;
  function loadApi() {
    if (window.YT && window.YT.Player) return Promise.resolve();
    if (apiPromise) return apiPromise;
    apiPromise = new Promise((res, rej) => {
      const prev = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => { if (prev) prev(); res(); };
      const s = document.createElement('script');
      s.src = 'https://www.youtube.com/iframe_api';
      s.onerror = () => { apiPromise = null; rej(new Error('YouTube is unreachable (offline?)')); };
      document.head.append(s);
      setTimeout(() => { if (!(window.YT && window.YT.Player)) { apiPromise = null; rej(new Error('YouTube API timed out')); } }, 12000);
    });
    return apiPromise;
  }

  /**
   * Creates a player. Returns a controller with a smoothed time estimate and jitter statistics.
   * The controller is used both by the tap-along editor and the alphaTab external media handler.
   */
  V.create = async function (el, videoId, opts = {}) {
    await loadApi();
    el.innerHTML = '<div></div>';
    const target = el.firstChild;
    let yt, readyRes, readyRej;
    const ready = new Promise((a, b) => { readyRes = a; readyRej = b; });
    const c = {
      id: videoId, rate: 1, playing: false, lastT: 0, lastWall: 0, stats: { n: 0, max: 0, sum: 0 }, listeners: [],
      get duration() { return (yt && yt.getDuration ? yt.getDuration() : 0) * 1000; },
      /** best estimate (ms) of the current video time, extrapolated between coarse YouTube time updates */
      time() {
        if (!yt || !yt.getCurrentTime) return 0;
        const raw = yt.getCurrentTime() * 1000, now = performance.now();
        if (!c.playing) { c.lastT = raw; c.lastWall = now; return raw; }
        if (raw !== c.lastT) {
          const est = c.lastT + (now - c.lastWall) * c.rate;
          const j = Math.abs(est - raw);
          if (c.lastWall && j < 1000) { c.stats.n++; c.stats.sum += j; c.stats.max = Math.max(c.stats.max, j); }
          c.lastT = raw; c.lastWall = now;
          return raw;
        }
        return c.lastT + (now - c.lastWall) * c.rate;
      },
      seek(ms) { yt.seekTo(ms / 1000, true); c.lastT = ms; c.lastWall = performance.now(); },
      play() { yt.playVideo(); },
      pause() { yt.pauseVideo(); },
      setRate(r) {
        const avail = (yt.getAvailablePlaybackRates && yt.getAvailablePlaybackRates()) || [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
        const best = avail.reduce((a, b) => (Math.abs(b - r) < Math.abs(a - r) ? b : a));
        yt.setPlaybackRate(best); c.rate = best; c.requestedRate = r; return best;
      },
      setVolume(v) { yt.setVolume(Math.round(v * 100)); },
      destroy() { try { yt.destroy(); } catch { /* ignore */ } },
      ready,
    };
    yt = new YT.Player(target, {
      videoId, width: '100%', height: '100%',
      playerVars: { playsinline: 1, rel: 0, enablejsapi: 1, origin: location.origin.startsWith('http') ? location.origin : undefined },
      events: {
        onReady: () => readyRes(c),
        onError: (e) => { const msg = ({ 2: 'Invalid video id', 5: 'Player error', 100: 'Video not found', 101: 'Embedding disabled by owner', 150: 'Embedding disabled by owner', 153: 'Embedding blocked (referrer)' }[e.data]) || 'Error ' + e.data; if (opts.onError) opts.onError(msg); readyRej(new Error(msg)); },
        onStateChange: (e) => { c.playing = e.data === 1; c.lastWall = performance.now(); c.lastT = yt.getCurrentTime() * 1000; c.listeners.forEach((f) => f(e.data)); },
        onPlaybackRateChange: (e) => { c.rate = e.data; },
      },
    });
    return ready;
  };
})();
