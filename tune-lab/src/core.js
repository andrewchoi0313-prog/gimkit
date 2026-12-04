// Shared pieces for the Studio and the Player: one audio context, the
// Studio's mixer, a tiny event bus, tabs, and generated cover art.
(function (exports) {
  'use strict';

  const M = window.TuneLab.music;
  let ctx = null;
  let mixer = null;
  const listeners = {};

  // The audio context, created on first use. Browsers only allow sound to
  // start after a click or key press, so call this from one.
  function audio() {
    if (!ctx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      ctx = new Ctx({ latencyHint: 'interactive' });
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    return ctx;
  }

  function studioMixer() {
    if (!mixer) mixer = window.TuneLab.synth.createMixer(audio(), audio().destination);
    return mixer;
  }

  function on(name, fn) {
    (listeners[name] = listeners[name] || []).push(fn);
  }

  function emit(name, data) {
    for (const fn of listeners[name] || []) fn(data);
  }

  // ---- Tabs ---------------------------------------------------------------

  let tab = 'studio';

  function showTab(name) {
    tab = name;
    for (const t of ['studio', 'player']) {
      const btn = document.getElementById('tab-' + t);
      btn.setAttribute('aria-selected', String(t === name));
      btn.tabIndex = t === name ? 0 : -1;
      document.getElementById(t).hidden = t !== name;
    }
    document.body.dataset.tab = name;
    window.TuneLab.store.savePrefs({ tab: name });
    emit('tab', name);
  }

  function currentTab() {
    return tab;
  }

  // True when a key press belongs to a text field or menu, not a shortcut.
  function typingInto(target) {
    if (!target || !target.closest) return false;
    return !!target.closest('input, select, textarea, [contenteditable="true"]');
  }

  // ---- Cover art ----------------------------------------------------------

  const artCache = new Map();

  function hash(text) {
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
    return h >>> 0;
  }

  function canvas(size) {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    return c;
  }

  // A Studio song's cover is its own pattern: every lit pad, drawn as a grid.
  function songArt(song) {
    const key = 'song:' + M.encodeSong(song);
    if (artCache.has(key)) return artCache.get(key);
    const size = 240;
    const c = canvas(size);
    const g = c.getContext('2d');
    g.fillStyle = '#2b36e8';
    g.fillRect(0, 0, size, size);
    const melodyRows = M.rowCount(song.scale, M.PITCHED.melody.octaves);
    const bassRows = M.rowCount(song.scale, M.PITCHED.bass.octaves);
    const lanes = [];
    for (let r = melodyRows - 1; r >= 0; r--) lanes.push({ row: song.melody.grid[r], color: '#ffffff' });
    for (let r = bassRows - 1; r >= 0; r--) lanes.push({ row: song.bass.grid[r], color: '#3ee0a1' });
    for (const d of M.DRUMS) lanes.push({ row: song.drums.grid[d.id], color: '#ff5b3a' });
    const pad = 16;
    const cw = (size - pad * 2) / song.steps;
    const ch = (size - pad * 2) / lanes.length;
    lanes.forEach((lane, y) => {
      for (let s = 0; s < song.steps; s++) {
        g.fillStyle = lane.row[s] ? lane.color : 'rgba(255,255,255,0.09)';
        g.fillRect(pad + s * cw + 1, pad + y * ch + 1, Math.max(1, cw - 2), Math.max(1, ch - 2));
      }
    });
    const url = c.toDataURL('image/png');
    artCache.set(key, url);
    return url;
  }

  // Uploads and links without artwork get a record sleeve in a colour
  // picked from their title.
  function recordArt(title) {
    const key = 'rec:' + title;
    if (artCache.has(key)) return artCache.get(key);
    const size = 240;
    const c = canvas(size);
    const g = c.getContext('2d');
    const hue = hash(title) % 360;
    g.fillStyle = 'hsl(' + hue + ' 78% 56%)';
    g.fillRect(0, 0, size, size);
    g.fillStyle = 'hsl(' + ((hue + 40) % 360) + ' 80% 45%)';
    g.fillRect(0, size * 0.62, size, size * 0.38);
    const cx = size * 0.58;
    const cy = size * 0.5;
    g.fillStyle = '#121212';
    g.beginPath();
    g.arc(cx, cy, size * 0.36, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = 'rgba(255,255,255,0.08)';
    g.lineWidth = 1;
    for (let r = size * 0.15; r < size * 0.35; r += 5) {
      g.beginPath();
      g.arc(cx, cy, r, 0, Math.PI * 2);
      g.stroke();
    }
    g.fillStyle = 'hsl(' + ((hue + 180) % 360) + ' 85% 62%)';
    g.beginPath();
    g.arc(cx, cy, size * 0.12, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#121212';
    g.beginPath();
    g.arc(cx, cy, size * 0.015, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#ffffff';
    g.font = '700 ' + Math.round(size * 0.3) + 'px Unbounded, system-ui, sans-serif';
    g.textBaseline = 'top';
    const letter = (title.trim()[0] || '♪').toUpperCase();
    g.fillText(letter, size * 0.07, size * 0.06);
    const url = c.toDataURL('image/png');
    artCache.set(key, url);
    return url;
  }

  function download(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  function safeFileName(name) {
    return (name || 'song').replace(/[\\/:*?"<>|]+/g, '').trim() || 'song';
  }

  Object.assign(exports, {
    audio,
    studioMixer,
    on,
    emit,
    showTab,
    currentTab,
    typingInto,
    songArt,
    recordArt,
    download,
    safeFileName,
  });
})((window.TuneLab = window.TuneLab || {}).core = {});
