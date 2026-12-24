// Encodes rendered audio as a 16-bit PCM WAV file. No DOM, so it runs
// under `node --test`.
(function (exports) {
  'use strict';

  function writeAscii(view, offset, text) {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  }

  // channels: one Float32Array of samples (-1..1) per channel, equal lengths.
  function encodeWav(channels, sampleRate) {
    const count = channels.length;
    const frames = count ? channels[0].length : 0;
    const blockAlign = count * 2;
    const dataSize = frames * blockAlign;
    const buffer = new ArrayBuffer(44 + dataSize);
    const view = new DataView(buffer);

    writeAscii(view, 0, 'RIFF');
    view.setUint32(4, 36 + dataSize, true);
    writeAscii(view, 8, 'WAVE');
    writeAscii(view, 12, 'fmt ');
    view.setUint32(16, 16, true); // fmt chunk size
    view.setUint16(20, 1, true); // PCM
    view.setUint16(22, count, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * blockAlign, true);
    view.setUint16(32, blockAlign, true);
    view.setUint16(34, 16, true); // bits per sample
    writeAscii(view, 36, 'data');
    view.setUint32(40, dataSize, true);

    let offset = 44;
    for (let i = 0; i < frames; i++) {
      for (let c = 0; c < count; c++) {
        const s = Math.max(-1, Math.min(1, channels[c][i] || 0));
        view.setInt16(offset, s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff), true);
        offset += 2;
      }
    }
    return buffer;
  }

  // Number of frames to keep so trailing near-silence is cut, plus a short
  // fade margin. Never cuts below `minFrames`.
  function trimmedLength(channels, minFrames, threshold) {
    const limit = threshold == null ? 0.0005 : threshold;
    const frames = channels.length ? channels[0].length : 0;
    let last = 0;
    for (let i = frames - 1; i >= 0; i--) {
      if (channels.some((ch) => Math.abs(ch[i]) > limit)) {
        last = i + 1;
        break;
      }
    }
    return Math.min(frames, Math.max(minFrames || 0, last));
  }

  // Float samples (-1..1) to 16-bit integers, as MP3 encoders want them.
  function toInt16(samples) {
    const out = new Int16Array(samples.length);
    for (let i = 0; i < samples.length; i++) {
      const s = Math.max(-1, Math.min(1, samples[i] || 0));
      out[i] = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
    }
    return out;
  }

  Object.assign(exports, { encodeWav, trimmedLength, toInt16 });
})(typeof module !== 'undefined' ? module.exports : ((window.TuneLab = window.TuneLab || {}).wav = {}));
