// Player: the library (Studio songs, uploads, links), playback with a
// visualizer, and adding music by file or link.
(function (exports) {
  'use strict';

  const T = window.TuneLab;
  const M = T.music;
  const L = T.links;
  const store = T.store;
  const core = T.core;
  const $ = (id) => document.getElementById(id);

  const AUDIO_EXT = /\.(mp3|wav|wave|m4a|aac|ogg|oga|opus|flac|webm|mp4|aif|aiff)$/i;
  const SAVABLE_EXT = /\.(mp3|m4a|mp4|webm)$/i; // what an artifact may download
  const EMPTY_TEXT = {
    all: 'Your library is empty. Upload a song, paste a link, or make one in the Studio.',
    song: 'No Studio songs yet. Make a loop in the Studio and press Save.',
    file: 'No uploads yet. Drop an MP3 or WAV file above.',
    link: 'No links yet. Paste one above.',
  };

  let entries = [];
  let filter = 'all';
  let current = null; // the entry playing, paused, or picked
  let mode = 'idle'; // 'idle' | 'loading' | 'media' | 'embed'
  let shuffle = false;
  let repeat = 'off'; // 'off' | 'all' | 'one'
  let volume = 0.85;
  let token = 0; // bumps on every new play so stale async work is ignored
  let seeking = false;
  let triedPlain = false;
  let uploadsKept = true;

  const graph = new Audio(); // routed through Web Audio for the visualizer
  const plain = new Audio(); // for links whose site blocks the visualizer
  graph.preload = 'auto';
  plain.preload = 'auto';
  let active = graph;
  let nodes = null; // { gain, analyser } once the graph exists

  const urls = new Map(); // blob URLs we made, by key
  const renders = new Map(); // rendered Studio songs: share code -> blob URL

  // ---- Library data ----------------------------------------------------------

  function songEntry(s, demoIndex) {
    const demo = demoIndex != null;
    return {
      id: demo ? 'demo:' + demoIndex : 'song:' + s.id,
      kind: 'song',
      demo,
      demoIndex,
      songId: s.id,
      song: s,
      title: s.name,
      source: demo ? 'Demo song' : 'Made in Studio',
      detail: s.bpm + ' BPM · ' + M.NOTE_NAMES[s.key] + ' ' + M.SCALES[s.scale].name.toLowerCase(),
      duration: M.songDuration(s),
      addedAt: s.savedAt || 0,
      art: core.songArt(s),
    };
  }

  function trackEntry(t) {
    if (t.kind === 'file') {
      return {
        id: t.id,
        kind: 'file',
        track: t,
        title: t.title,
        source: 'Upload',
        detail: [t.artist, t.album].filter(Boolean).join(' · ') || t.fileName,
        duration: t.duration,
        addedAt: t.addedAt || 0,
        art: t.picture ? blobUrl('pic:' + t.id, t.picture) : null,
      };
    }
    const link = t.link || {};
    let host = '';
    try {
      host = new URL(t.url).hostname.replace(/^www\./, '');
    } catch (err) {
      host = '';
    }
    return {
      id: t.id,
      kind: 'link',
      track: t,
      title: t.title,
      source: link.source === 'Suno' ? 'Suno link' : link.embedUrl ? link.source : 'Link',
      detail: t.artist || host,
      duration: t.duration,
      addedAt: t.addedAt || 0,
      art: core.EMBEDDED ? null : link.cover || null, // artifacts can't show other sites' images
    };
  }

  async function refresh() {
    const songs = store.loadSongs().map((s) => songEntry(s));
    let tracks = [];
    try {
      tracks = (await store.allTracks()).map(trackEntry);
    } catch (err) {
      tracks = [];
    }
    const demos = T.demos.DEMOS.map((d, i) => songEntry(M.normalizeSong(d), i));
    entries = [...songs, ...tracks].sort((a, b) => b.addedAt - a.addedAt).concat(demos);
    if (current) {
      const fresh = entries.find((e) => e.id === current.id);
      if (fresh) current = fresh;
    } else if (entries.length) {
      current = entries[0];
    }
    renderList();
    renderNow();
  }

  function visible() {
    return filter === 'all' ? entries : entries.filter((e) => e.kind === filter);
  }

  function blobUrl(key, blob) {
    if (!urls.has(key)) urls.set(key, URL.createObjectURL(blob));
    return urls.get(key);
  }

  function dropUrls(id) {
    for (const key of ['pic:' + id, 'file:' + id]) {
      if (urls.has(key)) {
        URL.revokeObjectURL(urls.get(key));
        urls.delete(key);
      }
    }
  }

  // ---- Rendering ------------------------------------------------------------

  function setArt(img, entry) {
    const fallback = core.recordArt(entry ? entry.title : 'Tune Lab');
    img.onerror = () => {
      img.onerror = null;
      img.src = fallback;
    };
    img.src = (entry && entry.art) || fallback;
  }

  function iconButton(icon, label, action) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'icon-btn small';
    b.dataset.action = action;
    b.setAttribute('aria-label', label);
    b.title = label;
    b.innerHTML = '<svg aria-hidden="true"><use href="#i-' + icon + '"/></svg>';
    return b;
  }

  function rowFor(entry) {
    const li = document.createElement('li');
    li.className = 'item';
    li.dataset.id = entry.id;
    if (current && current.id === entry.id) li.classList.add('current');

    const main = document.createElement('button');
    main.type = 'button';
    main.className = 'item-main';
    main.dataset.action = 'play';
    const img = document.createElement('img');
    img.className = 'thumb';
    img.alt = '';
    img.width = img.height = 44;
    img.loading = 'lazy';
    setArt(img, entry);
    const text = document.createElement('span');
    text.className = 'item-text';
    const title = document.createElement('span');
    title.className = 'item-title';
    title.textContent = entry.title;
    const sub = document.createElement('span');
    sub.className = 'item-sub';
    const badge = document.createElement('span');
    badge.className = 'badge ' + entry.kind + (entry.demo ? ' demo' : '');
    badge.textContent = entry.source;
    sub.append(badge, document.createTextNode(entry.detail || ''));
    text.append(title, sub);
    const eq = document.createElement('span');
    eq.className = 'eq';
    eq.setAttribute('aria-hidden', 'true');
    eq.innerHTML = '<i></i><i></i><i></i>';
    const time = document.createElement('span');
    time.className = 'item-time';
    time.textContent = entry.duration ? M.formatTime(entry.duration) : '';
    main.append(img, text, eq, time);
    main.setAttribute('aria-label', 'Play ' + entry.title);

    const actions = document.createElement('div');
    actions.className = 'item-actions';
    if (entry.kind === 'song') actions.appendChild(iconButton('grid', 'Edit in Studio', 'edit'));
    if (!entry.demo) actions.appendChild(iconButton('pencil', 'Rename', 'rename'));
    if (canDownload(entry)) actions.appendChild(iconButton('download', 'Download', 'download'));
    if (entry.kind === 'link') {
      const a = document.createElement('a');
      a.className = 'icon-btn small';
      a.href = entry.track.url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.setAttribute('aria-label', 'Open original link');
      a.title = 'Open original link';
      a.innerHTML = '<svg aria-hidden="true"><use href="#i-external"/></svg>';
      actions.appendChild(a);
    }
    if (!entry.demo) actions.appendChild(iconButton('trash', 'Delete', 'delete'));

    li.append(main, actions);
    return li;
  }

  function canDownload(entry) {
    if (entry.kind === 'song') return true;
    if (entry.kind !== 'file') return false;
    return !core.EMBEDDED || SAVABLE_EXT.test(entry.track.fileName || '');
  }

  // In an artifact, other sites' players and audio can't load, so links
  // are kept as bookmarks that open on their own site.
  function playable(entry) {
    return !(core.EMBEDDED && entry.kind === 'link');
  }

  function renderList() {
    const list = visible();
    $('library-list').replaceChildren(...list.map(rowFor));
    const empty = $('library-empty');
    empty.hidden = list.length > 0;
    empty.textContent = EMPTY_TEXT[filter];
    const own = entries.filter((e) => !e.demo).length;
    $('library-count').textContent = own ? String(own) : '';
    document.querySelectorAll('.chip').forEach((c) => c.setAttribute('aria-pressed', String(c.dataset.filter === filter)));
    markPlaying();
  }

  function markPlaying() {
    const on = isPlaying();
    document.querySelectorAll('#library-list .item').forEach((li) => {
      const isCurrent = !!current && li.dataset.id === current.id;
      li.classList.toggle('current', isCurrent);
      li.classList.toggle('playing', isCurrent && on);
    });
  }

  function renderNow() {
    const wrap = document.querySelector('.art-wrap');
    if (!current) {
      setArt($('art'), null);
      $('now-source').textContent = 'Nothing playing';
      $('now-title').textContent = 'Pick a song';
      $('now-sub').textContent = 'Choose something from your library, or add a song.';
      wrap.classList.remove('video');
    } else {
      setArt($('art'), current);
      $('now-source').textContent = current.source;
      $('now-title').textContent = current.title;
      $('now-sub').textContent = current.detail || '';
      const link = current.kind === 'link' ? current.track.link : null;
      wrap.classList.toggle('video', !!link && link.kind === 'youtube' && mode === 'embed');
    }
    const out = $('open-link');
    const showOut = !!current && current.kind === 'link' && core.EMBEDDED;
    out.hidden = !showOut;
    if (showOut) {
      out.href = /^https:\/\//i.test(current.track.url) ? current.track.url : 'about:blank';
      $('open-link-text').textContent = 'Open on ' + linkSite(current);
    }
    updateTransport();
    updateMediaSession();
  }

  function linkSite(entry) {
    const link = entry.track.link || {};
    if (link.source && link.source !== 'Link') return link.source;
    try {
      return new URL(entry.track.url).hostname.replace(/^www\./, '');
    } catch (err) {
      return 'its site';
    }
  }

  function setMsg(text) {
    $('player-msg').textContent = text || '';
  }

  function isPlaying() {
    if (mode === 'media') return !active.paused;
    if (mode === 'embed') return !$('embed').hidden;
    return mode === 'loading';
  }

  function updateTransport() {
    const on = isPlaying();
    const pp = $('pp-btn');
    pp.classList.toggle('is-playing', on);
    pp.setAttribute('aria-label', on ? 'Pause' : 'Play');
    const media = mode === 'media';
    $('seek').disabled = !media || !Number.isFinite(active.duration);
    if (!media) {
      $('seek').value = 0;
      $('time-cur').textContent = '0:00';
      $('time-dur').textContent = current && current.duration ? M.formatTime(current.duration) : '0:00';
    }
    $('shuffle-btn').setAttribute('aria-pressed', String(shuffle));
    const rb = $('repeat-btn');
    rb.dataset.mode = repeat;
    rb.setAttribute('aria-label', 'Repeat: ' + (repeat === 'off' ? 'off' : repeat === 'all' ? 'all songs' : 'this song'));
    rb.setAttribute('aria-pressed', String(repeat !== 'off'));
    markPlaying();
    updateMini();
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = on ? 'playing' : current ? 'paused' : 'none';
  }

  function updateMini() {
    const show = !!current && core.currentTab() !== 'player' && (mode === 'media' || mode === 'embed' || mode === 'loading');
    $('mini').hidden = !show;
    if (!show) return;
    const on = isPlaying();
    $('mini-title').textContent = current.title;
    const btn = $('mini-toggle');
    btn.setAttribute('aria-label', on ? 'Pause' : 'Play');
    btn.innerHTML = '<svg aria-hidden="true"><use href="#i-' + (on ? 'pause' : 'play') + '"/></svg>';
  }

  // ---- Playback ---------------------------------------------------------------

  function ensureGraph() {
    if (nodes !== null) return;
    try {
      const ctx = core.audio();
      const source = ctx.createMediaElementSource(graph);
      const gain = ctx.createGain();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0.78;
      source.connect(gain).connect(analyser).connect(ctx.destination);
      nodes = { gain, analyser };
    } catch (err) {
      nodes = false; // play without the visualizer
    }
    applyVolume();
  }

  function applyVolume() {
    const v = volume * volume;
    if (nodes) {
      nodes.gain.gain.value = v;
      graph.volume = 1;
    } else {
      graph.volume = v;
    }
    plain.volume = v;
  }

  function stopMedia() {
    for (const el of [graph, plain]) {
      el.pause();
      if (el.getAttribute('src')) {
        el.removeAttribute('src');
        el.load();
      }
    }
  }

  function clearEmbed() {
    $('embed').replaceChildren();
    $('embed').hidden = true;
  }

  function playMedia(url, remote) {
    ensureGraph();
    triedPlain = false;
    if (remote) graph.crossOrigin = 'anonymous';
    else graph.removeAttribute('crossorigin');
    active = graph;
    graph.src = url;
    mode = 'media';
    startActive();
  }

  function startActive() {
    const my = token;
    const p = active.play();
    if (p && p.catch) {
      p.catch((err) => {
        if (my !== token) return;
        if (err && err.name === 'NotAllowedError') setMsg('Press play to start.');
        updateTransport();
      });
    }
    updateTransport();
    startViz();
  }

  // The site didn't allow the visualizer (no CORS); play it plainly instead.
  function fallbackToPlain() {
    triedPlain = true;
    graph.pause();
    graph.removeAttribute('src');
    graph.load();
    active = plain;
    plain.src = current.track.link.playUrl;
    startActive();
  }

  function onMediaError(el) {
    if (el !== active || mode !== 'media' || !current) return;
    if (current.kind === 'link' && el === graph && !triedPlain) return fallbackToPlain();
    mode = 'idle';
    updateTransport();
    const link = current.kind === 'link' ? current.track.link : null;
    if (link && link.kind === 'suno') setMsg('Couldn\'t play this Suno song. It may be private or removed. You can download it from Suno and upload the file instead.');
    else if (link) setMsg('Couldn\'t play this link. It has to point straight to an audio file (like .mp3). For a web page, download the song and upload it instead.');
    else if (current.kind === 'file') setMsg('This file couldn\'t be played. Your browser may not support its format. MP3 and WAV work everywhere.');
    else setMsg('Couldn\'t play this song.');
  }

  function playEmbed(entry) {
    const link = entry.track.link;
    const frame = document.createElement('iframe');
    frame.src = link.embedUrl;
    frame.title = entry.title;
    frame.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
    frame.referrerPolicy = 'strict-origin-when-cross-origin';
    frame.allowFullscreen = true;
    $('embed').replaceChildren(frame);
    $('embed').hidden = false;
    mode = 'embed';
    setMsg(link.source + ' plays in its own player, so use its controls to pause and skip within the song.');
    renderNow();
  }

  async function songUrl(song) {
    const key = M.encodeSong(song);
    if (!renders.has(key)) {
      const blob = await T.synth.renderWav(song);
      if (renders.size >= 6) {
        const [oldKey, oldUrl] = renders.entries().next().value;
        URL.revokeObjectURL(oldUrl);
        renders.delete(oldKey);
      }
      renders.set(key, URL.createObjectURL(blob));
    }
    return renders.get(key);
  }

  function play(entry) {
    if (!entry) return;
    const my = ++token;
    if (T.studio) T.studio.stop();
    stopMedia();
    clearEmbed();
    current = entry;
    mode = 'loading';
    setMsg('');
    renderNow();
    if (entry.kind === 'song') {
      core.audio(); // unlock audio while this click still counts
      setMsg('Getting your song ready…');
      songUrl(entry.song).then((url) => {
        if (my !== token) return;
        setMsg('');
        playMedia(url, false);
      }, () => {
        if (my !== token) return;
        mode = 'idle';
        updateTransport();
        setMsg('Couldn\'t render this song in this browser.');
      });
    } else if (entry.kind === 'file') {
      playMedia(blobUrl('file:' + entry.id, entry.track.blob), false);
    } else if (!playable(entry)) {
      mode = 'idle';
      renderNow();
      const site = linkSite(entry);
      setMsg(entry.track.link && entry.track.link.kind === 'suno'
        ? 'Suno songs can\'t play inside this page. Open it on Suno, or download the song there and drop the file here to play it in Tune Lab.'
        : site + ' can\'t play inside this page. Open the link to listen there.');
    } else if (entry.track.link && entry.track.link.embedUrl) {
      playEmbed(entry);
    } else {
      playMedia(entry.track.link.playUrl, true);
    }
  }

  function pause() {
    if (mode === 'media') active.pause();
    else if (mode === 'embed') clearEmbed();
    else if (mode === 'loading') {
      token++;
      mode = 'idle';
      setMsg('');
    }
    updateTransport();
  }

  function togglePlay() {
    if (!current) return play(visible().find(playable) || entries.find(playable));
    if (mode === 'media') {
      if (active.paused) {
        if (T.studio) T.studio.stop();
        core.audio();
        startActive();
      } else {
        active.pause();
      }
      return;
    }
    if (mode === 'embed' && !$('embed').hidden) return pause();
    if (mode === 'loading') return pause();
    play(current);
  }

  function queue() {
    const list = visible();
    return list.length ? list : entries;
  }

  function step(dir, auto) {
    const list = queue();
    const options = list.filter(playable);
    if (!options.length) return updateTransport();
    if (shuffle && options.length > 1) {
      let pick;
      do pick = options[Math.floor(Math.random() * options.length)];
      while (current && pick.id === current.id);
      return play(pick);
    }
    let i = current ? list.findIndex((e) => e.id === current.id) : -1;
    for (let n = 0; n < list.length; n++) {
      i += dir;
      if (i >= list.length) {
        if (auto && repeat === 'off') return updateTransport();
        i = 0;
      }
      if (i < 0) i = list.length - 1;
      if (playable(list[i])) return play(list[i]);
    }
    return updateTransport();
  }

  function prev() {
    if (mode === 'media' && active.currentTime > 3) {
      active.currentTime = 0;
      return;
    }
    step(-1);
  }

  function onEnded(el) {
    if (el !== active) return;
    if (repeat === 'one') {
      active.currentTime = 0;
      startActive();
    } else {
      step(1, true);
    }
  }

  function onTime(el) {
    if (el !== active || seeking) return;
    const d = el.duration;
    $('time-cur').textContent = M.formatTime(el.currentTime);
    $('time-dur').textContent = Number.isFinite(d) ? M.formatTime(d) : 'Live';
    $('seek').value = Number.isFinite(d) && d > 0 ? Math.round((el.currentTime / d) * 1000) : 0;
    if ('mediaSession' in navigator && navigator.mediaSession.setPositionState && Number.isFinite(d) && d > 0) {
      try {
        navigator.mediaSession.setPositionState({ duration: d, position: Math.min(el.currentTime, d), playbackRate: 1 });
      } catch (err) {
        // ignore
      }
    }
  }

  async function onMetadata(el) {
    if (el !== active) return;
    updateTransport();
    onTime(el);
    // Remember durations we didn't know when the song was added.
    const d = el.duration;
    if (current && current.track && !current.track.duration && Number.isFinite(d) && d > 0) {
      current.track.duration = d;
      current.duration = d;
      try {
        await store.putTrack(current.track);
      } catch (err) {
        // not important
      }
      renderList();
    }
  }

  function wireMedia(el) {
    el.addEventListener('play', () => {
      if (el === active && $('player-msg').textContent === 'Press play to start.') setMsg('');
      updateTransport();
      startViz();
    });
    el.addEventListener('pause', () => {
      updateTransport();
      startViz();
    });
    el.addEventListener('ended', () => onEnded(el));
    el.addEventListener('timeupdate', () => onTime(el));
    el.addEventListener('loadedmetadata', () => onMetadata(el));
    el.addEventListener('durationchange', () => onTime(el));
    el.addEventListener('error', () => onMediaError(el));
  }

  // ---- Visualizer --------------------------------------------------------------

  const viz = $('viz');
  let vizRaf = 0;
  let heights = [];
  let freq = null;

  function sizeViz() {
    const r = viz.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    viz.width = Math.max(1, Math.round(r.width * dpr));
    viz.height = Math.max(1, Math.round(r.height * dpr));
    drawViz();
  }

  function liveViz() {
    return nodes && mode === 'media' && active === graph && !graph.paused;
  }

  function drawViz() {
    vizRaf = 0;
    const g = viz.getContext('2d');
    const W = viz.width;
    const H = viz.height;
    const count = Math.max(16, Math.min(72, Math.floor(W / (14 * Math.min(window.devicePixelRatio || 1, 2)))));
    if (heights.length !== count) heights = new Array(count).fill(0);
    const isLive = liveViz();
    if (isLive) {
      const a = nodes.analyser;
      if (!freq || freq.length !== a.frequencyBinCount) freq = new Uint8Array(a.frequencyBinCount);
      a.getByteFrequencyData(freq);
      const nyquist = core.audio().sampleRate / 2;
      const lo = Math.max(1, Math.floor((40 / nyquist) * freq.length));
      const hi = Math.floor((14000 / nyquist) * freq.length);
      for (let i = 0; i < count; i++) {
        const from = Math.floor(lo * Math.pow(hi / lo, i / count));
        const to = Math.max(from + 1, Math.floor(lo * Math.pow(hi / lo, (i + 1) / count)));
        let sum = 0;
        for (let j = from; j < to; j++) sum += freq[j];
        const v = Math.pow(sum / (to - from) / 255, 1.6);
        heights[i] = Math.max(v, heights[i] * 0.88);
      }
    } else {
      for (let i = 0; i < count; i++) {
        const x = i / (count - 1);
        heights[i] = 0.1 + 0.22 * Math.pow(Math.sin(x * Math.PI), 2) * (0.6 + 0.4 * Math.sin(x * 17));
      }
    }
    g.clearRect(0, 0, W, H);
    const style = getComputedStyle(viz);
    g.fillStyle = style.color;
    g.globalAlpha = isLive ? 1 : 0.35;
    const slot = W / count;
    const bw = Math.max(2, slot * 0.62);
    const radius = Math.min(bw / 2, 6);
    for (let i = 0; i < count; i++) {
      const h = Math.max(radius * 2, heights[i] * H);
      const x = i * slot + (slot - bw) / 2;
      const y = H - h;
      g.beginPath();
      if (g.roundRect) g.roundRect(x, y, bw, h, [radius, radius, 0, 0]);
      else g.rect(x, y, bw, h);
      g.fill();
    }
    g.globalAlpha = 1;
    if (isLive) vizRaf = requestAnimationFrame(drawViz);
  }

  function startViz() {
    if (!vizRaf) vizRaf = requestAnimationFrame(drawViz);
  }

  // ---- Media Session (lock screen and media keys) ------------------------------

  function updateMediaSession() {
    if (!('mediaSession' in navigator) || !window.MediaMetadata || !current) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: current.title,
        artist: current.detail || current.source,
        album: 'Tune Lab',
        artwork: [{ src: current.art || core.recordArt(current.title), sizes: '240x240' }],
      });
    } catch (err) {
      // metadata is optional
    }
  }

  function wireMediaSession() {
    if (!('mediaSession' in navigator)) return;
    const handlers = {
      play: () => (isPlaying() ? null : togglePlay()),
      pause: () => pause(),
      previoustrack: prev,
      nexttrack: () => step(1),
      seekto: (d) => {
        if (mode === 'media' && d && Number.isFinite(d.seekTime)) active.currentTime = d.seekTime;
      },
    };
    for (const [name, fn] of Object.entries(handlers)) {
      try {
        navigator.mediaSession.setActionHandler(name, fn);
      } catch (err) {
        // unsupported action
      }
    }
  }

  // ---- Adding music -------------------------------------------------------------

  function plural(n, word) {
    return n + ' ' + word + (n === 1 ? '' : 's');
  }

  function isAudioFile(f) {
    return /^audio\//.test(f.type) || f.type === 'video/mp4' || f.type === 'video/webm' || AUDIO_EXT.test(f.name);
  }

  async function readTags(file) {
    try {
      const head = new Uint8Array(await file.slice(0, 10).arrayBuffer());
      const length = T.id3.tagLength(head);
      if (!length || length > 20 * 1024 * 1024) return {};
      return T.id3.parseId3(await file.slice(0, length).arrayBuffer()) || {};
    } catch (err) {
      return {};
    }
  }

  function probeDuration(blob) {
    return new Promise((resolve) => {
      const a = document.createElement('audio');
      const url = URL.createObjectURL(blob);
      let done = false;
      const finish = (d) => {
        if (done) return;
        done = true;
        URL.revokeObjectURL(url);
        a.removeAttribute('src');
        resolve(Number.isFinite(d) && d > 0 ? d : null);
      };
      a.preload = 'metadata';
      a.onloadedmetadata = () => finish(a.duration);
      a.onerror = () => finish(null);
      setTimeout(() => finish(null), 5000);
      a.src = url;
    });
  }

  async function addFiles(fileList) {
    const files = [...fileList];
    const audio = files.filter(isAudioFile);
    const skipped = files.length - audio.length;
    if (!audio.length) {
      if (files.length) setMsg('Those files aren\'t audio. Try MP3, WAV, M4A, OGG or FLAC.');
      return;
    }
    core.showTab('player');
    store.requestPersistence();
    setMsg('Adding ' + plural(audio.length, 'song') + '…');
    const added = [];
    for (const file of audio) {
      const tags = await readTags(file);
      const duration = await probeDuration(file);
      const track = {
        id: store.uid(),
        kind: 'file',
        title: tags.title || file.name.replace(/\.[^.]+$/, '') || 'Untitled',
        artist: tags.artist || '',
        album: tags.album || '',
        fileName: file.name,
        type: file.type,
        size: file.size,
        blob: file,
        picture: tags.picture ? new Blob([tags.picture.data], { type: tags.picture.mime }) : null,
        duration,
        addedAt: Date.now(),
      };
      try {
        await store.putTrack(track);
        added.push(track);
      } catch (err) {
        setMsg('Couldn\'t save “' + file.name + '”. Your browser storage may be full.');
      }
    }
    if (!added.length) return;
    if (filter !== 'all' && filter !== 'file') filter = 'all';
    await refresh();
    setMsg('Added ' + plural(added.length, 'song') + (skipped ? '. Skipped ' + plural(skipped, 'file') + ' that weren\'t audio.' : '.'));
    if (!isPlaying()) play(entries.find((e) => e.id === added[0].id));
  }

  // Best-effort title lookup for YouTube and SoundCloud links.
  async function lookUpTitle(track) {
    const link = track.link;
    const endpoint = link.kind === 'youtube' ? 'https://www.youtube.com/oembed?format=json&url='
      : link.kind === 'soundcloud' ? 'https://soundcloud.com/oembed?format=json&url=' : null;
    if (!endpoint || !window.fetch || core.EMBEDDED) return; // artifacts can't reach other sites
    try {
      const ctrl = window.AbortController ? new AbortController() : null;
      const timer = setTimeout(() => ctrl && ctrl.abort(), 6000);
      const res = await fetch(endpoint + encodeURIComponent(link.url), ctrl ? { signal: ctrl.signal } : undefined);
      clearTimeout(timer);
      if (!res.ok) return;
      const info = await res.json();
      if (track.titleSet || !info || typeof info.title !== 'string') return;
      track.title = info.title.slice(0, 120);
      if (typeof info.author_name === 'string') track.artist = info.author_name.slice(0, 80);
      await store.putTrack(track);
      await refresh();
    } catch (err) {
      // keep the default title
    }
  }

  async function addLinks(text) {
    const parts = L.splitLinks(text);
    const err = $('link-error');
    err.hidden = true;
    if (!parts.length) {
      err.textContent = 'Paste a link first.';
      err.hidden = false;
      return;
    }
    const errors = [];
    const added = [];
    let existing = null;
    for (const part of parts) {
      const r = L.parseLink(part);
      if (!r.ok) {
        errors.push(r.error);
        continue;
      }
      const dupe = entries.find((e) => e.kind === 'link' && e.track.url === r.url);
      if (dupe) {
        existing = existing || dupe;
        continue;
      }
      let title = r.title;
      if (r.kind === 'suno') title = 'Suno song ' + r.id.slice(0, 8);
      const track = { id: store.uid(), kind: 'link', title, artist: '', url: r.url, link: r, duration: null, addedAt: Date.now() + added.length };
      try {
        await store.putTrack(track);
        added.push(track);
      } catch (e) {
        errors.push('Couldn\'t save that link.');
      }
    }
    if (errors.length) {
      err.textContent = errors[0];
      err.hidden = false;
    }
    if (added.length || existing) $('link-input').value = errors.length ? $('link-input').value : '';
    if (added.length) {
      if (filter !== 'all' && filter !== 'link') filter = 'all';
      await refresh();
      const tip = added.some((t) => t.link.kind === 'suno') ? ' Tip: rename Suno songs with the pencil button.' : '';
      if (core.EMBEDDED) {
        if (!isPlaying()) current = entries.find((e) => e.id === added[added.length - 1].id) || current;
        renderList();
        renderNow();
        setMsg('Added ' + plural(added.length, 'link') + '. Links open on their own site from here.' + tip);
        return;
      }
      setMsg('Added ' + plural(added.length, 'link') + '.' + tip);
      play(entries.find((e) => e.id === added[added.length - 1].id));
      added.forEach(lookUpTitle);
    } else if (existing) {
      if (core.EMBEDDED) {
        if (!isPlaying()) current = existing;
        renderList();
        renderNow();
        setMsg('That link is already in your library.');
        return;
      }
      setMsg('That link is already in your library.');
      play(existing);
    }
  }

  // ---- Row actions --------------------------------------------------------------

  async function rename(entry) {
    const name = await core.ask({
      title: 'Rename',
      ok: 'Rename',
      input: { value: entry.title, label: 'New name', maxLength: entry.kind === 'song' ? 80 : 120 },
    });
    if (name == null) return;
    const title = name.trim().slice(0, 120);
    if (!title || title === entry.title) return;
    if (entry.kind === 'song') {
      const s = store.getSong(entry.songId);
      if (!s) return;
      s.name = title.slice(0, 80);
      try {
        store.saveSong(s);
      } catch (err) {
        setMsg(err.message);
        return;
      }
      core.emit('song-renamed', { id: s.id, name: s.name });
      core.emit('songs-changed');
    } else {
      entry.track.title = title;
      entry.track.titleSet = true;
      await store.putTrack(entry.track);
      await refresh();
    }
  }

  async function remove(entry) {
    const ok = await core.ask({
      title: 'Delete “' + entry.title + '”?',
      text: entry.kind === 'song' ? 'It goes from your library and from the Studio\'s saved songs. This can\'t be undone.' : 'It goes from your library. This can\'t be undone.',
      ok: 'Delete',
      danger: true,
    });
    if (!ok) return;
    if (current && current.id === entry.id) {
      token++;
      stopMedia();
      clearEmbed();
      mode = 'idle';
      current = null;
      setMsg('');
    }
    if (entry.kind === 'song') {
      store.deleteSong(entry.songId);
      core.emit('song-deleted', entry.songId);
      core.emit('songs-changed');
    } else {
      await store.deleteTrack(entry.id);
      dropUrls(entry.id);
      await refresh();
    }
  }

  async function download(entry, button) {
    if (entry.kind === 'file') {
      const problem = await core.saveFile(entry.track.blob, entry.track.fileName || core.safeFileName(entry.title));
      if (problem) setMsg(problem);
      return;
    }
    const kind = core.audioFormat().toUpperCase();
    button.disabled = true;
    setMsg('Making the ' + kind + ' file…');
    let blob;
    try {
      blob = await core.renderAudio(entry.song);
    } catch (err) {
      button.disabled = false;
      setMsg('Couldn\'t make the ' + kind + ' file in this browser.');
      return;
    }
    setMsg(core.EMBEDDED ? 'Your ' + kind + ' is ready. Confirm the download.' : '');
    const problem = await core.saveFile(blob, core.safeFileName(entry.title) + '.' + core.audioFormat());
    button.disabled = false;
    setMsg(problem || '');
  }

  async function onListClick(e) {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const li = btn.closest('.item');
    const entry = li && entries.find((x) => x.id === li.dataset.id);
    if (!entry) return;
    const action = btn.dataset.action;
    if (action === 'play') {
      if (current && current.id === entry.id && mode !== 'idle') togglePlay();
      else play(entry);
    } else if (action === 'edit') {
      const ok = entry.demo ? await T.studio.openDemo(entry.demoIndex) : await T.studio.openSong(entry.songId);
      if (ok) {
        pause();
        core.showTab('studio');
      }
    } else if (action === 'rename') rename(entry);
    else if (action === 'delete') remove(entry);
    else if (action === 'download') download(entry, btn);
  }

  // ---- Wiring --------------------------------------------------------------------

  function wire() {
    wireMedia(graph);
    wireMedia(plain);
    wireMediaSession();

    $('pp-btn').addEventListener('click', togglePlay);
    $('next-btn').addEventListener('click', () => step(1));
    $('prev-btn').addEventListener('click', prev);
    $('shuffle-btn').addEventListener('click', () => {
      shuffle = !shuffle;
      store.savePrefs({ shuffle });
      updateTransport();
    });
    $('repeat-btn').addEventListener('click', () => {
      repeat = repeat === 'off' ? 'all' : repeat === 'all' ? 'one' : 'off';
      store.savePrefs({ repeat });
      updateTransport();
    });
    $('volume').addEventListener('input', (e) => {
      volume = e.target.value / 100;
      applyVolume();
      store.savePrefs({ volume });
    });

    const seek = $('seek');
    seek.addEventListener('pointerdown', () => { seeking = true; });
    seek.addEventListener('input', () => {
      const d = active.duration;
      if (Number.isFinite(d)) $('time-cur').textContent = M.formatTime((seek.value / 1000) * d);
    });
    seek.addEventListener('change', () => {
      const d = active.duration;
      if (mode === 'media' && Number.isFinite(d)) active.currentTime = (seek.value / 1000) * d;
      seeking = false;
    });
    seek.addEventListener('pointerup', () => { seeking = false; });

    $('library-list').addEventListener('click', onListClick);
    document.querySelectorAll('.chip').forEach((c) => c.addEventListener('click', () => {
      filter = c.dataset.filter;
      store.savePrefs({ filter });
      renderList();
    }));

    $('file-input').addEventListener('change', (e) => {
      addFiles(e.target.files);
      e.target.value = '';
    });
    // Artifacts block form submission, so the form never submits: the
    // button and the Enter key add the link.
    $('link-form').addEventListener('submit', (e) => e.preventDefault());
    $('link-add').addEventListener('click', () => addLinks($('link-input').value));
    $('link-input').addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.isComposing) return;
      e.preventDefault();
      addLinks($('link-input').value);
    });

    // Files can be dropped anywhere on the page.
    let dragDepth = 0;
    const hasFiles = (e) => e.dataTransfer && [...(e.dataTransfer.types || [])].includes('Files');
    window.addEventListener('dragenter', (e) => {
      if (!hasFiles(e)) return;
      dragDepth++;
      document.body.classList.add('dragging');
    });
    window.addEventListener('dragleave', (e) => {
      if (!hasFiles(e)) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (!dragDepth) document.body.classList.remove('dragging');
    });
    window.addEventListener('dragover', (e) => {
      if (hasFiles(e)) e.preventDefault();
    });
    window.addEventListener('drop', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth = 0;
      document.body.classList.remove('dragging');
      addFiles(e.dataTransfer.files);
    });

    $('mini-toggle').addEventListener('click', togglePlay);
    $('mini-title').addEventListener('click', () => core.showTab('player'));

    document.addEventListener('keydown', (e) => {
      if (core.currentTab() !== 'player' || e.ctrlKey || e.metaKey || e.altKey || core.typingInto(e.target)) return;
      if (e.code === 'Space' && !(e.target.closest && e.target.closest('button, a'))) {
        e.preventDefault();
        togglePlay();
      } else if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && mode === 'media' && !(e.target.closest && e.target.closest('.item'))) {
        e.preventDefault();
        active.currentTime = Math.max(0, active.currentTime + (e.key === 'ArrowRight' ? 5 : -5));
      }
    });

    core.on('songs-changed', refresh);
    core.on('cloud-status', updateStorageNote);
    core.on('tab', (name) => {
      updateMini();
      if (name === 'player') sizeViz();
    });
    if (window.ResizeObserver) new ResizeObserver(sizeViz).observe(viz);
  }

  async function init() {
    const prefs = store.loadPrefs();
    if (Number.isFinite(prefs.volume)) volume = Math.min(1, Math.max(0, prefs.volume));
    if (typeof prefs.shuffle === 'boolean') shuffle = prefs.shuffle;
    if (['off', 'all', 'one'].includes(prefs.repeat)) repeat = prefs.repeat;
    if (EMPTY_TEXT[prefs.filter]) filter = prefs.filter;
    $('volume').value = Math.round(volume * 100);
    applyVolume();
    wire();
    await refresh();
    uploadsKept = await store.isPersistent();
    updateStorageNote();
    drawViz();
  }

  // Says where things are kept, which differs inside an artifact.
  function updateStorageNote() {
    const uploads = uploadsKept
      ? 'Uploads and links are saved in this browser, on this device.'
      : 'This browser window can\'t save uploads (private browsing?), so they\'ll be gone when you close it.';
    if (!core.EMBEDDED) {
      $('storage-note').textContent = uploads;
      return;
    }
    const { state, note } = store.cloudStatus();
    let songs = 'Songs you save stay in this browser.';
    if (state === 'on') {
      songs = 'Songs you save in the Studio are kept in your Claude account, private to you.';
      if (note === 'full') songs += ' Your account\'s space for this page is full, so delete a song to save more.';
      if (note === 'offline') songs += ' Some changes haven\'t reached it yet.';
    } else if (state === 'connecting') {
      songs = note === 'slow' ? 'Can\'t reach your Claude account yet, so songs you save stay in this browser for now.' : 'Connecting to your Claude account…';
    } else if (note === 'readonly') {
      songs = 'You can\'t save to this page\'s storage, so songs you save stay in this browser.';
    }
    $('storage-note').textContent = songs + ' ' + uploads;
    $('foot-note').textContent = state === 'on'
      ? 'Saved songs go to your Claude account, private to you. Uploaded files stay in this browser.'
      : 'Everything you make and add stays in this browser.';
  }

  // Plays a saved Studio song straight from storage, so a song saved a
  // moment ago plays as it is now, not as the library last listed it.
  function playSongById(id) {
    const s = store.getSong(id);
    if (s) play(songEntry(s));
  }

  Object.assign(exports, { init, pause, playSongById, refresh });
})((window.TuneLab = window.TuneLab || {}).player = {});
