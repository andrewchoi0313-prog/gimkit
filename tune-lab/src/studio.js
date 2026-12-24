// Studio: the step sequencer, the piano keyboard, undo, and saving songs.
(function (exports) {
  'use strict';

  const T = window.TuneLab;
  const M = T.music;
  const S = T.synth;
  const store = T.store;
  const core = T.core;
  const $ = (id) => document.getElementById(id);

  const LOOKAHEAD = 0.12; // seconds of notes scheduled ahead while visible
  const HIDDEN_LOOKAHEAD = 1.5; // background tabs run timers about once a second

  let song = M.createSong();
  let savedId = null; // id of the stored copy, when there is one
  let dirty = false;
  const undoStack = [];
  const redoStack = [];
  let lastSnapKey = null;
  let lastSnapTime = 0;
  let draftTimer = 0;
  let stateTimer = 0;
  let touched = false; // edited or opened something since the page loaded
  let keepDraft = true; // false while the song is the untouched starter song

  // Playback
  let playing = false;
  let timer = 0;
  let raf = 0;
  let nextStep = 0;
  let nextStepTime = 0;
  const scheduled = []; // { step, time }, oldest first
  let shownStep = -1;

  // Grids: track -> { el, keys: row key per visual row, cells: [y][step], cols: [step] }
  const grids = {};
  let layoutKey = '';
  let paint = null;
  let skipClick = false;

  // Keyboard
  let recording = false;
  const live = new Map(); // source -> { midi, voice }
  const pianoKeys = new Map(); // midi -> element
  let pianoKey = '';

  const LOWER_ROW = ['KeyZ', 'KeyS', 'KeyX', 'KeyD', 'KeyC', 'KeyV', 'KeyG', 'KeyB', 'KeyH', 'KeyN', 'KeyJ', 'KeyM', 'Comma', 'KeyL', 'Period', 'Semicolon', 'Slash'];
  const UPPER_ROW = ['KeyQ', 'Digit2', 'KeyW', 'Digit3', 'KeyE', 'KeyR', 'Digit5', 'KeyT', 'Digit6', 'KeyY', 'Digit7', 'KeyU', 'KeyI'];
  const CODE_OFFSET = new Map();
  LOWER_ROW.forEach((code, i) => CODE_OFFSET.set(code, i));
  UPPER_ROW.forEach((code, i) => CODE_OFFSET.set(code, 12 + i));
  const OFFSET_LABEL = [];
  LOWER_ROW.slice(0, 12).forEach((code, i) => { OFFSET_LABEL[i] = codeLabel(code); });
  UPPER_ROW.forEach((code, i) => { OFFSET_LABEL[12 + i] = codeLabel(code); });

  function codeLabel(code) {
    return { Comma: ',', Period: '.', Semicolon: ';', Slash: '/' }[code] || code.replace(/^Key|^Digit/, '');
  }

  // ---- Small helpers ------------------------------------------------------

  function option(value, text) {
    const o = document.createElement('option');
    o.value = String(value);
    o.textContent = text;
    return o;
  }

  function fillSelect(sel, items) {
    sel.replaceChildren(...items.map(([v, t]) => option(v, t)));
  }

  function pct(v) {
    return Math.round(v * 100);
  }

  function showState(text, sticky) {
    const el = $('save-state');
    el.textContent = text;
    clearTimeout(stateTimer);
    if (!sticky) stateTimer = setTimeout(updateSaveState, 2600);
  }

  function updateSaveState() {
    $('save-state').textContent = dirty ? 'Unsaved changes' : savedId ? 'Saved' : '';
    $('save-state').classList.toggle('is-dirty', dirty);
  }

  // ---- Undo and edits -----------------------------------------------------

  // Records the song before a change. Repeated changes with the same key
  // within a moment (dragging a slider, typing a name) share one undo step.
  function snapshot(key) {
    const now = Date.now();
    if (key && key === lastSnapKey && now - lastSnapTime < 1200) {
      lastSnapTime = now;
      return;
    }
    undoStack.push(JSON.stringify(song));
    if (undoStack.length > 100) undoStack.shift();
    redoStack.length = 0;
    lastSnapKey = key || null;
    lastSnapTime = now;
    updateUndoButtons();
  }

  function updateUndoButtons() {
    $('undo-btn').disabled = !undoStack.length;
    $('redo-btn').disabled = !redoStack.length;
  }

  function afterEdit() {
    dirty = true;
    touched = true;
    keepDraft = true;
    updateSaveState();
    queueDraft();
    if (playing) core.studioMixer().apply(song);
  }

  function edit(key, fn) {
    snapshot(key);
    fn(song);
    afterEdit();
    render();
  }

  function restore(json) {
    song = M.normalizeSong(JSON.parse(json));
    lastSnapKey = null;
    afterEdit();
    render(true);
    updateUndoButtons();
  }

  function undo() {
    if (!undoStack.length) return;
    redoStack.push(JSON.stringify(song));
    restore(undoStack.pop());
  }

  function redo() {
    if (!redoStack.length) return;
    undoStack.push(JSON.stringify(song));
    restore(redoStack.pop());
  }

  function queueDraft() {
    clearTimeout(draftTimer);
    draftTimer = setTimeout(saveDraftNow, 400);
  }

  function saveDraftNow() {
    clearTimeout(draftTimer);
    if (keepDraft) store.saveDraft({ song, savedId, dirty });
  }

  // ---- Rendering ----------------------------------------------------------

  function render(forceGrids) {
    $('bpm').value = song.bpm;
    $('swing').value = pct(song.swing);
    $('swing-out').textContent = pct(song.swing) + '%';
    $('steps').value = String(song.steps);
    $('key').value = String(song.key);
    $('scale').value = song.scale;
    $('reverb').value = pct(song.reverb);
    $('reverb-out').textContent = pct(song.reverb) + '%';
    $('loops').value = String(song.loops);
    if (document.activeElement !== $('song-name')) $('song-name').value = song.name;

    for (const track of ['drums', 'melody', 'bass']) {
      const part = song[track];
      document.querySelector('[data-volume="' + track + '"]').value = pct(part.volume);
      const mute = document.querySelector('[data-mute="' + track + '"]');
      mute.setAttribute('aria-pressed', String(part.mute));
      $('track-' + track).classList.toggle('muted', part.mute);
    }
    for (const track of ['melody', 'bass']) {
      $(track + '-instrument').value = song[track].instrument;
      $(track + '-length').value = String(song[track].length);
      $(track + '-octave').textContent = M.noteName(M.midiForRow(song.key, song.scale, song[track].octave, 0));
      document.querySelector('[data-octave="' + track + '"][data-dir="-1"]').disabled = song[track].octave <= M.PITCHED[track].minOctave;
      document.querySelector('[data-octave="' + track + '"][data-dir="1"]').disabled = song[track].octave >= M.PITCHED[track].maxOctave;
    }
    $('melody-echo').value = pct(song.melody.echo);
    $('keys-sound').textContent = M.INSTRUMENTS.melody.find((i) => i.id === song.melody.instrument).name;

    const key = [song.steps, song.key, song.scale, song.melody.octave, song.bass.octave].join('|');
    if (forceGrids || key !== layoutKey) {
      layoutKey = key;
      for (const track of ['drums', 'melody', 'bass']) buildGrid(track);
      shownStep = -1;
    } else {
      paintCells();
    }
    buildPiano();
    updateUndoButtons();
    updateSaveState();
  }

  function rowsFor(track) {
    if (track === 'drums') return M.DRUMS.map((d) => ({ key: d.id, label: d.name, short: d.short }));
    return M.trackRows(song, track).reverse().map((r) => ({ key: r.row, label: r.name, root: r.root, black: r.black }));
  }

  function rowData(track, key) {
    return track === 'drums' ? song.drums.grid[key] : song[track].grid[key];
  }

  function buildGrid(track) {
    const el = $('grid-' + track);
    const rows = rowsFor(track);
    const focusedStep = document.activeElement && el.contains(document.activeElement) ? document.activeElement.dataset : null;
    el.style.setProperty('--steps', song.steps);
    el.setAttribute('role', 'group');
    const cols = Array.from({ length: song.steps }, () => []);
    const cells = [];
    const frag = document.createDocumentFragment();

    const ruler = document.createElement('div');
    ruler.className = 'row ruler';
    ruler.setAttribute('aria-hidden', 'true');
    ruler.appendChild(document.createElement('span'));
    for (let s = 0; s < song.steps; s++) {
      const tick = document.createElement('span');
      tick.className = 'tick' + (s % 4 === 0 ? ' beat' : '');
      if (s % 4 === 0) tick.textContent = String(s / 4 + 1);
      ruler.appendChild(tick);
      cols[s].push(tick);
    }
    frag.appendChild(ruler);

    rows.forEach((r, y) => {
      const rowEl = document.createElement('div');
      rowEl.className = 'row' + (r.root ? ' root' : '') + (r.black ? ' black' : '');
      const label = document.createElement('button');
      label.type = 'button';
      label.className = 'label';
      label.tabIndex = -1;
      label.dataset.y = y;
      label.textContent = r.label;
      if (r.short && r.short !== r.label) label.dataset.short = r.short;
      label.title = 'Hear ' + r.label;
      rowEl.appendChild(label);
      const data = rowData(track, r.key);
      cells[y] = [];
      for (let s = 0; s < song.steps; s++) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'cell' + (Math.floor(s / 4) % 2 ? ' alt' : '') + (data[s] ? ' on' : '');
        b.tabIndex = -1;
        b.dataset.y = y;
        b.dataset.s = s;
        b.setAttribute('aria-pressed', String(!!data[s]));
        b.setAttribute('aria-label', r.label + ', step ' + (s + 1));
        rowEl.appendChild(b);
        cells[y][s] = b;
        cols[s].push(b);
      }
      frag.appendChild(rowEl);
    });

    el.replaceChildren(frag);
    grids[track] = { el, keys: rows.map((r) => r.key), cells, cols };
    const fy = focusedStep ? Math.min(Number(focusedStep.y) || 0, rows.length - 1) : 0;
    const fs = focusedStep ? Math.min(Number(focusedStep.s) || 0, song.steps - 1) : 0;
    cells[fy][fs].tabIndex = 0;
    if (focusedStep) cells[fy][fs].focus({ preventScroll: true });
  }

  function paintCells() {
    for (const track of ['drums', 'melody', 'bass']) {
      const g = grids[track];
      if (!g) continue;
      g.keys.forEach((key, y) => {
        const data = rowData(track, key);
        g.cells[y].forEach((cell, s) => {
          const on = !!data[s];
          if (cell.classList.contains('on') !== on) {
            cell.classList.toggle('on', on);
            cell.setAttribute('aria-pressed', String(on));
          }
        });
      });
    }
  }

  function setCell(track, y, s, value) {
    const g = grids[track];
    const data = rowData(track, g.keys[y]);
    if (data[s] === value) return false;
    data[s] = value;
    const cell = g.cells[y][s];
    cell.classList.toggle('on', !!value);
    cell.setAttribute('aria-pressed', String(!!value));
    return true;
  }

  function preview(track, y) {
    const ctx = core.audio();
    const mix = core.studioMixer();
    if (!playing) mix.apply(song);
    const t = ctx.currentTime + 0.01;
    const key = grids[track].keys[y];
    if (track === 'drums') {
      S.playDrum(ctx, mix.tracks.drums, key, t);
    } else {
      const part = song[track];
      const midi = M.midiForRow(song.key, song.scale, part.octave, key);
      const length = Math.max(0.25, M.stepDuration(song.bpm) * part.length);
      S.startVoice(ctx, mix.tracks[track === 'melody' ? 'keys' : 'bass'], part.instrument, M.midiToFreq(midi), t).release(t + length);
    }
  }

  function toggleCell(track, cell) {
    const y = Number(cell.dataset.y);
    const s = Number(cell.dataset.s);
    snapshot();
    const value = rowData(track, grids[track].keys[y])[s] ? 0 : 1;
    setCell(track, y, s, value);
    if (value && !playing) preview(track, y);
    afterEdit();
    return value;
  }

  function focusCell(track, y, s) {
    const g = grids[track];
    const yy = Math.max(0, Math.min(g.cells.length - 1, y));
    const ss = Math.max(0, Math.min(song.steps - 1, s));
    for (const row of g.cells) for (const c of row) if (c.tabIndex === 0) c.tabIndex = -1;
    const cell = g.cells[yy][ss];
    cell.tabIndex = 0;
    cell.focus();
  }

  function wireGrid(track) {
    const el = $('grid-' + track);

    // Mouse and pen: press and drag to paint. Touch: tap to toggle, so the
    // grid can still scroll sideways under a finger.
    el.addEventListener('pointerdown', (e) => {
      const cell = e.target.closest('.cell');
      if (!cell || e.pointerType === 'touch' || e.button !== 0) return;
      e.preventDefault();
      focusCell(track, Number(cell.dataset.y), Number(cell.dataset.s));
      const value = toggleCell(track, cell);
      paint = { track, value, pointerId: e.pointerId, last: cell };
      skipClick = true;
    });
    el.addEventListener('pointermove', (e) => {
      if (!paint || paint.track !== track || e.pointerId !== paint.pointerId) return;
      const target = document.elementFromPoint(e.clientX, e.clientY);
      const cell = target && target.closest('.cell');
      if (!cell || cell === paint.last || !el.contains(cell)) return;
      paint.last = cell;
      setCell(track, Number(cell.dataset.y), Number(cell.dataset.s), paint.value);
    });
    el.addEventListener('click', (e) => {
      const label = e.target.closest('.label');
      if (label) return preview(track, Number(label.dataset.y));
      const cell = e.target.closest('.cell');
      if (!cell) return;
      if (skipClick) {
        skipClick = false;
        return;
      }
      toggleCell(track, cell);
    });
    el.addEventListener('keydown', (e) => {
      const cell = e.target.closest('.cell');
      if (!cell) return;
      let y = Number(cell.dataset.y);
      let s = Number(cell.dataset.s);
      if (e.key === 'ArrowRight') s++;
      else if (e.key === 'ArrowLeft') s--;
      else if (e.key === 'ArrowUp') y--;
      else if (e.key === 'ArrowDown') y++;
      else if (e.key === 'Home') s = 0;
      else if (e.key === 'End') s = song.steps - 1;
      else return;
      e.preventDefault();
      focusCell(track, y, s);
    });
  }

  function endPaint() {
    if (!paint) return;
    paint = null;
    afterEdit();
  }

  // ---- Piano ---------------------------------------------------------------

  function pianoBase() {
    return 12 * (song.melody.octave + 1);
  }

  function buildPiano() {
    const key = [song.melody.octave, song.key, song.scale].join('|');
    if (key === pianoKey) return;
    pianoKey = key;
    const el = $('piano');
    const base = pianoBase();
    const scale = new Set(M.SCALES[song.scale].steps.map((s) => (s + song.key) % 12));
    const whites = [];
    const blacks = [];
    for (let i = 0; i <= 24; i++) {
      const midi = base + i;
      const black = M.isBlackKey(midi);
      const k = document.createElement('button');
      k.type = 'button';
      k.tabIndex = -1;
      k.className = 'pkey ' + (black ? 'black' : 'white') + (scale.has(midi % 12) ? ' in-scale' : '') + ((midi - song.key) % 12 === 0 ? ' root' : '');
      k.dataset.midi = midi;
      k.setAttribute('aria-label', M.noteName(midi));
      const hint = document.createElement('span');
      hint.className = 'hint';
      hint.textContent = OFFSET_LABEL[i] || '';
      k.appendChild(hint);
      if (!black && midi % 12 === 0) {
        const name = document.createElement('span');
        name.className = 'name';
        name.textContent = M.noteName(midi);
        k.appendChild(name);
      }
      if (black) {
        k.style.setProperty('--at', whites.length);
        blacks.push(k);
      } else {
        whites.push(k);
      }
    }
    el.style.setProperty('--whites', whites.length);
    el.replaceChildren(...whites, ...blacks);
    pianoKeys.clear();
    for (const k of [...whites, ...blacks]) pianoKeys.set(Number(k.dataset.midi), k);
    for (const { midi } of live.values()) markKey(midi, true);
  }

  function markKey(midi, down) {
    const k = pianoKeys.get(midi);
    if (k) k.classList.toggle('down', down);
  }

  function noteOn(midi, source) {
    noteOff(source);
    const ctx = core.audio();
    const mix = core.studioMixer();
    if (!playing) mix.apply(song);
    const voice = S.startVoice(ctx, mix.tracks.keys, song.melody.instrument, M.midiToFreq(midi), ctx.currentTime + 0.005);
    live.set(source, { midi, voice });
    markKey(midi, true);
    recordNote(midi);
  }

  function noteOff(source) {
    const entry = live.get(source);
    if (!entry) return;
    live.delete(source);
    entry.voice.release(core.audio().currentTime);
    if (![...live.values()].some((e) => e.midi === entry.midi)) markKey(entry.midi, false);
  }

  function releaseAll() {
    for (const source of [...live.keys()]) noteOff(source);
  }

  function wirePiano() {
    const el = $('piano');
    const keyAt = (e) => {
      const t = document.elementFromPoint(e.clientX, e.clientY);
      const k = t && t.closest('.pkey');
      return k && el.contains(k) ? Number(k.dataset.midi) : null;
    };
    el.addEventListener('pointerdown', (e) => {
      const k = e.target.closest('.pkey');
      if (!k) return;
      e.preventDefault();
      try {
        el.setPointerCapture(e.pointerId);
      } catch (err) {
        // capture is optional
      }
      noteOn(Number(k.dataset.midi), 'p' + e.pointerId);
    });
    el.addEventListener('pointermove', (e) => {
      const entry = live.get('p' + e.pointerId);
      if (!entry) return;
      const midi = keyAt(e);
      if (midi != null && midi !== entry.midi) noteOn(midi, 'p' + e.pointerId);
    });
    const up = (e) => noteOff('p' + e.pointerId);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('lostpointercapture', up);
  }

  function recordNote(midi) {
    if (!recording || !playing || !scheduled.length) return;
    const ctx = core.audio();
    const heard = ctx.currentTime - (ctx.outputLatency || ctx.baseLatency || 0);
    let best = scheduled[0];
    for (const e of scheduled) if (Math.abs(e.time - heard) < Math.abs(best.time - heard)) best = e;
    const rows = M.trackRows(song, 'melody');
    const row = M.nearestRow(rows, midi);
    if (row < 0 || best.step >= song.steps) return;
    snapshot('record');
    const y = rows.length - 1 - row;
    setCell('melody', y, best.step, 1);
    afterEdit();
  }

  function setRecording(on) {
    recording = on;
    $('rec-btn').setAttribute('aria-pressed', String(on));
    $('rec-hint').hidden = !on;
  }

  // ---- Transport ----------------------------------------------------------

  function tick() {
    const ctx = core.audio();
    const mix = core.studioMixer();
    const ahead = document.hidden ? HIDDEN_LOOKAHEAD : LOOKAHEAD;
    // After a long stall, skip ahead instead of playing a burst of notes.
    if (nextStepTime < ctx.currentTime - 0.25) nextStepTime = ctx.currentTime + 0.02;
    while (nextStepTime < ctx.currentTime + ahead) {
      if (nextStep >= song.steps) nextStep = 0;
      const t = nextStepTime + M.swingOffset(nextStep, song.bpm, song.swing);
      S.scheduleStep(ctx, mix, song, nextStep, t);
      scheduled.push({ step: nextStep, time: t });
      nextStepTime += M.stepDuration(song.bpm);
      nextStep = (nextStep + 1) % song.steps;
    }
    while (scheduled.length > 80) scheduled.shift();
  }

  function draw() {
    const now = core.audio().currentTime;
    let step = -1;
    for (const e of scheduled) {
      if (e.time <= now) step = e.step;
      else break;
    }
    if (step !== shownStep) showStep(step);
    raf = requestAnimationFrame(draw);
  }

  function showStep(step) {
    for (const track of ['drums', 'melody', 'bass']) {
      const g = grids[track];
      if (!g) continue;
      if (shownStep >= 0 && g.cols[shownStep]) for (const c of g.cols[shownStep]) c.classList.remove('now');
      if (step >= 0 && g.cols[step]) for (const c of g.cols[step]) c.classList.add('now');
    }
    shownStep = step;
  }

  function start() {
    if (playing) return;
    const ctx = core.audio();
    core.studioMixer().apply(song);
    if (T.player) T.player.pause();
    playing = true;
    nextStep = 0;
    nextStepTime = ctx.currentTime + 0.08;
    scheduled.length = 0;
    tick();
    timer = setInterval(tick, 25);
    raf = requestAnimationFrame(draw);
    updatePlayButton();
  }

  function stop() {
    if (!playing) return;
    playing = false;
    clearInterval(timer);
    cancelAnimationFrame(raf);
    showStep(-1);
    scheduled.length = 0;
    updatePlayButton();
  }

  function updatePlayButton() {
    const btn = $('play-btn');
    btn.classList.toggle('is-playing', playing);
    btn.setAttribute('aria-label', playing ? 'Stop' : 'Play');
    document.body.classList.toggle('studio-playing', playing);
  }

  // ---- Songs --------------------------------------------------------------

  function fillPicker() {
    const sel = $('song-picker');
    const first = option('', 'Open a song…');
    first.disabled = true;
    const demos = document.createElement('optgroup');
    demos.label = 'Demos';
    T.demos.DEMOS.forEach((d, i) => demos.appendChild(option('demo:' + i, d.name)));
    const items = [first, option('new', 'New empty song'), option('code', 'Paste a song code…'), demos];
    const songs = store.loadSongs();
    if (songs.length) {
      const mine = document.createElement('optgroup');
      mine.label = 'My songs';
      for (const s of songs) mine.appendChild(option('song:' + s.id, s.name));
      items.push(mine);
    }
    sel.replaceChildren(...items);
    sel.value = '';
  }

  async function confirmDiscard() {
    if (!dirty) return true;
    return !!(await core.ask({
      title: 'Open another song?',
      text: '“' + song.name + '” has changes you haven\'t saved. They\'ll be lost.',
      ok: 'Open anyway',
      cancel: 'Keep editing',
      danger: true,
    }));
  }

  // quiet: don't store it as the draft (the starter song on a first visit
  // isn't work worth keeping, and mustn't replace work from another device).
  function loadSong(raw, id, isDirty, quiet) {
    song = M.normalizeSong(raw);
    delete song.id;
    delete song.savedAt;
    savedId = id || null;
    dirty = !!isDirty;
    undoStack.length = 0;
    redoStack.length = 0;
    lastSnapKey = null;
    render(true);
    keepDraft = !quiet;
    if (quiet) clearTimeout(draftTimer);
    else saveDraftNow();
    if (playing) core.studioMixer().apply(song);
  }

  async function openSong(id) {
    const stored = store.getSong(id);
    if (!stored) return false;
    if (savedId === id && !dirty) return true;
    if (!(await confirmDiscard())) return false;
    loadSong(stored, id, false);
    touched = true;
    return true;
  }

  async function openDemo(index) {
    if (!T.demos.DEMOS[index] || !(await confirmDiscard())) return false;
    loadSong(T.demos.DEMOS[index], null, false);
    touched = true;
    return true;
  }

  // Asks for a song code (or a share link) and opens the song in it.
  async function openCode() {
    const text = await core.ask({
      title: 'Open a song code',
      text: 'Paste a song code someone sent you' + (core.EMBEDDED ? '.' : ', or a Tune Lab song link.'),
      ok: 'Open',
      input: { label: 'Song code', placeholder: 'Paste it here' },
      check: (v) => (!v.trim() ? 'Paste a code first.' : M.songFromText(v) ? '' : 'That isn\'t a Tune Lab song code. Check that you copied all of it.'),
    });
    if (text == null) return false;
    return openShared({ song: M.songFromText(text) });
  }

  function save() {
    song.name = (song.name || '').trim() || 'Untitled song';
    $('song-name').value = song.name;
    try {
      const stored = store.saveSong(Object.assign(M.cloneSong(song), { id: savedId || undefined }));
      savedId = stored.id;
      dirty = false;
      keepDraft = true;
      saveDraftNow();
      fillPicker();
      showState('Saved to your library');
      core.emit('songs-changed');
      return stored;
    } catch (err) {
      showState(err.message || 'Couldn\'t save.', true);
      return null;
    }
  }

  async function exportAudio() {
    const btn = $('export-btn');
    const kind = core.audioFormat().toUpperCase();
    btn.disabled = true;
    showState('Making the ' + kind + ' file…', true);
    let blob;
    try {
      blob = await core.renderAudio(M.cloneSong(song));
    } catch (err) {
      btn.disabled = false;
      showState('Couldn\'t make the ' + kind + ' file in this browser.');
      return;
    }
    showState(core.EMBEDDED ? 'Your ' + kind + ' is ready. Confirm the download.' : 'Downloading…', true);
    const problem = await core.saveFile(blob, core.safeFileName(song.name) + '.' + core.audioFormat());
    btn.disabled = false;
    showState(problem || kind + ' downloaded');
  }

  // On the web, a link that opens the song. In an artifact, links can't
  // carry a song, so it's a code to paste into "Paste a song code".
  async function share() {
    const code = M.encodeSong(song);
    const text = core.EMBEDDED ? code : location.href.split('#')[0] + '#song=' + code;
    const what = core.EMBEDDED ? 'Code' : 'Link';
    if (await core.copyText(text)) {
      showState(what + ' copied. ' + (core.EMBEDDED ? 'Paste it into “Paste a song code” to open the song.' : 'Anyone with it can open this song.'));
      return;
    }
    await core.ask({
      title: 'Copy this ' + what.toLowerCase(),
      text: core.EMBEDDED ? 'Anyone can open the song by pasting this code into “Paste a song code”.' : 'Anyone with this link can open the song.',
      input: { value: text, readOnly: true, label: what },
      ok: 'Done',
      cancel: false,
    });
  }

  function addToPlayer() {
    const stored = save();
    if (!stored) return;
    stop();
    core.showTab('player');
    T.player.playSongById(stored.id);
  }

  // Reads a share link's song (#song=...) and clears it from the address.
  // Returns null when there is none, or { song } (song is null if damaged).
  function songFromHash() {
    const m = /[#&]song=([^&]+)/.exec(location.hash);
    if (!m) return null;
    try {
      history.replaceState(null, '', location.pathname + location.search);
    } catch (err) {
      // the address keeps the code; that's fine
    }
    return { song: M.decodeSong(m[1]) };
  }

  async function openShared(shared) {
    if (!shared.song) {
      showState('That song link is broken or incomplete.', true);
      return false;
    }
    if (!(await confirmDiscard())) return false;
    loadSong(shared.song, null, true);
    touched = true;
    showState('Opened a shared song. Save it to keep it.', true);
    return true;
  }

  // ---- Wiring ---------------------------------------------------------------

  function wireControls() {
    $('play-btn').addEventListener('click', () => (playing ? stop() : start()));

    $('bpm').addEventListener('change', (e) => edit('bpm', (s) => {
      const v = Math.round(Number(e.target.value));
      s.bpm = Number.isFinite(v) ? Math.min(M.BPM_MAX, Math.max(M.BPM_MIN, v)) : s.bpm;
    }));
    document.querySelectorAll('[data-bpm]').forEach((b) => b.addEventListener('click', () => edit('bpm', (s) => {
      s.bpm = Math.min(M.BPM_MAX, Math.max(M.BPM_MIN, s.bpm + Number(b.dataset.bpm)));
    })));
    $('swing').addEventListener('input', (e) => edit('swing', (s) => { s.swing = e.target.value / 100; }));
    $('reverb').addEventListener('input', (e) => edit('reverb', (s) => { s.reverb = e.target.value / 100; }));
    $('steps').addEventListener('change', (e) => edit(null, (s) => { s.steps = Number(e.target.value); }));
    $('key').addEventListener('change', (e) => edit(null, (s) => { s.key = Number(e.target.value); }));
    $('scale').addEventListener('change', (e) => edit(null, (s) => { s.scale = e.target.value; }));
    $('loops').addEventListener('change', (e) => edit(null, (s) => { s.loops = Number(e.target.value); }));
    $('song-name').addEventListener('input', (e) => edit('name', (s) => { s.name = e.target.value.slice(0, 80); }));
    $('song-name').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') e.target.blur();
    });

    document.querySelectorAll('[data-volume]').forEach((input) => input.addEventListener('input', () => {
      edit('vol-' + input.dataset.volume, (s) => { s[input.dataset.volume].volume = input.value / 100; });
    }));
    document.querySelectorAll('[data-mute]').forEach((b) => b.addEventListener('click', () => {
      edit(null, (s) => { s[b.dataset.mute].mute = !s[b.dataset.mute].mute; });
    }));
    document.querySelectorAll('[data-clear]').forEach((b) => b.addEventListener('click', () => {
      const track = b.dataset.clear;
      edit(null, (s) => {
        if (track === 'drums') for (const d of M.DRUMS) s.drums.grid[d.id].fill(0);
        else for (const row of s[track].grid) row.fill(0);
      });
      showState('Cleared ' + track + '. Undo brings it back.');
    }));
    document.querySelectorAll('[data-octave]').forEach((b) => b.addEventListener('click', () => {
      const track = b.dataset.octave;
      const lim = M.PITCHED[track];
      edit(null, (s) => { s[track].octave = Math.min(lim.maxOctave, Math.max(lim.minOctave, s[track].octave + Number(b.dataset.dir))); });
    }));
    for (const track of ['melody', 'bass']) {
      $(track + '-instrument').addEventListener('change', (e) => {
        edit(null, (s) => { s[track].instrument = e.target.value; });
        preview(track, Math.floor(grids[track].keys.length / 2));
      });
      $(track + '-length').addEventListener('change', (e) => edit(null, (s) => { s[track].length = Number(e.target.value); }));
    }
    $('melody-echo').addEventListener('input', (e) => edit('echo', (s) => { s.melody.echo = e.target.value / 100; }));

    $('song-picker').addEventListener('change', async (e) => {
      const v = e.target.value;
      e.target.value = '';
      if (!v) return;
      if (v === 'code') return openCode();
      if (v.startsWith('song:')) return openSong(v.slice(5));
      if (v.startsWith('demo:')) return openDemo(Number(v.slice(5)));
      if (v === 'new' && (await confirmDiscard())) {
        loadSong(M.createSong({ bpm: song.bpm, key: song.key, scale: song.scale }), null, false);
        touched = true;
      }
    });
    $('save-btn').addEventListener('click', save);
    $('undo-btn').addEventListener('click', undo);
    $('redo-btn').addEventListener('click', redo);
    $('share-btn').addEventListener('click', share);
    $('export-btn').addEventListener('click', exportAudio);
    $('to-player-btn').addEventListener('click', addToPlayer);
    $('rec-btn').addEventListener('click', () => setRecording(!recording));

    for (const track of ['drums', 'melody', 'bass']) wireGrid(track);
    window.addEventListener('pointerup', endPaint);
    window.addEventListener('pointercancel', endPaint);
    wirePiano();

    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('keyup', (e) => noteOff('k' + e.code));
    window.addEventListener('blur', releaseAll);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        releaseAll();
        saveDraftNow();
      }
    });
    window.addEventListener('pagehide', saveDraftNow);

    core.on('songs-changed', fillPicker);
    core.on('song-renamed', ({ id, name }) => {
      if (id === savedId && !dirty) {
        song.name = name;
        $('song-name').value = name;
        saveDraftNow();
      }
    });
    core.on('song-deleted', (id) => {
      if (id === savedId) {
        savedId = null;
        dirty = true;
        updateSaveState();
        saveDraftNow();
      }
    });
    core.on('tab', (name) => {
      if (name !== 'studio') releaseAll();
    });
    // Newer work from another device arrived. Use it unless something was
    // already changed here.
    core.on('cloud-draft', (d) => {
      if (touched) return;
      loadSong(d.song, d.savedId, d.dirty);
      showState('Picked up where you left off', false);
    });
  }

  function onKeyDown(e) {
    if (core.currentTab() !== 'studio') return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && !e.altKey) {
      const k = e.key.toLowerCase();
      if (k === 's') {
        e.preventDefault();
        save();
      } else if (!core.typingInto(e.target) && (k === 'z' || k === 'y')) {
        e.preventDefault();
        if (k === 'y' || e.shiftKey) redo();
        else undo();
      }
      return;
    }
    if (e.altKey || core.typingInto(e.target)) return;
    if (e.code === 'Space') {
      if (e.target.closest && e.target.closest('button')) return;
      e.preventDefault();
      if (!e.repeat) (playing ? stop : start)();
      return;
    }
    if (CODE_OFFSET.has(e.code)) {
      e.preventDefault();
      if (!e.repeat) noteOn(pianoBase() + CODE_OFFSET.get(e.code), 'k' + e.code);
    }
  }

  function init() {
    fillSelect($('key'), M.NOTE_NAMES.map((n, i) => [i, n]));
    fillSelect($('scale'), Object.keys(M.SCALES).map((id) => [id, M.SCALES[id].name]));
    fillSelect($('loops'), M.LOOP_OPTIONS.map((n) => [n, n + '×']));
    for (const track of ['melody', 'bass']) {
      fillSelect($(track + '-instrument'), M.INSTRUMENTS[track].map((i) => [i.id, i.name]));
      fillSelect($(track + '-length'), M.LENGTHS.map((l) => [l.value, l.name]));
    }
    fillPicker();
    wireControls();

    const shared = songFromHash();
    const draft = store.loadDraft();
    let opened = false;
    if (shared && shared.song) {
      loadSong(shared.song, null, true);
      showState('Opened a shared song. Save it to keep it.', true);
      opened = true;
    } else if (draft && draft.song) {
      loadSong(draft.song, typeof draft.savedId === 'string' ? draft.savedId : null, !!draft.dirty);
    } else {
      loadSong(T.demos.DEMOS[0], null, false, true);
    }
    if (shared && !shared.song) showState('That song link is broken or incomplete.', true);

    // A share link pasted into this tab only changes the hash.
    window.addEventListener('hashchange', async () => {
      const next = songFromHash();
      if (next && (await openShared(next))) core.showTab('studio');
    });
    return { opened };
  }

  Object.assign(exports, {
    init,
    start,
    stop,
    openSong,
    openDemo,
    isPlaying: () => playing,
  });
})((window.TuneLab = window.TuneLab || {}).studio = {});
