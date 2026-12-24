// Music theory and the song model: scales, pitches, step timing, and the
// compact format used by share links. No DOM or Web Audio here, so it runs
// in the browser and under `node --test`.
(function (exports) {
  'use strict';

  const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const BLACK_KEYS = new Set([1, 3, 6, 8, 10]);

  const SCALES = {
    minorPentatonic: { name: 'Minor pentatonic', steps: [0, 3, 5, 7, 10] },
    majorPentatonic: { name: 'Major pentatonic', steps: [0, 2, 4, 7, 9] },
    major: { name: 'Major', steps: [0, 2, 4, 5, 7, 9, 11] },
    minor: { name: 'Minor', steps: [0, 2, 3, 5, 7, 8, 10] },
    dorian: { name: 'Dorian', steps: [0, 2, 3, 5, 7, 9, 10] },
    blues: { name: 'Blues', steps: [0, 3, 5, 6, 7, 10] },
    chromatic: { name: 'Chromatic', steps: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] },
  };

  const MAX_STEPS = 32;
  const STEP_OPTIONS = [16, 32];
  const LOOP_OPTIONS = [1, 2, 4, 8];
  const BPM_MIN = 60;
  const BPM_MAX = 200;

  const DRUMS = [
    { id: 'kick', name: 'Kick', short: 'Kick' },
    { id: 'snare', name: 'Snare', short: 'Snare' },
    { id: 'clap', name: 'Clap', short: 'Clap' },
    { id: 'hat', name: 'Hi-hat', short: 'Hat' },
    { id: 'openhat', name: 'Open hat', short: 'O.hat' },
    { id: 'tom', name: 'Tom', short: 'Tom' },
  ];

  const INSTRUMENTS = {
    melody: [
      { id: 'pluck', name: 'Pluck' },
      { id: 'keys', name: 'Keys' },
      { id: 'lead', name: 'Lead' },
      { id: 'pad', name: 'Pad' },
      { id: 'bell', name: 'Bell' },
      { id: 'organ', name: 'Organ' },
      { id: 'chip', name: 'Chiptune' },
    ],
    bass: [
      { id: 'sub', name: 'Sub bass' },
      { id: 'saw', name: 'Saw bass' },
      { id: 'square', name: 'Square bass' },
      { id: 'pluckbass', name: 'Pluck bass' },
    ],
  };

  // Note length in steps.
  const LENGTHS = [
    { value: 0.5, name: 'Staccato' },
    { value: 1, name: '1 step' },
    { value: 2, name: '2 steps' },
    { value: 4, name: '4 steps' },
    { value: 8, name: '8 steps' },
  ];

  // Pitched tracks: how many octaves of the scale each grid shows, and its
  // octave range. Every grid also gets the root one octave up as its top row.
  const PITCHED = {
    melody: { octaves: 2, octave: 4, minOctave: 2, maxOctave: 6 },
    bass: { octaves: 1, octave: 2, minOctave: 1, maxOctave: 3 },
  };
  const MAX_ROWS = {
    melody: 12 * PITCHED.melody.octaves + 1,
    bass: 12 * PITCHED.bass.octaves + 1,
  };

  function midiToFreq(midi) {
    return 440 * Math.pow(2, (midi - 69) / 12);
  }

  function noteName(midi) {
    return NOTE_NAMES[((midi % 12) + 12) % 12] + (Math.floor(midi / 12) - 1);
  }

  function isBlackKey(midi) {
    return BLACK_KEYS.has(((midi % 12) + 12) % 12);
  }

  function rowCount(scale, octaves) {
    return SCALES[scale].steps.length * octaves + 1;
  }

  // MIDI note for a grid row. Row 0 is the root in `octave` (C4 = 60).
  function midiForRow(key, scale, octave, row) {
    const steps = SCALES[scale].steps;
    const oct = Math.floor(row / steps.length);
    return 12 * (octave + 1) + key + steps[row % steps.length] + 12 * oct;
  }

  // The rows a pitched track shows for a song, lowest first.
  function trackRows(song, track) {
    const part = song[track];
    const count = rowCount(song.scale, PITCHED[track].octaves);
    const rows = [];
    for (let row = 0; row < count; row++) {
      const midi = midiForRow(song.key, song.scale, part.octave, row);
      rows.push({
        row,
        midi,
        name: noteName(midi),
        root: (midi - song.key) % 12 === 0,
        black: isBlackKey(midi),
      });
    }
    return rows;
  }

  // The row whose pitch is closest to `midi`, or -1 when it is more than a
  // whole tone outside the grid.
  function nearestRow(rows, midi) {
    let best = -1;
    let bestDist = Infinity;
    for (const r of rows) {
      const d = Math.abs(r.midi - midi);
      if (d < bestDist) {
        best = r.row;
        bestDist = d;
      }
    }
    return bestDist <= 2 ? best : -1;
  }

  // Length of one 16th-note step, in seconds.
  function stepDuration(bpm) {
    return 60 / bpm / 4;
  }

  // Swing delays every second step by up to half a step (swing = 1).
  function swingOffset(step, bpm, swing) {
    return step % 2 === 1 ? swing * 0.5 * stepDuration(bpm) : 0;
  }

  function stepTime(step, bpm, swing) {
    return step * stepDuration(bpm) + swingOffset(step, bpm, swing);
  }

  function loopDuration(song) {
    return song.steps * stepDuration(song.bpm);
  }

  function songDuration(song) {
    return loopDuration(song) * song.loops;
  }

  function emptyRow() {
    return new Array(MAX_STEPS).fill(0);
  }

  function emptyGrid(rows) {
    return Array.from({ length: rows }, emptyRow);
  }

  function createSong(overrides) {
    const drumsGrid = {};
    for (const d of DRUMS) drumsGrid[d.id] = emptyRow();
    const song = {
      name: 'Untitled song',
      bpm: 110,
      swing: 0,
      steps: 16,
      key: 0,
      scale: 'minorPentatonic',
      loops: 4,
      reverb: 0.25,
      drums: { volume: 0.9, mute: false, grid: drumsGrid },
      melody: {
        instrument: 'pluck', volume: 0.7, mute: false, length: 1, echo: 0.2,
        octave: PITCHED.melody.octave, grid: emptyGrid(MAX_ROWS.melody),
      },
      bass: {
        instrument: 'sub', volume: 0.8, mute: false, length: 1,
        octave: PITCHED.bass.octave, grid: emptyGrid(MAX_ROWS.bass),
      },
    };
    return overrides ? normalizeSong(Object.assign(song, overrides)) : song;
  }

  function num(v, min, max, fallback) {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  }

  function oneOf(list, value, fallback) {
    return list.includes(value) ? value : fallback;
  }

  function bitRow(src) {
    const out = emptyRow();
    if (Array.isArray(src)) for (let i = 0; i < MAX_STEPS; i++) out[i] = src[i] ? 1 : 0;
    return out;
  }

  function bitGrid(src, rows) {
    const grid = Array.isArray(src) ? src : [];
    return Array.from({ length: rows }, (_, i) => bitRow(grid[i]));
  }

  // Returns a complete, valid song from anything: a saved song, a decoded
  // share link, or garbage. Unknown fields are dropped.
  function normalizeSong(raw) {
    const r = raw && typeof raw === 'object' ? raw : {};
    const base = createSong();
    const drums = r.drums || {};
    const melody = r.melody || {};
    const bass = r.bass || {};
    const drumGrid = {};
    for (const d of DRUMS) drumGrid[d.id] = bitRow(drums.grid && drums.grid[d.id]);
    const song = {
      name: typeof r.name === 'string' && r.name.trim() ? r.name.trim().slice(0, 80) : base.name,
      bpm: Math.round(num(r.bpm, BPM_MIN, BPM_MAX, base.bpm)),
      swing: num(r.swing, 0, 1, base.swing),
      steps: oneOf(STEP_OPTIONS, Number(r.steps), base.steps),
      key: Math.round(num(r.key, 0, 11, base.key)),
      scale: Object.prototype.hasOwnProperty.call(SCALES, r.scale) ? r.scale : base.scale,
      loops: oneOf(LOOP_OPTIONS, Number(r.loops), base.loops),
      reverb: num(r.reverb, 0, 1, base.reverb),
      drums: {
        volume: num(drums.volume, 0, 1, base.drums.volume),
        mute: !!drums.mute,
        grid: drumGrid,
      },
      melody: {
        instrument: oneOf(INSTRUMENTS.melody.map((i) => i.id), melody.instrument, base.melody.instrument),
        volume: num(melody.volume, 0, 1, base.melody.volume),
        mute: !!melody.mute,
        length: oneOf(LENGTHS.map((l) => l.value), Number(melody.length), base.melody.length),
        echo: num(melody.echo, 0, 1, base.melody.echo),
        octave: Math.round(num(melody.octave, PITCHED.melody.minOctave, PITCHED.melody.maxOctave, base.melody.octave)),
        grid: bitGrid(melody.grid, MAX_ROWS.melody),
      },
      bass: {
        instrument: oneOf(INSTRUMENTS.bass.map((i) => i.id), bass.instrument, base.bass.instrument),
        volume: num(bass.volume, 0, 1, base.bass.volume),
        mute: !!bass.mute,
        length: oneOf(LENGTHS.map((l) => l.value), Number(bass.length), base.bass.length),
        octave: Math.round(num(bass.octave, PITCHED.bass.minOctave, PITCHED.bass.maxOctave, base.bass.octave)),
        grid: bitGrid(bass.grid, MAX_ROWS.bass),
      },
    };
    if (typeof r.id === 'string') song.id = r.id;
    if (Number.isFinite(r.savedAt)) song.savedAt = r.savedAt;
    return song;
  }

  function cloneSong(song) {
    return JSON.parse(JSON.stringify(song));
  }

  // Number of active cells the player would hear (only rows and steps in use).
  function noteCount(song) {
    let n = 0;
    for (const d of DRUMS) for (let s = 0; s < song.steps; s++) n += song.drums.grid[d.id][s];
    for (const track of ['melody', 'bass']) {
      const rows = rowCount(song.scale, PITCHED[track].octaves);
      for (let r = 0; r < rows; r++) for (let s = 0; s < song.steps; s++) n += song[track].grid[r][s];
    }
    return n;
  }

  // ---- Share links -------------------------------------------------------
  // Each 32-step row packs into 8 hex digits (4 steps per digit), trailing
  // zeros dropped, rows joined with '.', trailing empty rows dropped.

  function rowToHex(row) {
    let hex = '';
    for (let i = 0; i < MAX_STEPS; i += 4) {
      const nibble = (row[i] << 3) | (row[i + 1] << 2) | (row[i + 2] << 1) | row[i + 3];
      hex += nibble.toString(16);
    }
    return hex.replace(/0+$/, '');
  }

  function hexToRow(hex) {
    const row = emptyRow();
    const text = typeof hex === 'string' ? hex : '';
    for (let i = 0; i < MAX_STEPS; i++) {
      const digit = parseInt(text[i >> 2] || '0', 16) || 0;
      row[i] = (digit >> (3 - (i & 3))) & 1;
    }
    return row;
  }

  function gridToText(grid) {
    return grid.map(rowToHex).join('.').replace(/\.+$/, '');
  }

  function textToGrid(text) {
    return (typeof text === 'string' ? text : '').split('.').map(hexToRow);
  }

  const pct = (v) => Math.round(v * 100);

  function toCompact(song) {
    return {
      v: 1,
      n: song.name,
      b: song.bpm,
      w: pct(song.swing),
      s: song.steps,
      k: song.key,
      c: song.scale,
      l: song.loops,
      r: pct(song.reverb),
      d: [pct(song.drums.volume), song.drums.mute ? 1 : 0, gridToText(DRUMS.map((d) => song.drums.grid[d.id]))],
      m: [song.melody.instrument, pct(song.melody.volume), song.melody.mute ? 1 : 0, song.melody.length,
        pct(song.melody.echo), song.melody.octave, gridToText(song.melody.grid)],
      a: [song.bass.instrument, pct(song.bass.volume), song.bass.mute ? 1 : 0, song.bass.length,
        song.bass.octave, gridToText(song.bass.grid)],
    };
  }

  function fromCompact(c) {
    const d = Array.isArray(c.d) ? c.d : [];
    const m = Array.isArray(c.m) ? c.m : [];
    const a = Array.isArray(c.a) ? c.a : [];
    const drumRows = textToGrid(d[2]);
    const drumGrid = {};
    DRUMS.forEach((drum, i) => { drumGrid[drum.id] = drumRows[i]; });
    return normalizeSong({
      name: c.n,
      bpm: c.b,
      swing: c.w / 100,
      steps: c.s,
      key: c.k,
      scale: c.c,
      loops: c.l,
      reverb: c.r / 100,
      drums: { volume: d[0] / 100, mute: !!d[1], grid: drumGrid },
      melody: { instrument: m[0], volume: m[1] / 100, mute: !!m[2], length: m[3], echo: m[4] / 100, octave: m[5], grid: textToGrid(m[6]) },
      bass: { instrument: a[0], volume: a[1] / 100, mute: !!a[2], length: a[3], octave: a[4], grid: textToGrid(a[5]) },
    });
  }

  function base64UrlEncode(text) {
    const bytes = new TextEncoder().encode(text);
    let bin = '';
    for (const b of bytes) bin += String.fromCharCode(b);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function base64UrlDecode(code) {
    const b64 = code.replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
    const bytes = Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  }

  function encodeSong(song) {
    return base64UrlEncode(JSON.stringify(toCompact(song)));
  }

  // Returns a song, or null when the code is not a song.
  function decodeSong(code) {
    try {
      const c = JSON.parse(base64UrlDecode(String(code).trim()));
      if (!c || typeof c !== 'object' || c.v !== 1) return null;
      return fromCompact(c);
    } catch (err) {
      return null;
    }
  }

  // Finds a song in pasted text: a bare code, or a link with #song=<code>.
  function songFromText(text) {
    const raw = String(text == null ? '' : text).trim();
    const m = /[#&?]song=([A-Za-z0-9_-]+)/.exec(raw);
    return decodeSong(m ? m[1] : raw.replace(/\s+/g, ''));
  }

  function formatTime(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
    const s = Math.floor(seconds);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = String(s % 60).padStart(2, '0');
    return h ? h + ':' + String(m).padStart(2, '0') + ':' + sec : m + ':' + sec;
  }

  Object.assign(exports, {
    NOTE_NAMES,
    SCALES,
    MAX_STEPS,
    STEP_OPTIONS,
    LOOP_OPTIONS,
    BPM_MIN,
    BPM_MAX,
    DRUMS,
    INSTRUMENTS,
    LENGTHS,
    PITCHED,
    MAX_ROWS,
    midiToFreq,
    noteName,
    isBlackKey,
    rowCount,
    midiForRow,
    trackRows,
    nearestRow,
    stepDuration,
    swingOffset,
    stepTime,
    loopDuration,
    songDuration,
    createSong,
    normalizeSong,
    cloneSong,
    noteCount,
    rowToHex,
    hexToRow,
    encodeSong,
    decodeSong,
    songFromText,
    formatTime,
  });
})(typeof module !== 'undefined' ? module.exports : ((window.TuneLab = window.TuneLab || {}).music = {}));
