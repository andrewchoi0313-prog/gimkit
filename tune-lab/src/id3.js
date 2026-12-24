// Reads the title, artist, album and cover picture from an MP3's ID3v2 tag
// (versions 2.2, 2.3 and 2.4), as found in songs downloaded from Suno and
// most music apps. No DOM, so it runs under `node --test`.
(function (exports) {
  'use strict';

  function synchsafe(b, i) {
    return ((b[i] & 0x7f) << 21) | ((b[i + 1] & 0x7f) << 14) | ((b[i + 2] & 0x7f) << 7) | (b[i + 3] & 0x7f);
  }

  function uint32(b, i) {
    return ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
  }

  function isId3(b) {
    return b.length >= 10 && b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33 && b[3] >= 2 && b[3] <= 4;
  }

  // Total bytes the tag occupies at the start of the file, from its first
  // 10 bytes; 0 when there is no tag.
  function tagLength(headerBytes) {
    const b = headerBytes instanceof Uint8Array ? headerBytes : new Uint8Array(headerBytes);
    if (!isId3(b)) return 0;
    return 10 + synchsafe(b, 6) + (b[5] & 0x10 ? 10 : 0);
  }

  // Undo "unsynchronisation": every FF 00 pair was written for a lone FF.
  function removeUnsync(b) {
    const out = new Uint8Array(b.length);
    let n = 0;
    for (let i = 0; i < b.length; i++) {
      out[n++] = b[i];
      if (b[i] === 0xff && b[i + 1] === 0x00) i++;
    }
    return out.subarray(0, n);
  }

  function latin1(b) {
    let s = '';
    for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
    return s;
  }

  function utf16(b, littleEndian) {
    let s = '';
    for (let i = 0; i + 1 < b.length; i += 2) {
      s += String.fromCharCode(littleEndian ? b[i] | (b[i + 1] << 8) : (b[i] << 8) | b[i + 1]);
    }
    return s;
  }

  function decodeText(b, encoding) {
    let s;
    if (encoding === 1) {
      if (b[0] === 0xfe && b[1] === 0xff) s = utf16(b.subarray(2), false);
      else if (b[0] === 0xff && b[1] === 0xfe) s = utf16(b.subarray(2), true);
      else s = utf16(b, true);
    } else if (encoding === 2) {
      s = utf16(b, false);
    } else if (encoding === 3) {
      s = new TextDecoder('utf-8').decode(b);
    } else {
      s = latin1(b);
    }
    // v2.4 separates several values with NUL; show them as a list.
    return s.split('\u0000').map((x) => x.replace(/^﻿/, '').trim()).filter(Boolean).join(', ');
  }

  // Index just past a NUL terminator for the encoding, starting at `from`.
  function skipTerminated(b, from, encoding) {
    const wide = encoding === 1 || encoding === 2;
    if (wide) {
      for (let i = from; i + 1 < b.length; i += 2) if (b[i] === 0 && b[i + 1] === 0) return i + 2;
    } else {
      for (let i = from; i < b.length; i++) if (b[i] === 0) return i + 1;
    }
    return b.length;
  }

  function readPicture(body, v22) {
    const encoding = body[0];
    let i = 1;
    let mime;
    if (v22) {
      const fmt = latin1(body.subarray(1, 4)).toLowerCase();
      mime = 'image/' + (fmt === 'jpg' ? 'jpeg' : fmt);
      i = 4;
    } else {
      const end = skipTerminated(body, 1, 0);
      mime = latin1(body.subarray(1, end - 1)).toLowerCase() || 'image/jpeg';
      if (!mime.includes('/')) mime = 'image/' + (mime === 'jpg' ? 'jpeg' : mime);
      i = end;
    }
    const type = body[i];
    i = skipTerminated(body, i + 1, encoding);
    const data = body.subarray(i);
    if (!data.length) return null;
    return { mime, type, data: data.slice() };
  }

  const FIELDS = {
    TIT2: 'title', TT2: 'title',
    TPE1: 'artist', TP1: 'artist',
    TALB: 'album', TAL: 'album',
  };

  // Returns { title, artist, album, picture: { mime, data } } with only the
  // fields found, or null when the bytes don't start with an ID3v2 tag.
  function parseId3(buffer) {
    const b = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    if (!isId3(b)) return null;
    const major = b[3];
    const flags = b[5];
    let data = b.subarray(10, Math.min(b.length, 10 + synchsafe(b, 6)));
    if (flags & 0x80 && major < 4) data = removeUnsync(data);

    let pos = 0;
    if (flags & 0x40) {
      if (major === 3) pos = 4 + uint32(data, 0);
      else if (major === 4) pos = synchsafe(data, 0);
    }

    const v22 = major === 2;
    const idLen = v22 ? 3 : 4;
    const headLen = v22 ? 6 : 10;
    const out = {};
    let picture = null;

    while (pos + headLen <= data.length) {
      const id = latin1(data.subarray(pos, pos + idLen));
      if (!/^[A-Z0-9]+$/.test(id)) break; // reached padding
      const size = v22
        ? (data[pos + 3] << 16) | (data[pos + 4] << 8) | data[pos + 5]
        : major === 4 ? synchsafe(data, pos + 4) : uint32(data, pos + 4);
      const format = v22 ? 0 : data[pos + 9];
      let body = data.subarray(pos + headLen, Math.min(data.length, pos + headLen + size));
      pos += headLen + size;

      if (major === 4) {
        if (format & 0x0c) continue; // compressed or encrypted
        if (format & 0x40) body = body.subarray(1);
        if (format & 0x01) body = body.subarray(4);
        if (format & 0x02) body = removeUnsync(body);
      } else if (major === 3) {
        if (format & 0xc0) continue; // compressed or encrypted
        if (format & 0x20) body = body.subarray(1);
      }
      if (!body.length) continue;

      if (FIELDS[id]) {
        const text = decodeText(body.subarray(1), body[0]);
        if (text && !out[FIELDS[id]]) out[FIELDS[id]] = text;
      } else if (id === 'APIC' || id === 'PIC') {
        const pic = readPicture(body, v22);
        // Prefer the front cover (type 3) when there are several.
        if (pic && (!picture || (pic.type === 3 && picture.type !== 3))) picture = pic;
      }
    }
    if (picture) out.picture = { mime: picture.mime, data: picture.data };
    return out;
  }

  Object.assign(exports, { tagLength, parseId3 });
})(typeof module !== 'undefined' ? module.exports : ((window.TuneLab = window.TuneLab || {}).id3 = {}));
