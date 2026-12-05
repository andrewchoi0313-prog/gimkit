const test = require('node:test');
const assert = require('node:assert/strict');
const { encodeWav, trimmedLength, toInt16 } = require('../src/wav.js');
const M = require('../src/music.js');
const { DEMOS } = require('../src/demos.js');

test('encodeWav writes a 16-bit PCM WAV header and interleaved samples', () => {
  const left = Float32Array.from([0, 1, -1, 2]);
  const right = Float32Array.from([0.5, -0.5, 0, -2]);
  const view = new DataView(encodeWav([left, right], 44100));
  const text = (at, n) => String.fromCharCode(...new Uint8Array(view.buffer, at, n));
  assert.equal(text(0, 4), 'RIFF');
  assert.equal(text(8, 4), 'WAVE');
  assert.equal(text(36, 4), 'data');
  assert.equal(view.getUint32(4, true), 36 + 16);
  assert.equal(view.getUint16(20, true), 1);
  assert.equal(view.getUint16(22, true), 2);
  assert.equal(view.getUint32(24, true), 44100);
  assert.equal(view.getUint32(28, true), 44100 * 4);
  assert.equal(view.getUint16(34, true), 16);
  assert.equal(view.getUint32(40, true), 16);
  const samples = [];
  for (let i = 0; i < 8; i++) samples.push(view.getInt16(44 + i * 2, true));
  assert.deepEqual(samples, [0, 16384, 32767, -16384, -32768, 0, 32767, -32768]);
});

test('trimmedLength cuts trailing silence but never below the minimum', () => {
  const ch = new Float32Array(100);
  ch[40] = 0.5;
  assert.equal(trimmedLength([ch], 10), 41);
  assert.equal(trimmedLength([ch], 80), 80);
  assert.equal(trimmedLength([new Float32Array(50)], 0), 0);
});

test('every demo song is valid and uses only notes the grid shows', () => {
  assert.ok(DEMOS.length >= 3);
  for (const demo of DEMOS) {
    const song = M.normalizeSong(demo);
    assert.equal(song.name, demo.name);
    assert.ok(M.noteCount(song) > 10, demo.name);
    for (const track of ['melody', 'bass']) {
      const visible = M.rowCount(song.scale, M.PITCHED[track].octaves);
      song[track].grid.forEach((row, r) => {
        row.forEach((on, s) => {
          if (on) assert.ok(r < visible && s < song.steps, `${demo.name} ${track} row ${r} step ${s}`);
        });
      });
    }
  }
});

test('toInt16 scales and clips samples', () => {
  const out = toInt16(new Float32Array([0, 1, -1, 0.5, 2, -3, NaN]));
  assert.deepEqual([...out], [0, 32767, -32768, 16384, 32767, -32768, 0]);
});
