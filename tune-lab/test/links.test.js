const test = require('node:test');
const assert = require('node:assert/strict');
const { parseLink, splitLinks, titleFromPath, parseStart } = require('../src/links.js');

const ID = '0f3c2a6e-1b2d-4c5e-8f90-a1b2c3d4e5f6';

test('Suno song links play from Suno\'s audio file', () => {
  for (const url of [
    'https://suno.com/song/' + ID,
    'https://www.suno.com/song/' + ID + '?sh=abc123',
    'https://app.suno.ai/song/' + ID + '/',
    'https://suno.com/embed/' + ID,
    'suno.com/song/' + ID.toUpperCase(),
    'https://cdn1.suno.ai/' + ID + '.mp3',
  ]) {
    const r = parseLink(url);
    assert.equal(r.ok, true, url);
    assert.equal(r.kind, 'suno');
    assert.equal(r.id, ID);
    assert.equal(r.playUrl, 'https://cdn1.suno.ai/' + ID + '.mp3');
    assert.equal(r.url, 'https://suno.com/song/' + ID);
    assert.equal(r.source, 'Suno');
  }
});

test('short or non-song Suno links explain what to paste instead', () => {
  const short = parseLink('https://suno.com/s/AbCdEf');
  assert.equal(short.ok, false);
  assert.match(short.error, /suno\.com\/song/);
  assert.equal(parseLink('https://suno.com/@someone').ok, false);
});

test('YouTube links become an embedded player', () => {
  const cases = {
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ': 'dQw4w9WgXcQ',
    'https://youtu.be/dQw4w9WgXcQ?si=xyz': 'dQw4w9WgXcQ',
    'https://youtube.com/shorts/dQw4w9WgXcQ': 'dQw4w9WgXcQ',
    'https://music.youtube.com/watch?v=dQw4w9WgXcQ&list=RD': 'dQw4w9WgXcQ',
    'https://m.youtube.com/watch?v=dQw4w9WgXcQ': 'dQw4w9WgXcQ',
    'https://www.youtube.com/embed/dQw4w9WgXcQ': 'dQw4w9WgXcQ',
  };
  for (const [url, id] of Object.entries(cases)) {
    const r = parseLink(url);
    assert.equal(r.ok, true, url);
    assert.equal(r.kind, 'youtube');
    assert.equal(r.id, id);
    assert.match(r.embedUrl, new RegExp('/embed/' + id + '\\?autoplay=1'));
    assert.equal(r.playUrl, undefined);
  }
  assert.match(parseLink('https://youtu.be/dQw4w9WgXcQ?t=1m30s').embedUrl, /start=90/);
  assert.equal(parseLink('https://www.youtube.com/@channel').ok, false);
});

test('SoundCloud links embed, with a readable title', () => {
  const r = parseLink('https://soundcloud.com/some-artist/my-first-track?si=1');
  assert.equal(r.ok, true);
  assert.equal(r.kind, 'soundcloud');
  assert.equal(r.title, 'my first track (some artist)');
  assert.ok(r.embedUrl.startsWith('https://w.soundcloud.com/player/?url=' + encodeURIComponent('https://soundcloud.com/some-artist/my-first-track')));
  assert.equal(parseLink('https://on.soundcloud.com/AbC12').ok, true);
});

test('Dropbox and Google Drive share links turn into direct downloads', () => {
  const box = parseLink('https://www.dropbox.com/scl/fi/abc/My%20Song.mp3?rlkey=k&dl=0');
  assert.equal(box.kind, 'audio');
  assert.equal(box.title, 'My Song');
  const play = new URL(box.playUrl);
  assert.equal(play.searchParams.get('raw'), '1');
  assert.equal(play.searchParams.get('dl'), null);
  assert.equal(play.searchParams.get('rlkey'), 'k');

  const drive = parseLink('https://drive.google.com/file/d/1AbC_dEf-123/view?usp=sharing');
  assert.equal(drive.kind, 'audio');
  assert.equal(drive.playUrl, 'https://drive.google.com/uc?export=download&id=1AbC_dEf-123');
  assert.equal(parseLink('https://drive.google.com/drive/folders').ok, false);
});

test('any other web link is treated as a direct audio file', () => {
  const r = parseLink('https://example.com/music/summer_jam%202.mp3?x=1');
  assert.equal(r.ok, true);
  assert.equal(r.kind, 'audio');
  assert.equal(r.playUrl, 'https://example.com/music/summer_jam%202.mp3?x=1');
  assert.equal(r.title, 'summer jam 2');
  assert.equal(parseLink('https://example.com/').title, 'example.com');
});

test('streaming apps that can\'t be embedded say so', () => {
  for (const url of ['https://open.spotify.com/track/abc', 'https://music.apple.com/us/album/x/1']) {
    const r = parseLink(url);
    assert.equal(r.ok, false);
    assert.match(r.error, /upload/);
  }
});

test('bad input is rejected with a message', () => {
  for (const bad of ['', '   ', 'hello there', 'javascript:alert(1)', 'ftp://example.com/a.mp3', 'data:audio/mp3;base64,AAA']) {
    const r = parseLink(bad);
    assert.equal(r.ok, false, bad);
    assert.equal(typeof r.error, 'string');
  }
});

test('helpers', () => {
  assert.deepEqual(splitLinks(' a  b\nc\t'), ['a', 'b', 'c']);
  assert.deepEqual(splitLinks(null), []);
  assert.equal(titleFromPath('/a/b/Track%20One.wav'), 'Track One');
  assert.equal(titleFromPath('/a/bad%E0%A4%A.mp3'), 'bad%E0%A4%A');
  assert.equal(parseStart('90'), 90);
  assert.equal(parseStart('1h2m3s'), 3723);
  assert.equal(parseStart('nope'), 0);
});
