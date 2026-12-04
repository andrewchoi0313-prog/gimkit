const test = require('node:test');
const assert = require('node:assert/strict');
const { parseId3, tagLength } = require('../src/id3.js');

const ascii = (s) => [...s].map((c) => c.charCodeAt(0));
const utf16le = (s) => [0xff, 0xfe, ...[...s].flatMap((c) => [c.charCodeAt(0) & 0xff, c.charCodeAt(0) >> 8])];
const utf8 = (s) => [...Buffer.from(s, 'utf8')];
const synchsafe = (n) => [(n >> 21) & 0x7f, (n >> 14) & 0x7f, (n >> 7) & 0x7f, n & 0x7f];
const be32 = (n) => [(n >>> 24) & 0xff, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];

function frame(version, id, body) {
  const size = version === 4 ? synchsafe(body.length) : be32(body.length);
  return [...ascii(id), ...size, 0, 0, ...body];
}

function tag(version, frames, padding = 16) {
  const body = [...frames.flat(), ...new Array(padding).fill(0)];
  return Uint8Array.from([...ascii('ID3'), version, 0, 0, ...synchsafe(body.length), ...body]);
}

const PNG = [0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4];

test('reads an ID3v2.3 tag with UTF-16 and Latin-1 text and a cover', () => {
  const bytes = tag(3, [
    frame(3, 'TIT2', [1, ...utf16le('Café Nights')]),
    frame(3, 'TPE1', [0, ...ascii('Suno AI')]),
    frame(3, 'TALB', [0, ...ascii('Demos'), 0]),
    frame(3, 'APIC', [0, ...ascii('image/png'), 0, 3, ...ascii('cover'), 0, ...PNG]),
  ]);
  const t = parseId3(bytes.buffer);
  assert.equal(t.title, 'Café Nights');
  assert.equal(t.artist, 'Suno AI');
  assert.equal(t.album, 'Demos');
  assert.equal(t.picture.mime, 'image/png');
  assert.deepEqual([...t.picture.data], PNG);
});

test('reads an ID3v2.4 tag with UTF-8 text and several artists', () => {
  const bytes = tag(4, [
    frame(4, 'TIT2', [3, ...utf8('Nuit étoilée ✨')]),
    frame(4, 'TPE1', [3, ...utf8('Ana'), 0, ...utf8('Ben')]),
    frame(4, 'APIC', [1, ...ascii('image/jpeg'), 0, 0, 0xff, 0xfe, 0, 0, 0xff, 0xd8, 0xff]),
  ]);
  const t = parseId3(bytes);
  assert.equal(t.title, 'Nuit étoilée ✨');
  assert.equal(t.artist, 'Ana, Ben');
  assert.equal(t.picture.mime, 'image/jpeg');
  assert.deepEqual([...t.picture.data], [0xff, 0xd8, 0xff]);
});

test('prefers the front cover when there are several pictures', () => {
  const bytes = tag(3, [
    frame(3, 'APIC', [0, ...ascii('image/png'), 0, 4, 0, 9, 9]),
    frame(3, 'APIC', [0, ...ascii('image/png'), 0, 3, 0, 7, 7]),
  ]);
  assert.deepEqual([...parseId3(bytes).picture.data], [7, 7]);
});

test('reads an old ID3v2.2 tag', () => {
  const f = (id, body) => [...ascii(id), (body.length >> 16) & 0xff, (body.length >> 8) & 0xff, body.length & 0xff, ...body];
  const bytes = tag(2, [
    f('TT2', [0, ...ascii('Old Song')]),
    f('PIC', [0, ...ascii('JPG'), 3, 0, 1, 2]),
  ]);
  const t = parseId3(bytes);
  assert.equal(t.title, 'Old Song');
  assert.equal(t.picture.mime, 'image/jpeg');
});

test('skips frames it can\'t read and stops at padding', () => {
  const compressed = [...ascii('TIT2'), ...synchsafe(3), 0, 0x08, 0, 1, 2];
  const bytes = tag(4, [compressed, frame(4, 'TPE1', [3, ...utf8('Kept')])]);
  const t = parseId3(bytes);
  assert.equal(t.title, undefined);
  assert.equal(t.artist, 'Kept');
});

test('files without a tag give null, and tagLength measures the tag', () => {
  assert.equal(parseId3(new Uint8Array([0xff, 0xfb, 0x90, 0x00, 1, 2, 3, 4, 5, 6])), null);
  assert.equal(parseId3(new Uint8Array(3)), null);
  const bytes = tag(3, [frame(3, 'TIT2', [0, ...ascii('x')])], 0);
  assert.equal(tagLength(bytes.slice(0, 10)), bytes.length);
  assert.equal(tagLength(new Uint8Array(10)), 0);
});
