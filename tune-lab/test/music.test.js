const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../src/music.js');
const { DEMOS } = require('../src/demos.js');

// Small deterministic PRNG (mulberry32) so failures are reproducible.
function seeded(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('pitches: A4 is 440 Hz and note names include the octave', () => {
  assert.equal(M.midiToFreq(69), 440);
  assert.ok(Math.abs(M.midiToFreq(60) - 261.6256) < 0.001);
  assert.equal(M.noteName(60), 'C4');
  assert.equal(M.noteName(61), 'C#4');
  assert.equal(M.noteName(45), 'A2');
  assert.equal(M.isBlackKey(61), true);
  assert.equal(M.isBlackKey(64), false);
});

test('grid rows walk up the scale from the root of the chosen octave', () => {
  assert.equal(M.midiForRow(0, 'major', 4, 0), 60); // C4
  assert.equal(M.midiForRow(0, 'major', 4, 2), 64); // E4
  assert.equal(M.midiForRow(0, 'major', 4, 7), 72); // C5, one octave up
  assert.equal(M.midiForRow(9, 'minorPentatonic', 3, 0), 57); // A3
  assert.equal(M.midiForRow(9, 'minorPentatonic', 3, 5), 69); // A4
  assert.equal(M.rowCount('major', 2), 15);
  assert.equal(M.rowCount('minorPentatonic', 1), 6);
  assert.equal(M.rowCount('chromatic', 2), M.MAX_ROWS.melody);
  assert.equal(M.rowCount('chromatic', 1), M.MAX_ROWS.bass);
});

test('track rows mark roots and run lowest first', () => {
  const song = M.createSong({ key: 2, scale: 'dorian' });
  const rows = M.trackRows(song, 'melody');
  assert.equal(rows.length, 15);
  assert.equal(rows[0].name, 'D4');
  assert.equal(rows[14].name, 'D6');
  assert.deepEqual(rows.filter((r) => r.root).map((r) => r.name), ['D4', 'D5', 'D6']);
  for (let i = 1; i < rows.length; i++) assert.ok(rows[i].midi > rows[i - 1].midi);
});

test('nearestRow snaps to the closest note and ignores notes far outside', () => {
  const rows = M.trackRows(M.createSong({ key: 0, scale: 'majorPentatonic' }), 'melody');
  assert.equal(M.nearestRow(rows, 60), 0); // C4
  assert.equal(M.nearestRow(rows, 61), 0); // C#4 -> C4 (D4 is also 1 away; first wins)
  assert.equal(M.nearestRow(rows, 66), 3); // F#4 -> G4
  assert.equal(M.nearestRow(rows, 40), -1);
});

test('step timing: 16th notes, with swing on every second step', () => {
  assert.equal(M.stepDuration(120), 0.125);
  assert.equal(M.stepTime(4, 120, 0), 0.5);
  assert.equal(M.swingOffset(2, 120, 1), 0);
  assert.equal(M.swingOffset(3, 120, 1), 0.0625);
  assert.equal(M.stepTime(1, 120, 0.5), 0.125 + 0.03125);
  const song = M.createSong({ bpm: 120, steps: 32, loops: 2 });
  assert.equal(M.loopDuration(song), 4);
  assert.equal(M.songDuration(song), 8);
});

test('normalizeSong turns anything into a complete, valid song', () => {
  for (const junk of [null, 42, 'song', [], { bpm: 'fast', steps: 7, scale: 'nope', key: 40, drums: 3, melody: { grid: 'x' } }]) {
    const s = M.normalizeSong(junk);
    assert.ok(s.bpm >= M.BPM_MIN && s.bpm <= M.BPM_MAX);
    assert.ok(M.STEP_OPTIONS.includes(s.steps));
    assert.ok(M.SCALES[s.scale]);
    assert.ok(s.key >= 0 && s.key <= 11);
    assert.equal(s.melody.grid.length, M.MAX_ROWS.melody);
    assert.equal(s.bass.grid.length, M.MAX_ROWS.bass);
    for (const row of s.melody.grid) assert.equal(row.length, M.MAX_STEPS);
    for (const d of M.DRUMS) assert.equal(s.drums.grid[d.id].length, M.MAX_STEPS);
  }
  const s = M.normalizeSong({ bpm: 999, swing: -1, name: '  Hi  ', melody: { instrument: 'kazoo', octave: 12 } });
  assert.equal(s.bpm, M.BPM_MAX);
  assert.equal(s.swing, 0);
  assert.equal(s.name, 'Hi');
  assert.equal(s.melody.instrument, 'pluck');
  assert.equal(s.melody.octave, M.PITCHED.melody.maxOctave);
});

test('normalizeSong keeps a stored song id but drops unknown fields', () => {
  const s = M.normalizeSong({ id: 'abc', savedAt: 5, evil: '<script>' });
  assert.equal(s.id, 'abc');
  assert.equal(s.savedAt, 5);
  assert.equal(s.evil, undefined);
});

test('rows pack into hex and back', () => {
  const rand = seeded(7);
  for (let n = 0; n < 50; n++) {
    const row = Array.from({ length: 32 }, () => (rand() < 0.3 ? 1 : 0));
    assert.deepEqual(M.hexToRow(M.rowToHex(row)), row);
  }
  assert.equal(M.rowToHex(new Array(32).fill(0)), '');
  assert.equal(M.rowToHex([1, 0, 0, 0].concat(new Array(28).fill(0))), '8');
});

function randomSong(rand) {
  const pick = (list) => list[Math.floor(rand() * list.length)];
  const song = M.createSong({
    name: pick(['Lo-fi 🎧', 'Señorita', 'x']),
    bpm: 60 + Math.floor(rand() * 141),
    swing: Math.round(rand() * 100) / 100,
    steps: pick(M.STEP_OPTIONS),
    key: Math.floor(rand() * 12),
    scale: pick(Object.keys(M.SCALES)),
    loops: pick(M.LOOP_OPTIONS),
    reverb: Math.round(rand() * 100) / 100,
  });
  for (const d of M.DRUMS) song.drums.grid[d.id] = song.drums.grid[d.id].map(() => (rand() < 0.25 ? 1 : 0));
  for (const track of ['melody', 'bass']) {
    song[track].grid = song[track].grid.map((row) => row.map(() => (rand() < 0.08 ? 1 : 0)));
    song[track].instrument = pick(M.INSTRUMENTS[track]).id;
    song[track].length = pick(M.LENGTHS).value;
    song[track].mute = rand() < 0.3;
  }
  song.melody.echo = Math.round(rand() * 100) / 100;
  return song;
}

test('share codes round-trip every setting and note', () => {
  const rand = seeded(42);
  for (let n = 0; n < 40; n++) {
    const song = randomSong(rand);
    const code = M.encodeSong(song);
    assert.match(code, /^[A-Za-z0-9_-]+$/, 'URL-safe');
    assert.deepEqual(M.decodeSong(code), M.normalizeSong(song));
  }
});

test('demo songs survive a share link and stay short enough to paste', () => {
  for (const demo of DEMOS) {
    const song = M.normalizeSong(demo);
    const code = M.encodeSong(song);
    assert.deepEqual(M.decodeSong(code), song);
    assert.ok(code.length < 700, demo.name + ' code is ' + code.length + ' chars');
  }
});

test('decodeSong rejects things that are not songs', () => {
  assert.equal(M.decodeSong(''), null);
  assert.equal(M.decodeSong('not base64 !!!'), null);
  assert.equal(M.decodeSong(Buffer.from('{"v":2}').toString('base64')), null);
  assert.equal(M.decodeSong(Buffer.from('[1,2]').toString('base64')), null);
});

test('songFromText finds a song in a code, a share link, or wrapped text', () => {
  const song = M.normalizeSong(DEMOS[1]);
  const code = M.encodeSong(song);
  assert.deepEqual(M.songFromText(code), song);
  assert.deepEqual(M.songFromText('  ' + code + '\n'), song);
  assert.deepEqual(M.songFromText('https://example.com/tune-lab/#song=' + code), song);
  assert.deepEqual(M.songFromText('Try this: https://example.com/?a=1#x=2&song=' + code + ' !'), song);
  assert.deepEqual(M.songFromText(code.slice(0, 40) + '\n' + code.slice(40)), song, 'line breaks from a chat');
  assert.equal(M.songFromText(''), null);
  assert.equal(M.songFromText('https://suno.com/song/abc'), null);
});

test('noteCount only counts what the player will hear', () => {
  const song = M.createSong({ steps: 16, scale: 'minorPentatonic' });
  song.drums.grid.kick[0] = 1;
  song.drums.grid.kick[20] = 1; // past 16 steps: silent
  song.melody.grid[3][2] = 1;
  song.melody.grid[20][2] = 1; // above the 11 pentatonic rows: silent
  assert.equal(M.noteCount(song), 2);
});

test('formatTime', () => {
  assert.equal(M.formatTime(0), '0:00');
  assert.equal(M.formatTime(65.9), '1:05');
  assert.equal(M.formatTime(3725), '1:02:05');
  assert.equal(M.formatTime(NaN), '0:00');
  assert.equal(M.formatTime(Infinity), '0:00');
});
