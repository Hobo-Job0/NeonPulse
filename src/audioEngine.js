/**
 * 4-Stem Web Audio Engine & Beatmap Auto-Charter
 *
 * Supports:
 *   1. Built-in cyberpunk synth tracks rendered offline into 4 real stems
 *      (drums, bass, keys, lead) for sample-accurate playback & per-stem miss ducking.
 *   2. Drag-and-drop 4-Stem Folders (e.g., Demucs exports: drums, bass, other/keys, vocals/lead)
 *      with per-stem onset detection + Smart Bass Boost so Bass always stays fun!
 *   3. Drag-and-drop Single MP3/WAV with multi-band frequency analysis.
 */

import { DIFFICULTIES, STEM_BALANCE_DEFAULTS } from './config.js';

function midiToFreq(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * Built-in cyberpunk tracks metadata + musical patterns
 */
export const BUILTIN_TRACKS = [
  {
    id: 'neon-overdrive',
    title: 'NEON OVERDRIVE',
    artist: 'ANTIGRAVITY SYNTH',
    bpm: 118,
    bars: 24,
    rootMidi: 45, // A2 minor
    scale: [0, 3, 5, 7, 10, 12, 15, 17],
    chordProg: [
      [57, 60, 64], // Am
      [53, 57, 60], // F
      [55, 59, 62], // G
      [52, 55, 59], // Em
    ],
    bassRoots: [45, 41, 43, 40],
    leadPattern: [7, -1, 5, 4, -1, 5, 3, -1, 4, -1, 2, 0, -1, 2, 3, 5],
    style: 'synthwave',
  },
  {
    id: 'cyberdrift',
    title: 'CYBERDRIFT // 2099',
    artist: 'ANTIGRAVITY SYNTH',
    bpm: 126,
    bars: 24,
    rootMidi: 43, // G2 minor
    scale: [0, 2, 3, 5, 7, 10, 12, 14],
    chordProg: [
      [55, 58, 62], // Gm
      [51, 55, 58], // Eb
      [53, 57, 60], // F
      [50, 53, 57], // Dm
    ],
    bassRoots: [43, 39, 41, 38],
    leadPattern: [6, 5, -1, 4, 6, -1, 7, 5, 4, -1, 2, 3, 4, -1, 5, -1],
    style: 'electro',
  },
  {
    id: 'midnight-grid',
    title: 'MIDNIGHT GRID',
    artist: 'ANTIGRAVITY SYNTH',
    bpm: 104,
    bars: 20,
    rootMidi: 48, // C3 minor
    scale: [0, 3, 5, 7, 10, 12, 15, 19],
    chordProg: [
      [60, 63, 67], // Cm
      [56, 60, 63], // Ab
      [58, 62, 65], // Bb
      [55, 58, 62], // Gm
    ],
    bassRoots: [48, 44, 46, 43],
    leadPattern: [5, -1, -1, 4, 3, -1, 5, -1, 6, -1, 5, 3, 2, -1, 0, -1],
    style: 'chillwave',
  },
];

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.masterAnalyser = null;
    this.stemGains = [];
    this.stemAnalysers = [];
    this.activeSources = [];

    this.duckStemOnMiss = STEM_BALANCE_DEFAULTS.duckStemOnMiss;
    this.boostSparseBass = STEM_BALANCE_DEFAULTS.boostSparseBass;

    this.isPlaying = false;
    this.startAudioTime = 0;
    this.duration = 0;
    this.stemDuckState = [false, false, false, false];
    this.stemLevels = [0, 0, 0, 0];

    this.loadedTracks = new Map(); // trackId -> { buffers: [4], duration, events, meta }
    this.customTracks = [];
    this.spectrumData = new Uint8Array(64);
    this._stemTempBuf = new Uint8Array(32);
  }

  ensureContext() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AudioCtx();

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.88;

      this.masterAnalyser = this.ctx.createAnalyser();
      this.masterAnalyser.fftSize = 128;
      this.masterAnalyser.smoothingTimeConstant = 0.78;

      this.masterGain.connect(this.masterAnalyser);
      this.masterAnalyser.connect(this.ctx.destination);

      this.stemGains = [];
      this.stemAnalysers = [];
      for (let i = 0; i < 4; i++) {
        const g = this.ctx.createGain();
        g.gain.value = 1.0;
        const an = this.ctx.createAnalyser();
        an.fftSize = 64;
        g.connect(an);
        an.connect(this.masterGain);
        this.stemGains.push(g);
        this.stemAnalysers.push(an);
      }
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume();
    }
    return this.ctx;
  }

  /**
   * Play a crisp futuristic hit-confirm / miss SFX
   */
  playHitSfx(lane, quality) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    const baseFreqs = [220, 330, 523.25, 659.25];
    if (quality === 'miss') {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(115, now);
      osc.frequency.exponentialRampToValueAtTime(62, now + 0.12);
      gain.gain.setValueAtTime(0.11, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
    } else {
      osc.type = 'triangle';
      const f = baseFreqs[lane] * (quality === 'perfect' ? 2.0 : 1.5);
      osc.frequency.setValueAtTime(f, now);
      osc.frequency.exponentialRampToValueAtTime(f * 1.25, now + 0.06);
      gain.gain.setValueAtTime(quality === 'perfect' ? 0.09 : 0.06, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
    }

    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.14);
  }

  /**
   * Render a built-in cyberpunk track into 4 real AudioBuffer stems (cached)
   */
  async prepareBuiltInTrack(trackMeta) {
    this.ensureContext();
    if (this.loadedTracks.has(trackMeta.id)) {
      return this.loadedTracks.get(trackMeta.id);
    }

    const sampleRate = 44100;
    const beatSec = 60 / trackMeta.bpm;
    const stepSec = beatSec / 4; // 16th note
    const totalSteps = trackMeta.bars * 16;
    const leadInSec = 2.0; // clean runway before beat 1
    const duration = leadInSec + totalSteps * stepSec + 2.2;
    const frameCount = Math.ceil(duration * sampleRate);

    const rawEvents = [[], [], [], []]; // per-lane musical events { time, duration, strength }

    // Helper to create 4 OfflineAudioContexts (one per stem!)
    const renderStem = async (laneIndex, buildFn) => {
      const offCtx = new OfflineAudioContext(2, frameCount, sampleRate);
      buildFn(offCtx, leadInSec, stepSec, beatSec, totalSteps, rawEvents[laneIndex]);
      return await offCtx.startRendering();
    };

    // STEM 0: DRUMS (Kick, Snare, Hi-Hat)
    const drumsBuf = await renderStem(0, (ctx, t0, step, beat, steps, ev) => {
      // Pre-build noise buffer for snare/hats
      const noiseLen = Math.floor(ctx.sampleRate * 0.25);
      const noiseBuf = ctx.createBuffer(1, noiseLen, ctx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      for (let i = 0; i < noiseLen; i++) data[i] = Math.random() * 2 - 1;

      for (let s = 0; s < steps; s++) {
        const bar = Math.floor(s / 16);
        const stepInBar = s % 16;
        const t = t0 + s * step;
        const energy = bar >= 2 ? 1.0 : 0.7;

        // Kick on 0, 4, 8, 12 (+ syncopation in electro)
        const isKick =
          stepInBar === 0 ||
          stepInBar === 8 ||
          (trackMeta.style !== 'chillwave' && (stepInBar === 4 || stepInBar === 12)) ||
          (trackMeta.style === 'electro' && stepInBar === 10 && bar % 2 === 1);

        if (isKick) {
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(145, t);
          osc.frequency.exponentialRampToValueAtTime(42, t + 0.13);
          g.gain.setValueAtTime(0.75 * energy, t);
          g.gain.exponentialRampToValueAtTime(0.001, t + 0.19);
          osc.connect(g);
          g.connect(ctx.destination);
          osc.start(t);
          osc.stop(t + 0.2);

          ev.push({ time: t, duration: 0, strength: 1.0 });
        }

        // Snare on 4 & 12
        if ((stepInBar === 4 || stepInBar === 12) && bar >= 1) {
          const src = ctx.createBufferSource();
          src.buffer = noiseBuf;
          const filter = ctx.createBiquadFilter();
          filter.type = 'bandpass';
          filter.frequency.value = 1800;
          const g = ctx.createGain();
          g.gain.setValueAtTime(0.38 * energy, t);
          g.gain.exponentialRampToValueAtTime(0.001, t + 0.17);
          src.connect(filter);
          filter.connect(g);
          g.connect(ctx.destination);
          src.start(t);
          src.stop(t + 0.18);

          if (!isKick) ev.push({ time: t, duration: 0, strength: 0.9 });
        }

        // Crisp hi-hat on 8ths
        if (stepInBar % 2 === 0 && bar >= 2) {
          const src = ctx.createBufferSource();
          src.buffer = noiseBuf;
          const hp = ctx.createBiquadFilter();
          hp.type = 'highpass';
          hp.frequency.value = 7500;
          const g = ctx.createGain();
          g.gain.setValueAtTime(stepInBar % 4 === 2 ? 0.14 : 0.07, t);
          g.gain.exponentialRampToValueAtTime(0.001, t + 0.045);
          src.connect(hp);
          hp.connect(g);
          g.connect(ctx.destination);
          src.start(t);
          src.stop(t + 0.05);
        }
      }
    });

    // STEM 1: BASS / GROOVE (Lively synthwave octave-jumping bass!)
    const bassBuf = await renderStem(1, (ctx, t0, step, beat, steps, ev) => {
      for (let s = 0; s < steps; s++) {
        const bar = Math.floor(s / 16);
        const stepInBar = s % 16;
        const t = t0 + s * step;
        const chordIdx = bar % trackMeta.bassRoots.length;
        const root = trackMeta.bassRoots[chordIdx];

        // Driving 8th-note synthwave bass pattern with octave jumps + holds
        const playHit =
          stepInBar === 0 ||
          stepInBar === 3 ||
          stepInBar === 6 ||
          stepInBar === 8 ||
          stepInBar === 11 ||
          stepInBar === 14;

        if (playHit) {
          const octaveJump = stepInBar === 6 || stepInBar === 14 ? 12 : 0;
          const noteLen = stepInBar === 0 || stepInBar === 8 ? step * 2.4 : step * 1.5;

          const osc = ctx.createOscillator();
          const oscSub = ctx.createOscillator();
          const filter = ctx.createBiquadFilter();
          const g = ctx.createGain();

          osc.type = 'sawtooth';
          oscSub.type = 'triangle';
          const freq = midiToFreq(root + octaveJump);
          osc.frequency.setValueAtTime(freq, t);
          oscSub.frequency.setValueAtTime(freq * 0.5, t);

          filter.type = 'lowpass';
          filter.frequency.setValueAtTime(980, t);
          filter.frequency.exponentialRampToValueAtTime(240, t + noteLen);
          filter.Q.value = 4.0;

          g.gain.setValueAtTime(0.34, t);
          g.gain.exponentialRampToValueAtTime(0.001, t + noteLen);

          osc.connect(filter);
          oscSub.connect(filter);
          filter.connect(g);
          g.connect(ctx.destination);

          osc.start(t);
          oscSub.start(t);
          osc.stop(t + noteLen + 0.02);
          oscSub.stop(t + noteLen + 0.02);

          // Add chart event on strong groove pulses (with hold beams on beat 1!)
          if (stepInBar === 0 || stepInBar === 6 || stepInBar === 8 || stepInBar === 14) {
            const isHold = stepInBar === 0 && bar % 2 === 1;
            ev.push({
              time: t,
              duration: isHold ? step * 3.0 : 0,
              strength: stepInBar === 0 || stepInBar === 8 ? 1.0 : 0.78,
            });
          }
        }
      }
    });

    // STEM 2: KEYS / SYNTH ARPEGGIO & CHORDS
    const keysBuf = await renderStem(2, (ctx, t0, step, beat, steps, ev) => {
      for (let s = 0; s < steps; s++) {
        const bar = Math.floor(s / 16);
        const stepInBar = s % 16;
        const t = t0 + s * step;
        const chord = trackMeta.chordProg[bar % trackMeta.chordProg.length];

        // Shimmering synth stabs + arp notes
        if (stepInBar === 0 || stepInBar === 4 || stepInBar === 10 || (bar >= 4 && stepInBar === 14)) {
          const dur = stepInBar === 0 ? step * 3.2 : step * 1.8;
          chord.forEach((midi, idx) => {
            const osc = ctx.createOscillator();
            const filter = ctx.createBiquadFilter();
            const g = ctx.createGain();
            osc.type = idx === 1 ? 'square' : 'sawtooth';
            osc.frequency.setValueAtTime(midiToFreq(midi + (stepInBar === 10 ? 12 : 0)), t);
            osc.detune.value = (idx - 1) * 7;

            filter.type = 'lowpass';
            filter.frequency.setValueAtTime(2400, t);
            filter.frequency.exponentialRampToValueAtTime(600, t + dur);

            g.gain.setValueAtTime(0.095, t);
            g.gain.exponentialRampToValueAtTime(0.001, t + dur);

            osc.connect(filter);
            filter.connect(g);
            g.connect(ctx.destination);
            osc.start(t);
            osc.stop(t + dur + 0.02);
          });

          ev.push({
            time: t,
            duration: stepInBar === 0 && bar % 4 === 2 ? step * 2.5 : 0,
            strength: stepInBar === 0 || stepInBar === 4 ? 0.95 : 0.75,
          });
        }
      }
    });

    // STEM 3: LEAD / MELODY
    const leadBuf = await renderStem(3, (ctx, t0, step, beat, steps, ev) => {
      for (let s = 0; s < steps; s++) {
        const bar = Math.floor(s / 16);
        if (bar < 2) continue; // Lead enters dramatically on bar 3!
        const stepInBar = s % 16;
        const deg = trackMeta.leadPattern[stepInBar];
        if (deg < 0) continue;

        const t = t0 + s * step;
        const scaleOffset = trackMeta.scale[deg % trackMeta.scale.length];
        const midi = trackMeta.rootMidi + 24 + scaleOffset + (bar % 4 === 3 ? 2 : 0);
        const dur = step * 1.85;

        const osc1 = ctx.createOscillator();
        const osc2 = ctx.createOscillator();
        const filter = ctx.createBiquadFilter();
        const g = ctx.createGain();

        osc1.type = 'sawtooth';
        osc2.type = 'square';
        const freq = midiToFreq(midi);
        osc1.frequency.setValueAtTime(freq, t);
        osc2.frequency.setValueAtTime(freq * 1.004, t);

        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(3600, t);
        filter.frequency.exponentialRampToValueAtTime(1100, t + dur);

        g.gain.setValueAtTime(0.14, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + dur);

        osc1.connect(filter);
        osc2.connect(filter);
        filter.connect(g);
        g.connect(ctx.destination);

        osc1.start(t);
        osc2.start(t);
        osc1.stop(t + dur + 0.02);
        osc2.stop(t + dur + 0.02);

        ev.push({
          time: t,
          duration: 0,
          strength: stepInBar % 4 === 0 ? 1.0 : 0.8,
        });
      }
    });

    const packed = {
      id: trackMeta.id,
      meta: trackMeta,
      buffers: [drumsBuf, bassBuf, keysBuf, leadBuf],
      duration,
      rawEvents,
      isCustom: false,
      isSingleMix: false,
    };

    this.loadedTracks.set(trackMeta.id, packed);
    return packed;
  }

  /**
   * Load 1..4 user-dropped audio files (Demucs 4-stems OR a single MP3/WAV)
   */
  async loadCustomFiles(fileList, onStatus = () => {}) {
    const ctx = this.ensureContext();
    const files = Array.from(fileList).filter((f) => f.type.startsWith('audio/') || /\.(mp3|wav|ogg|flac|m4a)$/i.test(f.name));
    if (files.length === 0) {
      throw new Error('No supported audio files found (MP3, WAV, OGG, FLAC).');
    }

    onStatus(`Decoding ${files.length} audio file(s)…`);

    // Case A: Single MP3/WAV file -> split frequency bands for charting, play original cleanly
    if (files.length === 1) {
      const file = files[0];
      const arrBuf = await file.arrayBuffer();
      const mainBuf = await ctx.decodeAudioData(arrBuf);
      onStatus('Analyzing 4 frequency bands (Drums, Bass, Keys, Lead)…');

      const rawEvents = await this._analyzeSingleMixInto4Lanes(mainBuf);
      const cleanName = file.name.replace(/\.[^.]+$/, '').toUpperCase().slice(0, 28);
      const id = `custom-${Date.now()}`;

      const packed = {
        id,
        meta: {
          id,
          title: cleanName,
          artist: 'CUSTOM MP3 (AUTO-4-BAND)',
          bpm: this._estimateBpm(rawEvents[0]),
          isCustom: true,
        },
        // Play main audio on slot 0 and silent placeholders for 1..3 (or split gain)
        buffers: [mainBuf, null, null, null],
        duration: mainBuf.duration,
        rawEvents,
        slotNames: [file.name, 'Auto Sub-Bass', 'Auto Mid-Keys', 'Auto High-Lead'],
        isCustom: true,
        isSingleMix: true,
      };

      this.loadedTracks.set(id, packed);
      this.customTracks.unshift(packed);
      const saved = await this._saveCustomTrackToServer(packed, [file, null, null, null], onStatus);
      const saveLoc = packed.savedOnDisk ? 'songs/' : 'browser storage';
      onStatus(
        saved
          ? `Saved to ${saveLoc} & ready! (${rawEvents.flat().length} notes from "${cleanName}")`
          : `Ready! Generated ${rawEvents.flat().length} notes from "${cleanName}".`
      );
      return packed;
    }

    // Case B: Multi-file 4-Stem Folder (Demucs-ready!)
    const assigned = [null, null, null, null]; // [drums, bass, keys/other, lead/vocals]
    const unmatched = [];

    for (const f of files) {
      const n = f.name.toLowerCase();
      if (!assigned[0] && /(drum|perc|kick|beat|rhythm)/.test(n)) assigned[0] = f;
      else if (!assigned[1] && /(bass|sub|low)/.test(n)) assigned[1] = f;
      else if (!assigned[2] && /(key|piano|synth|other|chord|pad|inst)/.test(n)) assigned[2] = f;
      else if (!assigned[3] && /(vocal|lead|guitar|melody|voice|vox)/.test(n)) assigned[3] = f;
      else unmatched.push(f);
    }

    // Fill any empty slots with remaining files
    for (let i = 0; i < 4; i++) {
      if (!assigned[i] && unmatched.length > 0) {
        assigned[i] = unmatched.shift();
      }
    }

    const buffers = [null, null, null, null];
    const slotNames = ['—', '—', '—', '—'];
    let maxDuration = 0;

    for (let i = 0; i < 4; i++) {
      if (!assigned[i]) continue;
      slotNames[i] = assigned[i].name;
      onStatus(`Decoding stem ${i + 1}/4: ${assigned[i].name}…`);
      const arrBuf = await assigned[i].arrayBuffer();
      buffers[i] = await ctx.decodeAudioData(arrBuf);
      maxDuration = Math.max(maxDuration, buffers[i].duration);
    }

    onStatus('Analyzing per-stem beats & Smart Bass Groove…');
    const rawEvents = [0, 1, 2, 3].map((lane) => {
      if (!buffers[lane]) return [];
      // Slightly more sensitive onset detection for Bass (lane 1) & Lead (lane 3)
      const sensitivity = lane === 1 ? 1.25 : lane === 0 ? 1.55 : 1.4;
      const detectHolds = lane === 1 || lane === 2;
      return this._detectOnsetsFromBuffer(buffers[lane], sensitivity, detectHolds);
    });

    // Guess a nice title from folder or first filename
    const sampleName = files[0].webkitRelativePath
      ? files[0].webkitRelativePath.split('/')[0]
      : files[0].name.replace(/(drums|bass|other|vocals|keys|lead|guitar)[_\-\s]*/gi, '').replace(/\.[^.]+$/, '');
    const title = (sampleName.trim() || 'CUSTOM 4-STEM TRACK').toUpperCase().slice(0, 28);
    const id = `custom-stems-${Date.now()}`;

    const packed = {
      id,
      meta: {
        id,
        title,
        artist: 'CUSTOM 4-STEM MIX',
        bpm: this._estimateBpm(rawEvents[0].length > 10 ? rawEvents[0] : rawEvents.flat()),
        isCustom: true,
      },
      buffers,
      duration: maxDuration,
      rawEvents,
      slotNames,
      isCustom: true,
      isSingleMix: false,
    };

    this.loadedTracks.set(id, packed);
    this.customTracks.unshift(packed);
    const saved = await this._saveCustomTrackToServer(packed, assigned, onStatus);
    const saveLoc = packed.savedOnDisk ? 'songs/' : 'browser storage';
    onStatus(
      saved
        ? `Saved 4-stem track to ${saveLoc}! (${rawEvents.map((e) => e.length).join(' / ')} events)`
        : `4-Stem Track Ready! (${rawEvents.map((e) => e.length).join(' / ')} events)`
    );
    return packed;
  }

  _isLocalServerHost() {
    if (typeof window === 'undefined') return false;
    const h = window.location.hostname;
    return h === 'localhost' || h === '127.0.0.1' || h === '[::1]';
  }

  _openSongDb() {
    return new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('IndexedDB unavailable'));
        return;
      }
      const req = indexedDB.open('neonpulse2-songs', 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('tracks')) {
          db.createObjectStore('tracks', { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async _saveTrackToIdb(packed, slotFiles) {
    try {
      const db = await this._openSongDb();
      const blobs = await Promise.all(
        slotFiles.map(async (f) => {
          if (!f) return null;
          return { name: f.name, type: f.type || 'audio/mpeg', data: await f.arrayBuffer() };
        })
      );
      await new Promise((resolve, reject) => {
        const tx = db.transaction('tracks', 'readwrite');
        tx.objectStore('tracks').put({
          id: packed.id,
          title: packed.meta.title,
          artist: packed.meta.artist,
          bpm: packed.meta.bpm,
          duration: packed.duration,
          isSingleMix: packed.isSingleMix,
          slotNames: packed.slotNames,
          createdAt: Date.now(),
          blobs,
        });
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
      packed.savedInBrowser = true;
      return true;
    } catch {
      return false;
    }
  }

  async _loadTracksFromIdb() {
    try {
      const db = await this._openSongDb();
      const records = await new Promise((resolve, reject) => {
        const tx = db.transaction('tracks', 'readonly');
        const req = tx.objectStore('tracks').getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
      });
      records.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      return records;
    } catch {
      return [];
    }
  }

  async _getIdbTrackRecord(trackId) {
    try {
      const db = await this._openSongDb();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction('tracks', 'readonly');
        const req = tx.objectStore('tracks').get(trackId);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      });
    } catch {
      return null;
    }
  }

  async _deleteTrackFromIdb(trackId) {
    try {
      const db = await this._openSongDb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction('tracks', 'readwrite');
        tx.objectStore('tracks').delete(trackId);
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      // ignore
    }
  }

  /**
   * Persist a loaded custom track (1-file or 4-stem set):
   * - On localhost with server.mjs -> saves to local songs/ folder
   * - On static web hosting (GitHub Pages / Firebase) -> saves privately in browser IndexedDB
   */
  async _saveCustomTrackToServer(packed, slotFiles, onStatus = () => {}) {
    if (this._isLocalServerHost()) {
      try {
        onStatus('Saving track to local songs/ folder…');
        const slotFilenames = slotFiles.map((f, idx) => {
          if (!f) return null;
          const ext = (f.name.match(/\.[^.]+$/) || ['.mp3'])[0].toLowerCase();
          const prefixes = ['drums', 'bass', 'keys', 'lead'];
          return packed.isSingleMix ? `mix${ext}` : `${prefixes[idx]}${ext}`;
        });

        const metaResp = await fetch('/api/songs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: packed.id,
            title: packed.meta.title,
            artist: packed.meta.artist,
            bpm: packed.meta.bpm,
            duration: packed.duration,
            isSingleMix: packed.isSingleMix,
            slotNames: packed.slotNames,
            files: slotFilenames,
          }),
        });
        if (metaResp.ok) {
          const metaJson = await metaResp.json();
          const savedId = metaJson.id || packed.id;

          let allOk = true;
          for (let i = 0; i < 4; i++) {
            const file = slotFiles[i];
            const destName = slotFilenames[i];
            if (!file || !destName) continue;
            const upResp = await fetch(
              `/api/songs/${encodeURIComponent(savedId)}/file/${encodeURIComponent(destName)}`,
              { method: 'PUT', body: file }
            );
            if (!upResp.ok) {
              allOk = false;
              break;
            }
          }

          if (allOk) {
            packed.savedOnDisk = true;
            packed.serverFiles = slotFilenames.map((name) =>
              name ? `/songs/${encodeURIComponent(savedId)}/${encodeURIComponent(name)}` : null
            );
            return true;
          }
        }
      } catch {
        // Fall through to browser IndexedDB storage
      }
    }

    onStatus('Saving track privately in your browser…');
    return await this._saveTrackToIdb(packed, slotFiles);
  }

  /**
   * Load metadata for all previously saved songs (local server songs/ OR browser IndexedDB)
   */
  async loadSavedSongsList() {
    let loadedFromServer = false;

    if (this._isLocalServerHost()) {
      try {
        const resp = await fetch('/api/songs', { cache: 'no-store' });
        if (resp.ok) {
          loadedFromServer = true;
          const data = await resp.json();
          const songs = Array.isArray(data.songs) ? data.songs : [];

          for (const s of songs) {
            if (this.customTracks.some((t) => t.id === s.id)) continue;
            const serverFiles = Array.isArray(s.files)
              ? s.files.map((name) =>
                  name ? `/songs/${encodeURIComponent(s.id)}/${encodeURIComponent(name)}` : null
                )
              : [null, null, null, null];

            this.customTracks.push({
              id: s.id,
              meta: {
                id: s.id,
                title: s.title || 'SAVED TRACK',
                artist: s.artist || (s.isSingleMix ? 'SAVED MP3 (AUTO-4-BAND)' : 'SAVED 4-STEM MIX'),
                bpm: s.bpm || 120,
                isCustom: true,
              },
              duration: s.duration || 0,
              slotNames: s.slotNames || ['—', '—', '—', '—'],
              isCustom: true,
              isSingleMix: Boolean(s.isSingleMix),
              savedOnDisk: true,
              needsDecode: true,
              serverFiles,
            });
          }
        }
      } catch {
        // Static host or server unavailable — load from browser IndexedDB below
      }
    }

    if (!loadedFromServer) {
      const idbRecords = await this._loadTracksFromIdb();
      for (const r of idbRecords) {
        if (this.customTracks.some((t) => t.id === r.id)) continue;
        this.customTracks.push({
          id: r.id,
          meta: {
            id: r.id,
            title: r.title || 'SAVED TRACK',
            artist: r.artist || (r.isSingleMix ? 'SAVED MP3 (BROWSER)' : 'SAVED 4-STEM (BROWSER)'),
            bpm: r.bpm || 120,
            isCustom: true,
          },
          duration: r.duration || 0,
          slotNames: r.slotNames || ['—', '—', '—', '—'],
          isCustom: true,
          isSingleMix: Boolean(r.isSingleMix),
          savedInBrowser: true,
          needsDecode: true,
        });
      }
    }

    return this.customTracks;
  }

  /**
   * Decode & analyze a saved song (from local songs/ or browser IndexedDB) on first launch
   */
  async ensureSavedTrackReady(trackMeta, onStatus = () => {}) {
    if (this.loadedTracks.has(trackMeta.id)) {
      return this.loadedTracks.get(trackMeta.id);
    }
    const ctx = this.ensureContext();

    // Case 1: Saved in browser IndexedDB (static hosting mode)
    if (trackMeta.savedInBrowser) {
      onStatus('Loading saved audio from browser storage…');
      const rec = await this._getIdbTrackRecord(trackMeta.id);
      if (!rec || !Array.isArray(rec.blobs)) {
        throw new Error('Saved browser track could not be found.');
      }

      if (trackMeta.isSingleMix) {
        const entry = rec.blobs.find(Boolean);
        if (!entry) throw new Error('Saved audio file is missing.');
        const mainBuf = await ctx.decodeAudioData(entry.data.slice(0));
        onStatus('Analyzing 4 frequency bands…');
        const rawEvents = await this._analyzeSingleMixInto4Lanes(mainBuf);
        const packed = {
          ...trackMeta,
          buffers: [mainBuf, null, null, null],
          duration: mainBuf.duration,
          rawEvents,
          needsDecode: false,
        };
        this.loadedTracks.set(trackMeta.id, packed);
        return packed;
      }

      const buffers = [null, null, null, null];
      let maxDuration = 0;
      for (let i = 0; i < 4; i++) {
        if (!rec.blobs[i]) continue;
        onStatus(`Decoding saved stem ${i + 1}/4…`);
        buffers[i] = await ctx.decodeAudioData(rec.blobs[i].data.slice(0));
        maxDuration = Math.max(maxDuration, buffers[i].duration);
      }
      if (!buffers.some(Boolean)) {
        throw new Error('Saved stem files could not be decoded.');
      }
      onStatus('Analyzing 4 saved stems…');
      const rawEvents = [0, 1, 2, 3].map((lane) => {
        if (!buffers[lane]) return [];
        const sensitivity = lane === 1 ? 1.25 : lane === 0 ? 1.55 : 1.4;
        const detectHolds = lane === 1 || lane === 2;
        return this._detectOnsetsFromBuffer(buffers[lane], sensitivity, detectHolds);
      });
      const packed = {
        ...trackMeta,
        buffers,
        duration: maxDuration,
        rawEvents,
        needsDecode: false,
      };
      this.loadedTracks.set(trackMeta.id, packed);
      return packed;
    }

    // Case 2: Saved on local Node server songs/ folder
    const urls = trackMeta.serverFiles || [];

    if (trackMeta.isSingleMix) {
      const url = urls.find(Boolean);
      if (!url) throw new Error('Saved audio file is missing.');
      onStatus('Loading saved MP3 from songs/…');
      const resp = await fetch(url);
      if (!resp.ok) throw new Error('Could not read saved audio file.');
      const arrBuf = await resp.arrayBuffer();
      const mainBuf = await ctx.decodeAudioData(arrBuf);
      onStatus('Analyzing 4 frequency bands…');
      const rawEvents = await this._analyzeSingleMixInto4Lanes(mainBuf);

      const packed = {
        ...trackMeta,
        buffers: [mainBuf, null, null, null],
        duration: mainBuf.duration,
        rawEvents,
        needsDecode: false,
      };
      this.loadedTracks.set(trackMeta.id, packed);
      return packed;
    }

    const buffers = [null, null, null, null];
    let maxDuration = 0;
    for (let i = 0; i < 4; i++) {
      if (!urls[i]) continue;
      onStatus(`Loading saved stem ${i + 1}/4…`);
      const resp = await fetch(urls[i]);
      if (!resp.ok) continue;
      const arrBuf = await resp.arrayBuffer();
      buffers[i] = await ctx.decodeAudioData(arrBuf);
      maxDuration = Math.max(maxDuration, buffers[i].duration);
    }

    if (!buffers.some(Boolean)) {
      throw new Error('Saved stem files could not be loaded.');
    }

    onStatus('Analyzing 4 saved stems…');
    const rawEvents = [0, 1, 2, 3].map((lane) => {
      if (!buffers[lane]) return [];
      const sensitivity = lane === 1 ? 1.25 : lane === 0 ? 1.55 : 1.4;
      const detectHolds = lane === 1 || lane === 2;
      return this._detectOnsetsFromBuffer(buffers[lane], sensitivity, detectHolds);
    });

    const packed = {
      ...trackMeta,
      buffers,
      duration: maxDuration,
      rawEvents,
      needsDecode: false,
    };
    this.loadedTracks.set(trackMeta.id, packed);
    return packed;
  }

  /**
   * Delete a custom track from memory, local songs/ folder, and browser IndexedDB
   */
  async deleteCustomTrack(trackId) {
    const idx = this.customTracks.findIndex((t) => t.id === trackId);
    if (idx !== -1) {
      this.customTracks.splice(idx, 1);
    }
    this.loadedTracks.delete(trackId);
    await this._deleteTrackFromIdb(trackId);
    if (this._isLocalServerHost()) {
      try {
        await fetch(`/api/songs/${encodeURIComponent(trackId)}`, { method: 'DELETE' });
      } catch {
        // Ignore if already removed
      }
    }
  }

  /**
   * Adaptive RMS + energy-flux onset detector for an AudioBuffer
   */
  _detectOnsetsFromBuffer(buffer, sensitivity = 1.45, detectHolds = false) {
    const channelData = buffer.getChannelData(0);
    const sr = buffer.sampleRate;
    const hop = Math.floor(sr * 0.02); // 20ms resolution
    const frameCount = Math.floor(channelData.length / hop);

    const energies = new Float32Array(frameCount);
    let maxEnergy = 0.0001;

    for (let f = 0; f < frameCount; f++) {
      let sum = 0;
      const start = f * hop;
      for (let i = 0; i < hop; i++) {
        const s = channelData[start + i];
        sum += s * s;
      }
      const rms = Math.sqrt(sum / hop);
      energies[f] = rms;
      if (rms > maxEnergy) maxEnergy = rms;
    }

    // Normalize energies to 0..1
    for (let f = 0; f < frameCount; f++) energies[f] /= maxEnergy;

    // Positive flux (sudden attacks)
    const flux = new Float32Array(frameCount);
    for (let f = 1; f < frameCount; f++) {
      flux[f] = Math.max(0, energies[f] - energies[f - 1] * 0.85);
    }

    // Local moving average threshold (window = ~0.6s -> 30 frames)
    const win = 16;
    const events = [];
    let lastTime = -1;

    for (let f = 2; f < frameCount - 2; f++) {
      let localAvg = 0;
      const a = Math.max(0, f - win);
      const b = Math.min(frameCount - 1, f + win);
      for (let k = a; k <= b; k++) localAvg += flux[k];
      localAvg /= b - a + 1;

      const isPeak = flux[f] > flux[f - 1] && flux[f] >= flux[f + 1];
      const time = (f * hop) / sr;

      if (
        isPeak &&
        time > 1.2 &&
        energies[f] > 0.14 &&
        flux[f] > Math.max(0.035, localAvg * sensitivity) &&
        time - lastTime >= 0.16
      ) {
        // Optional sustained hold detection for bass/keys
        let holdDur = 0;
        if (detectHolds) {
          let endF = f + 1;
          while (endF < frameCount && energies[endF] > energies[f] * 0.55 && endF - f < 45) {
            endF++;
          }
          const spanSec = ((endF - f) * hop) / sr;
          if (spanSec >= 0.48) {
            holdDur = Math.min(0.95, spanSec * 0.72);
          }
        }

        events.push({
          time,
          duration: holdDur,
          strength: Math.min(1, energies[f] * 1.15),
        });
        lastTime = time + holdDur * 0.5;
      }
    }

    return events;
  }

  /**
   * Filter a single mixed MP3 into 4 virtual frequency bands for auto-charting
   */
  async _analyzeSingleMixInto4Lanes(mainBuf) {
    const bands = [
      { type: 'bandpass', freq: 110, q: 1.1, sens: 1.5, hold: false },   // Drums (kick/punch)
      { type: 'lowpass', freq: 210, q: 0.9, sens: 1.32, hold: true },    // Bass
      { type: 'bandpass', freq: 850, q: 1.0, sens: 1.45, hold: false },  // Keys/Mid
      { type: 'highpass', freq: 2100, q: 0.9, sens: 1.5, hold: false },  // Lead/Vocals
    ];

    const rawEvents = [];
    for (const band of bands) {
      const offCtx = new OfflineAudioContext(1, mainBuf.length, mainBuf.sampleRate);
      const src = offCtx.createBufferSource();
      src.buffer = mainBuf;
      const filter = offCtx.createBiquadFilter();
      filter.type = band.type;
      filter.frequency.value = band.freq;
      filter.Q.value = band.q;
      src.connect(filter);
      filter.connect(offCtx.destination);
      src.start(0);
      const filtered = await offCtx.startRendering();
      rawEvents.push(this._detectOnsetsFromBuffer(filtered, band.sens, band.hold));
    }
    return rawEvents;
  }

  _estimateBpm(events) {
    if (!events || events.length < 6) return 120;
    const intervals = [];
    for (let i = 1; i < Math.min(events.length, 60); i++) {
      const diff = events[i].time - events[i - 1].time;
      if (diff >= 0.32 && diff <= 0.85) intervals.push(diff);
    }
    if (intervals.length === 0) return 120;
    intervals.sort((a, b) => a - b);
    const median = intervals[Math.floor(intervals.length / 2)];
    let bpm = Math.round(60 / median);
    while (bpm < 85) bpm *= 2;
    while (bpm > 165) bpm = Math.round(bpm / 2);
    return bpm;
  }

  /**
   * Build the final playable note chart (default 2-lane 1-Player, or 4-lane 2-Player Co-Op)
   * for Normal or Hard difficulty, applying Smart Bass Boost if Bass is sparse!
   */
  generateChart(packedTrack, difficultyKey = 'normal', boostSparseBass = true, laneCount = 2) {
    const diff = DIFFICULTIES[difficultyKey] || DIFFICULTIES.normal;
    const laneEvents = packedTrack.rawEvents.map((arr) => arr.map((e) => ({ ...e })));

    // SMART BASS BOOST:
    // If Lane 1 (Bass) has noticeably fewer notes than Drums (Lane 0),
    // weave in rhythmic groove echoes & glowing hold beams so Bass stays exciting!
    if (boostSparseBass) {
      const drumCount = laneEvents[0].length;
      const bassArr = laneEvents[1];
      if (drumCount > 10 && bassArr.length < drumCount * 0.62) {
        const existingTimes = bassArr.map((e) => e.time);
        const candidates = [...laneEvents[0], ...laneEvents[2]].sort((a, b) => a.time - b.time);

        for (let i = 0; i < candidates.length; i += 2) {
          const c = candidates[i];
          const tooClose = existingTimes.some((t) => Math.abs(t - c.time) < Math.max(0.45, diff.minGapSec * 1.8));
          if (!tooClose) {
            bassArr.push({
              time: c.time,
              duration: c.strength > 0.88 ? 0.35 : 0,
              strength: c.strength * 0.85,
              isGrooveFill: true,
            });
            existingTimes.push(c.time);
          }
          if (bassArr.length >= drumCount * 0.72) break;
        }
        bassArr.sort((a, b) => a.time - b.time);
      }
    }

    // Filter each lane by difficulty density & minimum gap
    const notes = [];
    let nextId = 1;

    for (let lane = 0; lane < 4; lane++) {
      let lastTime = -10;
      const minGap = diff.minGapSec;
      const strengthFloor = difficultyKey === 'normal' ? 0.70 : 0.44;

      for (const ev of laneEvents[lane]) {
        if (ev.strength < strengthFloor && laneEvents[lane].length > 20) continue;
        if (ev.time - lastTime < minGap) continue;

        notes.push({
          id: nextId++,
          lane,
          sourceStem: lane,
          time: ev.time,
          duration: ev.duration || 0,
          isHold: (ev.duration || 0) >= 0.28,
          isGrooveFill: !!ev.isGrooveFill,
          hit: false,
          holding: false,
          holdComplete: false,
          missed: false,
        });
        lastTime = ev.time + (ev.duration || 0) * 0.6;
      }
    }

    // In 2-Player (4-Lane) mode, Player 1 has 2 hands for Lanes 0 & 1 and Player 2 has 2 hands for Lanes 2 & 3,
    // so each lane already has its own dedicated hand (no forced cross-lane drops needed!).
    if (laneCount === 4) {
      return notes.sort((a, b) => a.time - b.time || a.lane - b.lane);
    }

    // In 1-Player (2-Lane) mode, merge Drums+Bass -> Lane 0 (Left Hand) and Keys+Lead -> Lane 1 (Right Hand)
    // with clean per-hand pacing!
    const paceSinglePlayerLane = (laneA, laneB, outLane) => {
      const pairNotes = notes
        .filter((n) => n.lane === laneA || n.lane === laneB)
        .sort((a, b) => a.time - b.time || a.lane - b.lane);

      const placed = [];
      let lastTime = -10;
      let holdBusyUntil = -10;

      for (const candidate of pairNotes) {
        if (candidate.time < holdBusyUntil) continue;
        if (candidate.time - lastTime < diff.minGapSec * 0.92) continue;

        candidate.sourceStem = candidate.lane;
        candidate.lane = outLane;
        placed.push(candidate);
        lastTime = candidate.time;
        holdBusyUntil = candidate.isHold
          ? candidate.time + candidate.duration + diff.minGapSec * 0.6
          : candidate.time;
      }
      return placed;
    };

    return [...paceSinglePlayerLane(0, 1, 0), ...paceSinglePlayerLane(2, 3, 1)].sort(
      (a, b) => a.time - b.time || a.lane - b.lane
    );
  }

  /**
   * Start synchronized playback of all 4 stems
   */
  startTrack(packedTrack) {
    this.stop();
    const ctx = this.ensureContext();
    const startAt = ctx.currentTime + 0.08;

    this.activeSources = [];
    this.stemDuckState = [false, false, false, false];
    this.duration = packedTrack.duration;
    this.startAudioTime = startAt;

    for (let i = 0; i < 4; i++) {
      const g = this.stemGains[i];
      g.gain.cancelScheduledValues(startAt);
      g.gain.setValueAtTime(1.0, startAt);

      const buf = packedTrack.buffers[i];
      if (!buf) continue;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(g);
      src.start(startAt);
      this.activeSources.push(src);
    }

    this.isPlaying = true;
  }

  stop() {
    for (const src of this.activeSources) {
      try {
        src.stop();
        src.disconnect();
      } catch {
        // already stopped
      }
    }
    this.activeSources = [];
    this.isPlaying = false;
  }

  getSongTime() {
    if (!this.isPlaying || !this.ctx) return 0;
    return Math.max(0, this.ctx.currentTime - this.startAudioTime);
  }

  /**
   * Duck a stem briefly when a student misses a note on that lane
   */
  duckStem(laneIndex) {
    if (!this.duckStemOnMiss || !this.ctx || !this.stemGains[laneIndex]) return;
    const g = this.stemGains[laneIndex].gain;
    const now = this.ctx.currentTime;
    g.cancelScheduledValues(now);
    g.setTargetAtTime(STEM_BALANCE_DEFAULTS.duckVolume, now, 0.04);
    this.stemDuckState[laneIndex] = true;
  }

  /**
   * Restore full volume for a stem as soon as the student catches a note on that lane
   */
  restoreStem(laneIndex) {
    if (!this.ctx || !this.stemGains[laneIndex]) return;
    const g = this.stemGains[laneIndex].gain;
    const now = this.ctx.currentTime;
    g.cancelScheduledValues(now);
    g.setTargetAtTime(1.0, now, 0.06);
    this.stemDuckState[laneIndex] = false;
  }

  /**
   * Sample live audio FFT spectrum & per-stem energy levels for visuals + Tech X-Ray
   */
  updateMeters() {
    if (!this.masterAnalyser) return { spectrum: this.spectrumData, stemLevels: this.stemLevels, bassPulse: 0 };

    this.masterAnalyser.getByteFrequencyData(this.spectrumData);

    for (let i = 0; i < 4; i++) {
      const an = this.stemAnalysers[i];
      if (!an) continue;
      an.getByteFrequencyData(this._stemTempBuf);
      let sum = 0;
      for (let k = 0; k < this._stemTempBuf.length; k++) sum += this._stemTempBuf[k];
      this.stemLevels[i] = Math.min(1, sum / (this._stemTempBuf.length * 145));
    }

    // Bass pulse drives cyberpunk skyline & grid glow
    const bassPulse =
      (this.spectrumData[1] + this.spectrumData[2] + this.spectrumData[3]) / (3 * 255);

    return {
      spectrum: this.spectrumData,
      stemLevels: this.stemLevels,
      bassPulse,
    };
  }
}
