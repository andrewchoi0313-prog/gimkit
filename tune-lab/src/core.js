// Shared pieces for the Studio and the Player: one audio context, the
// Studio's mixer, a tiny event bus, tabs, generated cover art, dialogs,
// and saving files.
(function (exports) {
  'use strict';

  const M = window.TuneLab.music;
  // True inside a Claude artifact, which runs in a sandboxed frame: no
  // pop-ups or <a download>, no other sites' players, and capabilities
  // (file downloads, private storage) through window.claude.use.
  const EMBEDDED = !!(window.claude && typeof window.claude.use === 'function');
  document.documentElement.classList.toggle('embedded', EMBEDDED);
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

  // ---- Files ----------------------------------------------------------------

  const scripts = new Map();

  // Loads a script once; resolves when it has run.
  function loadScript(src) {
    if (!scripts.has(src)) {
      scripts.set(src, new Promise((resolve, reject) => {
        const el = document.createElement('script');
        el.src = src;
        el.async = true;
        el.onload = () => resolve();
        el.onerror = () => {
          scripts.delete(src);
          el.remove();
          reject(new Error('Couldn\'t load ' + src));
        };
        document.head.appendChild(el);
      }));
    }
    return scripts.get(src);
  }

  let downloadsReady = null;

  // The artifact's downloads capability, or null where files can't be saved.
  function downloads() {
    if (!EMBEDDED) return Promise.resolve(null);
    if (!downloadsReady) downloadsReady = Promise.resolve().then(() => window.claude.use('downloads')).catch(() => null);
    return downloadsReady;
  }

  // The format Studio songs are saved in. Artifacts can't save WAV files.
  function audioFormat() {
    return EMBEDDED ? 'mp3' : 'wav';
  }

  function renderAudio(song) {
    return EMBEDDED ? window.TuneLab.synth.renderMp3(song) : window.TuneLab.synth.renderWav(song);
  }

  const SAVE_ERRORS = {
    declined: 'Download cancelled.',
    rate_limited: 'Another download is waiting for an answer. Try again in a moment.',
    rejected_extension: 'This kind of file can\'t be downloaded here.',
    extension_not_enabled: 'This kind of file can\'t be downloaded here.',
    too_large: 'That file is too big to download here.',
    host_unavailable: 'This app can\'t save files. Open Tune Lab in a web browser to download it.',
  };

  // Offers a file to the person. Resolves to null when it was saved, or to
  // a sentence saying why it wasn't.
  async function saveFile(blob, filename) {
    if (!EMBEDDED) {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      return null;
    }
    const dl = await downloads();
    if (!dl) return 'Downloads aren\'t available here.';
    try {
      await dl.save({ filename, data: blob });
      return null;
    } catch (err) {
      return SAVE_ERRORS[err && err.code] || 'Downloads aren\'t available here.';
    }
  }

  // Copies text; call from a click. Resolves true when it worked.
  function copyText(text) {
    if (!navigator.clipboard || !window.isSecureContext) return Promise.resolve(false);
    return navigator.clipboard.writeText(text).then(() => true, () => false);
  }

  // ---- Dialogs ----------------------------------------------------------------

  let closeAsk = null;

  // An in-page stand-in for confirm() and prompt(), which artifacts block.
  // opts: { title, text, ok, cancel (false hides it), danger,
  //         input: { value, label, placeholder, maxLength, readOnly },
  //         check(value) -> error text or '' }
  // Resolves to true (or the typed text, with input) or null when cancelled.
  function ask(opts) {
    const $ = (id) => document.getElementById(id);
    const dlg = $('ask');
    const input = $('ask-input');
    const ok = $('ask-ok');
    const cancel = $('ask-cancel');
    const error = $('ask-error');
    if (closeAsk) closeAsk(null);
    return new Promise((resolve) => {
      const back = document.activeElement;
      $('ask-title').textContent = opts.title || '';
      $('ask-text').textContent = opts.text || '';
      $('ask-text').hidden = !opts.text;
      $('ask-field').hidden = !opts.input;
      const field = opts.input || {};
      input.value = field.value || '';
      input.placeholder = field.placeholder || '';
      input.readOnly = !!field.readOnly;
      input.maxLength = field.maxLength || 2000;
      $('ask-label').textContent = field.label || opts.title || '';
      ok.textContent = opts.ok || 'OK';
      ok.classList.toggle('danger', !!opts.danger);
      cancel.textContent = opts.cancel || 'Cancel';
      cancel.hidden = opts.cancel === false;
      error.hidden = true;

      const finish = (value) => {
        closeAsk = null;
        ok.onclick = cancel.onclick = dlg.onkeydown = dlg.oncancel = dlg.onclick = null;
        if (dlg.open) {
          if (dlg.close) dlg.close();
          else dlg.removeAttribute('open');
        }
        document.body.classList.remove('asking');
        if (back && back.focus && document.contains(back)) back.focus({ preventScroll: true });
        resolve(value);
      };
      const accept = () => {
        if (!opts.input) return finish(true);
        const problem = opts.check ? opts.check(input.value) : '';
        if (problem) {
          error.textContent = problem;
          error.hidden = false;
          input.focus();
          return;
        }
        finish(input.value);
      };
      closeAsk = finish;
      ok.onclick = accept;
      cancel.onclick = () => finish(null);
      dlg.oncancel = (e) => {
        e.preventDefault();
        finish(null);
      };
      dlg.onclick = (e) => {
        if (e.target === dlg) finish(null); // the backdrop
      };
      dlg.onkeydown = (e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          finish(null);
        } else if (e.key === 'Enter' && e.target === input) {
          e.preventDefault();
          accept();
        }
      };
      if (dlg.showModal) {
        dlg.showModal();
      } else {
        dlg.classList.add('fallback');
        dlg.setAttribute('open', '');
      }
      document.body.classList.add('asking');
      if (opts.input) {
        input.focus();
        input.select();
      } else {
        (cancel.hidden ? ok : opts.danger ? cancel : ok).focus();
      }
    });
  }

  function safeFileName(name) {
    return (name || 'song').replace(/[\\/:*?"<>|]+/g, '').trim() || 'song';
  }

  Object.assign(exports, {
    EMBEDDED,
    audio,
    studioMixer,
    on,
    emit,
    showTab,
    currentTab,
    typingInto,
    songArt,
    recordArt,
    loadScript,
    downloads,
    audioFormat,
    renderAudio,
    saveFile,
    copyText,
    ask,
    safeFileName,
  });
})((window.TuneLab = window.TuneLab || {}).core = {});
