// Sound engine: synthesized drums and instruments, a small mixer with echo
// and reverb, and offline rendering. Every function takes the audio context
// it plays into, so the same code plays live and renders WAV files.
(function (exports) {
  'use strict';

  const M = window.TuneLab.music;

  // ---- Shared buffers (one per context) -----------------------------------

  const noiseCache = new WeakMap();
  function noiseBuffer(ctx) {
    let buf = noiseCache.get(ctx);
    if (!buf) {
      buf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      noiseCache.set(ctx, buf);
    }
    return buf;
  }

  const impulseCache = new WeakMap();
  function impulse(ctx) {
    let buf = impulseCache.get(ctx);
    if (!buf) {
      const seconds = 2.2;
      const length = Math.floor(ctx.sampleRate * seconds);
      buf = ctx.createBuffer(2, length, ctx.sampleRate);
      for (let c = 0; c < 2; c++) {
        const data = buf.getChannelData(c);
        for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, 3.2);
      }
      impulseCache.set(ctx, buf);
    }
    return buf;
  }

  function noise(ctx, t, duration) {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer(ctx);
    src.start(t, Math.random() * 0.5, duration);
    return src;
  }

  function filter(ctx, type, frequency, q) {
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = frequency;
    if (q != null) f.Q.value = q;
    return f;
  }

  // Exponential decay from `peak` at t to silence at t + decay.
  function hitEnvelope(ctx, t, peak, decay) {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    return g;
  }

  // ---- Drums --------------------------------------------------------------

  const DRUM_SYNTHS = {
    kick(ctx, out, t) {
      const o = ctx.createOscillator();
      o.frequency.setValueAtTime(160, t);
      o.frequency.exponentialRampToValueAtTime(42, t + 0.13);
      const g = hitEnvelope(ctx, t, 1, 0.5);
      o.connect(g).connect(out);
      o.start(t);
      o.stop(t + 0.55);
      const click = noise(ctx, t, 0.02);
      click.connect(filter(ctx, 'highpass', 2500)).connect(hitEnvelope(ctx, t, 0.25, 0.015)).connect(out);
    },
    snare(ctx, out, t) {
      const n = noise(ctx, t, 0.25);
      n.connect(filter(ctx, 'highpass', 1200)).connect(hitEnvelope(ctx, t, 0.7, 0.2)).connect(out);
      const o = ctx.createOscillator();
      o.type = 'triangle';
      o.frequency.setValueAtTime(190, t);
      o.frequency.exponentialRampToValueAtTime(140, t + 0.1);
      o.connect(hitEnvelope(ctx, t, 0.55, 0.12)).connect(out);
      o.start(t);
      o.stop(t + 0.15);
    },
    clap(ctx, out, t) {
      const n = noise(ctx, t, 0.3);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      for (let k = 0; k < 3; k++) {
        const tt = t + k * 0.011;
        g.gain.setValueAtTime(0.8, tt);
        g.gain.exponentialRampToValueAtTime(0.08, tt + 0.01);
      }
      g.gain.setValueAtTime(0.7, t + 0.034);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.26);
      n.connect(filter(ctx, 'bandpass', 1400, 0.9)).connect(g).connect(out);
    },
    hat(ctx, out, t) {
      const n = noise(ctx, t, 0.08);
      n.connect(filter(ctx, 'highpass', 7000)).connect(hitEnvelope(ctx, t, 0.32, 0.055)).connect(out);
    },
    openhat(ctx, out, t) {
      const n = noise(ctx, t, 0.4);
      n.connect(filter(ctx, 'highpass', 6500)).connect(hitEnvelope(ctx, t, 0.28, 0.34)).connect(out);
    },
    tom(ctx, out, t) {
      const o = ctx.createOscillator();
      o.frequency.setValueAtTime(210, t);
      o.frequency.exponentialRampToValueAtTime(105, t + 0.28);
      o.connect(hitEnvelope(ctx, t, 0.85, 0.36)).connect(out);
      o.start(t);
      o.stop(t + 0.4);
    },
  };

  function playDrum(ctx, out, id, t) {
    const fn = DRUM_SYNTHS[id];
    if (fn) fn(ctx, out, t);
  }

  // ---- Instruments --------------------------------------------------------
  // osc: oscillator layers ({ type, mult, detune, gain }).
  // env: attack, decay (seconds), sustain (0..1 of peak), release (seconds).
  // filter: lowpass start frequency; `to` and `time` sweep it after the attack.

  const SPECS = {
    pluck: { osc: [{ type: 'sawtooth' }, { type: 'square', detune: 7, gain: 0.35 }], filter: { freq: 3400, to: 500, time: 0.3, q: 2 }, env: { a: 0.003, d: 0.4, s: 0, r: 0.15 }, gain: 0.3 },
    keys: { osc: [{ type: 'triangle' }, { type: 'sine', mult: 2, gain: 0.35 }, { type: 'sine', mult: 4, gain: 0.08 }], filter: { freq: 4200, q: 0.5 }, env: { a: 0.004, d: 1.1, s: 0.12, r: 0.3 }, gain: 0.5 },
    lead: { osc: [{ type: 'sawtooth', detune: -7 }, { type: 'sawtooth', detune: 7 }], filter: { freq: 2600, q: 3 }, env: { a: 0.012, d: 0.25, s: 0.7, r: 0.12 }, gain: 0.2 },
    pad: { osc: [{ type: 'sawtooth', detune: -12 }, { type: 'sawtooth' }, { type: 'sawtooth', detune: 12 }], filter: { freq: 1500, q: 0.7 }, env: { a: 0.3, d: 0.6, s: 0.8, r: 1 }, gain: 0.13 },
    bell: { fm: { ratio: 3.5, index: 3.2 }, env: { a: 0.002, d: 1.8, s: 0, r: 0.7 }, gain: 0.32 },
    organ: { osc: [{ type: 'sine' }, { type: 'sine', mult: 2, gain: 0.55 }, { type: 'sine', mult: 3, gain: 0.3 }, { type: 'sine', mult: 4, gain: 0.18 }], env: { a: 0.008, d: 0.1, s: 0.9, r: 0.07 }, gain: 0.22 },
    chip: { osc: [{ type: 'square' }], filter: { freq: 6000, q: 0.3 }, env: { a: 0.002, d: 0.14, s: 0.55, r: 0.05 }, gain: 0.15 },
    sub: { osc: [{ type: 'sine' }, { type: 'triangle', gain: 0.25 }], env: { a: 0.006, d: 0.3, s: 0.85, r: 0.09 }, gain: 0.6 },
    saw: { osc: [{ type: 'sawtooth' }, { type: 'sine', mult: 0.5, gain: 0.5 }], filter: { freq: 1000, to: 240, time: 0.25, q: 6 }, env: { a: 0.004, d: 0.3, s: 0.65, r: 0.08 }, gain: 0.38 },
    square: { osc: [{ type: 'square' }, { type: 'sine', mult: 0.5, gain: 0.4 }], filter: { freq: 1400, q: 1 }, env: { a: 0.003, d: 0.2, s: 0.6, r: 0.06 }, gain: 0.26 },
    pluckbass: { osc: [{ type: 'sawtooth' }, { type: 'square', gain: 0.5 }], filter: { freq: 2000, to: 220, time: 0.18, q: 4 }, env: { a: 0.002, d: 0.35, s: 0, r: 0.1 }, gain: 0.42 },
  };

  // Starts a note and returns { release(time) }. Call release once, with the
  // time the key goes up; the note fades out over the instrument's release.
  function startVoice(ctx, out, instrument, freq, t, velocity) {
    const spec = SPECS[instrument] || SPECS.pluck;
    const env = spec.env;
    const peak = spec.gain * (velocity == null ? 1 : velocity);
    const amp = ctx.createGain();
    const sources = [];
    let head = amp;

    if (spec.filter) {
      const f = filter(ctx, 'lowpass', spec.filter.freq, spec.filter.q);
      if (spec.filter.to) {
        f.frequency.setValueAtTime(spec.filter.freq, t);
        f.frequency.setTargetAtTime(spec.filter.to, t + env.a, spec.filter.time / 3);
      }
      f.connect(amp);
      head = f;
    }

    if (spec.fm) {
      const carrier = ctx.createOscillator();
      const mod = ctx.createOscillator();
      const depth = ctx.createGain();
      carrier.frequency.value = freq;
      mod.frequency.value = freq * spec.fm.ratio;
      depth.gain.setValueAtTime(freq * spec.fm.index, t);
      depth.gain.setTargetAtTime(freq * 0.2, t, env.d / 3);
      mod.connect(depth).connect(carrier.frequency);
      carrier.connect(head);
      sources.push(carrier, mod);
    } else {
      for (const layer of spec.osc) {
        const o = ctx.createOscillator();
        o.type = layer.type;
        o.frequency.value = freq * (layer.mult || 1);
        if (layer.detune) o.detune.value = layer.detune;
        if (layer.gain != null && layer.gain !== 1) {
          const lg = ctx.createGain();
          lg.gain.value = layer.gain;
          o.connect(lg).connect(head);
        } else {
          o.connect(head);
        }
        sources.push(o);
      }
    }

    const g = amp.gain;
    g.setValueAtTime(0, t);
    g.linearRampToValueAtTime(peak, t + env.a);
    g.setTargetAtTime(peak * env.s, t + env.a, env.d / 3);
    amp.connect(out);
    for (const s of sources) s.start(t);
    sources[0].onended = () => amp.disconnect();

    let released = false;
    // Notes with no sustain stop by themselves after their decay.
    const naturalEnd = env.s === 0 ? t + env.a + env.d * 2 : Infinity;
    if (naturalEnd < Infinity) for (const s of sources) s.stop(naturalEnd + env.r);

    return {
      release(when) {
        if (released) return;
        released = true;
        const at = Math.max(when, t);
        if (at < t + env.a) {
          // Still in the attack: hold the level it reached, then fade.
          const level = peak * ((at - t) / env.a);
          g.cancelScheduledValues(at);
          g.setValueAtTime(level, at);
        }
        g.setTargetAtTime(0, at, env.r / 4);
        const end = Math.min(naturalEnd + env.r, at + env.r * 1.6 + 0.05);
        for (const s of sources) {
          try {
            s.stop(end);
          } catch (err) {
            // already stopped
          }
        }
      },
    };
  }

  // ---- Mixer --------------------------------------------------------------

  // Builds the mixing graph in `ctx`, ending at `destination`.
  function createMixer(ctx, destination) {
    const master = ctx.createGain();
    master.gain.value = 0.85;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.knee.value = 12;
    comp.ratio.value = 4;
    comp.attack.value = 0.004;
    comp.release.value = 0.2;
    master.connect(comp).connect(destination);

    const reverbIn = ctx.createGain();
    const reverb = ctx.createConvolver();
    reverb.buffer = impulse(ctx);
    const reverbOut = ctx.createGain();
    reverbIn.connect(reverb).connect(reverbOut).connect(master);

    const echoIn = ctx.createGain();
    const delay = ctx.createDelay(2);
    const feedback = ctx.createGain();
    const tone = filter(ctx, 'lowpass', 2800);
    feedback.gain.value = 0.38;
    echoIn.connect(delay).connect(tone).connect(feedback).connect(delay);
    tone.connect(master);
    tone.connect(reverbIn);

    function bus(reverbSend) {
      const g = ctx.createGain();
      g.connect(master);
      const send = ctx.createGain();
      send.gain.value = reverbSend;
      g.connect(send).connect(reverbIn);
      return g;
    }

    // `keys` is the live keyboard: it sounds like the melody but ignores Mute.
    const tracks = { drums: bus(0.12), melody: bus(0.9), bass: bus(0.05), keys: bus(0.9) };
    const melodyEcho = ctx.createGain();
    tracks.melody.connect(melodyEcho).connect(echoIn);
    tracks.keys.connect(melodyEcho);

    return {
      tracks,
      output: comp,
      // Applies a song's mix settings at `time` (now when omitted).
      apply(song, time) {
        // Live changes glide; a render sets its levels outright at the start.
        const live = time == null;
        const t = live ? ctx.currentTime : time;
        const set = (param, value) => (live ? param.setTargetAtTime(value, t, 0.02) : param.setValueAtTime(value, t));
        for (const id of ['drums', 'melody', 'bass']) {
          const part = song[id];
          set(tracks[id].gain, part.mute ? 0 : part.volume * part.volume * 1.2);
        }
        set(tracks.keys.gain, song.melody.volume * song.melody.volume * 1.2);
        set(reverbOut.gain, song.reverb * 0.9);
        set(melodyEcho.gain, song.melody.echo * 0.6);
        delay.delayTime.setValueAtTime(M.stepDuration(song.bpm) * 3, t);
      },
    };
  }

  // ---- Sequencing ---------------------------------------------------------

  // Plays every note of one step of `song` at audio time t.
  function scheduleStep(ctx, mixer, song, step, t) {
    const d = M.stepDuration(song.bpm);
    for (const drum of M.DRUMS) {
      if (song.drums.grid[drum.id][step]) playDrum(ctx, mixer.tracks.drums, drum.id, t);
    }
    for (const track of ['melody', 'bass']) {
      const part = song[track];
      const rows = M.rowCount(song.scale, M.PITCHED[track].octaves);
      const gate = d * part.length * 0.92;
      for (let row = 0; row < rows; row++) {
        if (!part.grid[row][step]) continue;
        const midi = M.midiForRow(song.key, song.scale, part.octave, row);
        startVoice(ctx, mixer.tracks[track], part.instrument, M.midiToFreq(midi), t).release(t + gate);
      }
    }
  }

  // Renders `song` (repeated song.loops times) to an AudioBuffer.
  function renderSong(song, sampleRate) {
    const rate = sampleRate || 44100;
    const loop = M.loopDuration(song);
    const seconds = loop * song.loops + 3;
    const Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const ctx = new Offline(2, Math.ceil(seconds * rate), rate);
    const mixer = createMixer(ctx, ctx.destination);
    mixer.apply(song, 0);
    for (let l = 0; l < song.loops; l++) {
      for (let s = 0; s < song.steps; s++) {
        scheduleStep(ctx, mixer, song, s, 0.02 + l * loop + M.stepTime(s, song.bpm, song.swing));
      }
    }
    return ctx.startRendering();
  }

  // Renders `song` with trailing silence trimmed: { channels, sampleRate }.
  async function renderTrimmed(song) {
    const buffer = await renderSong(song);
    const channels = [buffer.getChannelData(0), buffer.getChannelData(1)];
    const keep = window.TuneLab.wav.trimmedLength(channels, Math.ceil(M.songDuration(song) * buffer.sampleRate));
    const fade = Math.min(keep, Math.floor(buffer.sampleRate * 0.05));
    const trimmed = channels.map((ch) => {
      const out = ch.slice(0, keep);
      for (let i = 0; i < fade; i++) out[keep - 1 - i] *= i / fade;
      return out;
    });
    return { channels: trimmed, sampleRate: buffer.sampleRate };
  }

  // Renders `song` to a WAV Blob.
  async function renderWav(song) {
    const { channels, sampleRate } = await renderTrimmed(song);
    return new Blob([window.TuneLab.wav.encodeWav(channels, sampleRate)], { type: 'audio/wav' });
  }

  const LAME_URL = 'https://cdnjs.cloudflare.com/ajax/libs/lamejs/1.2.1/lame.min.js';

  // Renders `song` to an MP3 Blob (192 kbps stereo). The encoder library
  // loads the first time. It runs in short slices so the page stays responsive.
  async function renderMp3(song) {
    const [{ channels, sampleRate }] = await Promise.all([renderTrimmed(song), window.TuneLab.core.loadScript(LAME_URL)]);
    if (!window.lamejs || !window.lamejs.Mp3Encoder) throw new Error('The MP3 encoder didn\'t load.');
    const wav = window.TuneLab.wav;
    const left = wav.toInt16(channels[0]);
    const right = wav.toInt16(channels[1]);
    const encoder = new window.lamejs.Mp3Encoder(2, sampleRate, 192);
    const parts = [];
    const CHUNK = 1152;
    let sliceStart = Date.now();
    for (let i = 0; i < left.length; i += CHUNK) {
      const out = encoder.encodeBuffer(left.subarray(i, i + CHUNK), right.subarray(i, i + CHUNK));
      if (out.length) parts.push(new Uint8Array(out));
      if (Date.now() - sliceStart > 40) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        sliceStart = Date.now();
      }
    }
    const end = encoder.flush();
    if (end.length) parts.push(new Uint8Array(end));
    return new Blob(parts, { type: 'audio/mpeg' });
  }

  Object.assign(exports, {
    playDrum,
    startVoice,
    createMixer,
    scheduleStep,
    renderSong,
    renderWav,
    renderMp3,
  });
})((window.TuneLab = window.TuneLab || {}).synth = {});
