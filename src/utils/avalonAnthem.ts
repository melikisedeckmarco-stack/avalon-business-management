import { useEffect, useState } from 'react';
import avalonEagleLogo from '../assets/avalon-eagle.png';

export interface AvalonAnthemState {
  isPlaying: boolean;
  isPreparing: boolean;
  volume: number; // 0..1
  error: string | null;
  ready: boolean;
}

const VOLUME_STORAGE_KEY = 'avalon_anthem_volume_v1';

function loadSavedVolume(): number {
  if (typeof window === 'undefined') return 0.62;
  try {
    const raw = window.localStorage.getItem(VOLUME_STORAGE_KEY);
    if (!raw) return 0.62;
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 1) {
      return parsed;
    }
  } catch {
    // Ignore storage restriction
  }
  return 0.62;
}

function saveVolumePreference(volume: number): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(VOLUME_STORAGE_KEY, String(Math.round(volume * 100) / 100));
  } catch {
    // Ignore storage restriction
  }
}

function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

// ---------------------------------------------------------------------------
// 32-bar Original Acoustic-Pop Instrumental Beat in F Major
// Tempo: 144 BPM (half-time breezy bounce at 72 BPM -> ~53.33s seamless loop)
// Style: Crisp palm-muted acoustic guitar intro, bouncy warm kick, layered
// handclaps & finger snaps, soft shaker groove, warm melodic bass, airy
// wordless sunshine pad, and sparkling kalimba/marimba-flute lead hook.
// 100% original melody, harmony & synthesis (zero lyrics, zero vocals).
// ---------------------------------------------------------------------------
const BARS = 32;
const BPM = 144;
const BEAT_SEC = 60 / BPM; // ~0.41667s
const BAR_SEC = BEAT_SEC * 4; // ~1.66667s
const LOOP_DURATION_SEC = BAR_SEC * BARS; // ~53.333s
const TAIL_SEC = 2.4;

// Subtle human groove swing on 8th-note subdivisions (keeps the bounce warm)
const SWING_SEC = BEAT_SEC * 0.032;

interface PopBarDef {
  root: number; // Bass MIDI root
  fifth: number; // Bass passing fifth MIDI
  guitarChord: number[]; // Realistic 6-string/5-string acoustic voicing
  padChord: number[]; // Warm airy pad/Rhodes voicing
  rhodesTop: number[]; // Soft electric piano top notes
  plucks: number[]; // Gentle counter-arpeggio notes
}

// Sunny F Major / D minor progression (warm, uplifting, catchy pop cycle)
// Chord palette: Fmaj9, Dm7, C6/G -> Bbmaj9, Csus4/C -> vibrant melodic motion
const CHORD_F: Omit<PopBarDef, 'plucks'> = {
  root: 41, // F2
  fifth: 48, // C3
  guitarChord: [41, 48, 53, 57, 60, 65], // F open-feel voicing
  padChord: [53, 57, 60, 67], // Fadd9
  rhodesTop: [57, 60, 65, 67],
};

const CHORD_Dm7: Omit<PopBarDef, 'plucks'> = {
  root: 38, // D2
  fifth: 45, // A2
  guitarChord: [50, 57, 60, 65, 69], // Dm7
  padChord: [53, 57, 60, 64], // Dm9 color
  rhodesTop: [57, 60, 64, 69],
};

const CHORD_Bb: Omit<PopBarDef, 'plucks'> = {
  root: 46, // Bb2
  fifth: 41, // F2 (low bounce)
  guitarChord: [46, 53, 58, 62, 65], // Bbmaj
  padChord: [53, 58, 62, 69], // Bbmaj7
  rhodesTop: [58, 62, 65, 69],
};

const CHORD_C: Omit<PopBarDef, 'plucks'> = {
  root: 48, // C3
  fifth: 43, // G2
  guitarChord: [48, 55, 60, 64, 67], // Cmaj
  padChord: [55, 60, 64, 71], // Cadd9/maj7 feel
  rhodesTop: [55, 60, 64, 67],
};

const CHORD_Am7: Omit<PopBarDef, 'plucks'> = {
  root: 45, // A2
  fifth: 40, // E2
  guitarChord: [45, 52, 55, 60, 64], // Am7
  padChord: [52, 55, 60, 67], // Am7 add9
  rhodesTop: [55, 60, 64, 67],
};

const CHORD_Gm7: Omit<PopBarDef, 'plucks'> = {
  root: 43, // G2
  fifth: 50, // D3
  guitarChord: [43, 50, 55, 58, 62], // Gm7
  padChord: [53, 58, 62, 65], // Gm7(add11)
  rhodesTop: [58, 62, 65, 69],
};

const PROGRESSION: PopBarDef[] = [
  // Bars 1-4: Signature crisp palm-muted acoustic guitar intro
  { ...CHORD_F, plucks: [65, 69, 72, 69] },
  { ...CHORD_F, plucks: [65, 67, 72, 67] },
  { ...CHORD_Bb, plucks: [65, 70, 74, 70] },
  { ...CHORD_C, plucks: [67, 72, 76, 72] },

  // Bars 5-8: Airy wordless sunshine shimmer + guitar strums + soft snaps
  { ...CHORD_F, plucks: [69, 72, 77, 72] },
  { ...CHORD_Dm7, plucks: [65, 69, 72, 69] },
  { ...CHORD_Bb, plucks: [65, 69, 74, 69] },
  { ...CHORD_C, plucks: [64, 67, 72, 74] },

  // Bars 9-16: Bouncy verse groove (warm kick, snaps, guitar chop, soft bass)
  { ...CHORD_F, plucks: [65, 69, 72, 77] },
  { ...CHORD_F, plucks: [67, 69, 72, 69] },
  { ...CHORD_Dm7, plucks: [65, 69, 74, 69] },
  { ...CHORD_Dm7, plucks: [64, 69, 72, 69] },
  { ...CHORD_Bb, plucks: [65, 70, 74, 77] },
  { ...CHORD_Am7, plucks: [64, 67, 72, 67] },
  { ...CHORD_Gm7, plucks: [62, 67, 70, 74] },
  { ...CHORD_C, plucks: [64, 67, 72, 76] },

  // Bars 17-24: Joyful full chorus groove (claps, bouncy kick, bass & lead hook)
  { ...CHORD_F, plucks: [69, 72, 77, 81] },
  { ...CHORD_C, plucks: [67, 72, 76, 79] },
  { ...CHORD_Dm7, plucks: [69, 74, 77, 74] },
  { ...CHORD_Bb, plucks: [65, 70, 74, 77] },
  { ...CHORD_F, plucks: [69, 72, 77, 79] },
  { ...CHORD_Am7, plucks: [67, 72, 76, 72] },
  { ...CHORD_Gm7, plucks: [65, 70, 74, 77] },
  { ...CHORD_C, plucks: [67, 72, 76, 79] },

  // Bars 25-28: Breezy warm breather (stripped guitar, bass pulse & airy pad)
  { ...CHORD_Dm7, plucks: [69, 72, 77, 72] },
  { ...CHORD_Bb, plucks: [65, 69, 74, 69] },
  { ...CHORD_F, plucks: [65, 69, 72, 77] },
  { ...CHORD_C, plucks: [67, 72, 76, 72] },

  // Bars 29-32: Sunny turnaround & seamless loop back into Bar 1
  { ...CHORD_Bb, plucks: [65, 70, 74, 77] },
  { ...CHORD_C, plucks: [67, 72, 76, 79] },
  { ...CHORD_Gm7, plucks: [65, 69, 74, 70] },
  { ...CHORD_C, plucks: [64, 67, 72, 74] },
];

// 100% original sunny melodic hook (kalimba/marimba + soft flute-bell shimmer)
// Tuple format: [barBeatStart (absolute beats from 0), midi, durationBeats, velocity]
const ORIGINAL_SUNSHINE_HOOK: Array<[number, number, number, number]> = [
  // Bars 5-8: Gentle intro twinkle (kalimba motif)
  [4 * 4 + 0.0, 72, 0.5, 0.45], // C5
  [4 * 4 + 1.0, 74, 0.5, 0.48], // D5
  [4 * 4 + 1.5, 77, 1.0, 0.52], // F5
  [4 * 4 + 3.0, 76, 0.75, 0.44], // E5
  [5 * 4 + 0.5, 74, 1.0, 0.48], // D5
  [5 * 4 + 2.0, 72, 1.25, 0.46], // C5
  [6 * 4 + 0.0, 70, 0.75, 0.46], // Bb4
  [6 * 4 + 1.0, 72, 0.75, 0.48], // C5
  [6 * 4 + 2.0, 74, 1.5, 0.54], // D5
  [7 * 4 + 0.0, 76, 1.0, 0.5], // E5
  [7 * 4 + 1.5, 79, 1.5, 0.56], // G5
  [7 * 4 + 3.0, 76, 0.75, 0.48], // E5

  // Bars 9-16: Light playful verse answers (leaves breathing space for guitar)
  [8 * 4 + 2.0, 77, 0.75, 0.48], // F5
  [8 * 4 + 3.0, 76, 0.5, 0.42], // E5
  [9 * 4 + 0.0, 72, 1.25, 0.48], // C5
  [10 * 4 + 2.0, 74, 0.75, 0.5], // D5
  [10 * 4 + 3.0, 76, 0.75, 0.48], // E5
  [11 * 4 + 0.0, 77, 1.5, 0.52], // F5
  [12 * 4 + 2.0, 74, 0.75, 0.48], // D5
  [12 * 4 + 3.0, 72, 0.75, 0.44], // C5
  [13 * 4 + 0.5, 76, 1.25, 0.5], // E5
  [14 * 4 + 1.5, 74, 0.75, 0.48], // D5
  [14 * 4 + 2.5, 77, 1.0, 0.54], // F5
  [15 * 4 + 0.0, 79, 1.5, 0.58], // G5
  [15 * 4 + 2.0, 76, 1.0, 0.48], // E5
  [15 * 4 + 3.25, 74, 0.75, 0.46], // D5 (pickup into chorus)

  // Bars 17-24: Joyful bright chorus melody (singable, upbeat, 100% original)
  [16 * 4 + 0.0, 77, 1.0, 0.78], // F5
  [16 * 4 + 1.0, 79, 0.5, 0.7], // G5
  [16 * 4 + 1.5, 81, 1.25, 0.86], // A5
  [16 * 4 + 3.0, 79, 0.75, 0.72], // G5
  [17 * 4 + 0.0, 76, 1.25, 0.78], // E5
  [17 * 4 + 1.5, 79, 1.0, 0.8], // G5
  [17 * 4 + 2.75, 77, 0.75, 0.74], // F5
  [18 * 4 + 0.0, 74, 1.0, 0.76], // D5
  [18 * 4 + 1.0, 77, 0.75, 0.78], // F5
  [18 * 4 + 2.0, 81, 1.25, 0.84], // A5
  [18 * 4 + 3.5, 79, 0.5, 0.72], // G5
  [19 * 4 + 0.0, 77, 1.25, 0.8], // F5
  [19 * 4 + 1.5, 74, 1.0, 0.74], // D5
  [19 * 4 + 2.75, 72, 1.0, 0.7], // C5

  [20 * 4 + 0.0, 77, 1.0, 0.8], // F5
  [20 * 4 + 1.0, 79, 0.5, 0.72], // G5
  [20 * 4 + 1.5, 84, 1.25, 0.9], // C6 (bright crest)
  [20 * 4 + 3.0, 81, 0.75, 0.78], // A5
  [21 * 4 + 0.0, 79, 1.25, 0.82], // G5
  [21 * 4 + 1.5, 76, 0.75, 0.74], // E5
  [21 * 4 + 2.5, 79, 1.0, 0.8], // G5
  [22 * 4 + 0.0, 77, 1.0, 0.8], // F5
  [22 * 4 + 1.0, 74, 0.75, 0.74], // D5
  [22 * 4 + 2.0, 77, 1.25, 0.82], // F5
  [23 * 4 + 0.0, 79, 1.5, 0.84], // G5
  [23 * 4 + 1.75, 76, 0.75, 0.74], // E5
  [23 * 4 + 2.75, 72, 1.0, 0.68], // C5

  // Bars 25-28: Soft breathing echoes
  [24 * 4 + 0.5, 74, 1.5, 0.48], // D5
  [24 * 4 + 2.5, 77, 1.25, 0.5], // F5
  [25 * 4 + 0.5, 74, 1.5, 0.46], // D5
  [25 * 4 + 2.5, 70, 1.25, 0.42], // Bb4
  [26 * 4 + 0.5, 72, 1.5, 0.5], // C5
  [26 * 4 + 2.5, 77, 1.25, 0.52], // F5
  [27 * 4 + 0.5, 76, 1.75, 0.52], // E5

  // Bars 29-32: Cheerful turnaround sparkles
  [28 * 4 + 0.0, 74, 0.75, 0.56], // D5
  [28 * 4 + 1.0, 77, 0.75, 0.58], // F5
  [28 * 4 + 2.0, 79, 1.25, 0.6], // G5
  [29 * 4 + 0.0, 76, 1.0, 0.56], // E5
  [29 * 4 + 1.5, 79, 1.25, 0.62], // G5
  [30 * 4 + 0.0, 77, 1.25, 0.58], // F5
  [30 * 4 + 1.5, 74, 1.25, 0.52], // D5
  [31 * 4 + 0.0, 72, 1.5, 0.52], // C5
  [31 * 4 + 2.0, 76, 1.25, 0.48], // E5
];

// Deterministic pseudo-random helper so every render is clean & consistent
function createSeededRandom(seed = 20261224): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// Intimate warm acoustic studio reverb (tight, natural, punchy)
function createAcousticRoomReverb(ctx: BaseAudioContext, seconds = 1.55): AudioBuffer {
  const rate = ctx.sampleRate;
  const length = Math.floor(rate * seconds);
  const impulse = ctx.createBuffer(2, length, rate);
  const rand = createSeededRandom(44921);
  for (let ch = 0; ch < 2; ch += 1) {
    const data = impulse.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < length; i += 1) {
      const t = i / length;
      const preDelay = i < Math.floor(rate * 0.011) ? 0 : 1;
      const env = Math.pow(1 - t, 3.1) * (1 - Math.exp(-i / (rate * 0.012)));
      const white = rand() * 2 - 1;
      lp = lp * 0.72 + white * 0.28;
      // Subtle early wooden reflection taps
      const early =
        i === Math.floor(rate * (ch === 0 ? 0.018 : 0.024))
          ? 0.35
          : i === Math.floor(rate * (ch === 0 ? 0.036 : 0.043))
            ? 0.22
            : 0;
      data[i] = (lp * env + early) * preDelay;
    }
  }
  return impulse;
}

function createNoiseBuffer(ctx: BaseAudioContext, seconds = 1.0): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  const rand = createSeededRandom(98317);
  for (let i = 0; i < len; i += 1) {
    data[i] = rand() * 2 - 1;
  }
  return buf;
}

// Karplus-Strong plucked acoustic guitar string generator with fractional-delay tuning
function createGuitarStringBuffer(
  ctx: BaseAudioContext,
  freq: number,
  muted: boolean,
  durationSec: number,
  seed: number
): AudioBuffer {
  const sr = ctx.sampleRate;
  const len = Math.max(256, Math.floor(sr * durationSec));
  const buf = ctx.createBuffer(1, len, sr);
  const out = buf.getChannelData(0);

  // Tuned delay line length (compensating ~0.5 sample phase delay of 2-point avg filter)
  const delayLen = Math.max(8, sr / freq - 0.5);
  const ringSize = Math.ceil(delayLen) + 4;
  const ring = new Float32Array(ringSize);
  const rand = createSeededRandom(seed);

  // Warm wooden pick excitation (slightly smoothed noise burst)
  const initLen = Math.min(ringSize, Math.ceil(delayLen));
  let prevNoise = 0;
  const brightness = muted ? 0.28 : 0.56;
  for (let i = 0; i < initLen; i += 1) {
    const raw = rand() * 2 - 1;
    prevNoise = prevNoise * (1 - brightness) + raw * brightness;
    // Slight pluck-position comb warmth (~1/4 string length)
    const pluckShape = Math.sin((Math.PI * i) / Math.max(1, initLen));
    ring[i] = prevNoise * (0.65 + 0.35 * pluckShape);
  }

  const damping = muted ? 0.935 : Math.min(0.9965, 0.991 + (1 - Math.min(1, freq / 700)) * 0.0045);
  const lpCoeff = muted ? 0.38 : 0.48;
  let writeIdx = initLen % ringSize;
  let prevSample = 0;
  let dcPrevIn = 0;
  let dcPrevOut = 0;

  for (let n = 0; n < len; n += 1) {
    let readPos = writeIdx - delayLen;
    while (readPos < 0) readPos += ringSize;
    const i0 = Math.floor(readPos) % ringSize;
    const i1 = (i0 + 1) % ringSize;
    const frac = readPos - Math.floor(readPos);

    const sample = ring[i0] * (1 - frac) + ring[i1] * frac;
    const filtered = (sample * (1 - lpCoeff) + prevSample * lpCoeff) * damping;
    prevSample = sample;

    ring[writeIdx] = filtered;
    writeIdx = (writeIdx + 1) % ringSize;

    // Gentle DC blocker
    const dcOut = filtered - dcPrevIn + 0.995 * dcPrevOut;
    dcPrevIn = filtered;
    dcPrevOut = dcOut;

    // Fade out tail cleanly
    const fadeStart = muted ? len * 0.45 : len * 0.78;
    const fade = n > fadeStart ? Math.max(0, 1 - (n - fadeStart) / Math.max(1, len - fadeStart)) : 1;
    out[n] = dcOut * fade * 1.45;
  }

  return buf;
}

function encodeStereoWavWithSeamlessWrap(rendered: AudioBuffer, loopFrames: number): Blob {
  const numChannels = 2;
  const sampleRate = rendered.sampleRate;
  const totalFrames = rendered.length;
  const left = rendered.getChannelData(0);
  const right = rendered.numberOfChannels > 1 ? rendered.getChannelData(1) : left;

  const dataByteLength = loopFrames * numChannels * 2;
  const wavBuf = new ArrayBuffer(44 + dataByteLength);
  const view = new DataView(wavBuf);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataByteLength, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * 2, true);
  view.setUint16(32, numChannels * 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataByteLength, true);

  let offset = 44;
  for (let i = 0; i < loopFrames; i += 1) {
    const tailIdx = i + loopFrames;
    const lSample = left[i] + (tailIdx < totalFrames ? left[tailIdx] : 0);
    const rSample = right[i] + (tailIdx < totalFrames ? right[tailIdx] : 0);

    // Gentle analog soft-clip limiter for punchy phone & laptop loudness
    const lClamped = Math.tanh(lSample * 0.96);
    const rClamped = Math.tanh(rSample * 0.96);

    view.setInt16(offset, Math.round(lClamped * 32767), true);
    view.setInt16(offset + 2, Math.round(rClamped * 32767), true);
    offset += 4;
  }

  return new Blob([wavBuf], { type: 'audio/wav' });
}

async function renderAvalonAnthemWavBlob(): Promise<Blob> {
  const sampleRate = 44100;
  const loopFrames = Math.round(LOOP_DURATION_SEC * sampleRate);
  const totalFrames = Math.round((LOOP_DURATION_SEC + TAIL_SEC) * sampleRate);
  const OfflineCtx =
    window.OfflineAudioContext ||
    (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext })
      .webkitOfflineAudioContext;
  if (!OfflineCtx) {
    throw new Error('OfflineAudioContext is not supported in this browser.');
  }

  const ctx = new OfflineCtx(2, totalFrames, sampleRate);

  // Master mastering bus: clean sub-32Hz rolloff + gentle warm glue compression
  const masterHp = ctx.createBiquadFilter();
  masterHp.type = 'highpass';
  masterHp.frequency.value = 32;

  const masterAir = ctx.createBiquadFilter();
  masterAir.type = 'highshelf';
  masterAir.frequency.value = 7200;
  masterAir.gain.value = 1.6;

  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -15;
  compressor.knee.value = 14;
  compressor.ratio.value = 3.0;
  compressor.attack.value = 0.014;
  compressor.release.value = 0.19;

  const masterGain = ctx.createGain();
  masterGain.gain.value = 0.94;
  masterGain.connect(masterHp);
  masterHp.connect(masterAir);
  masterAir.connect(compressor);
  compressor.connect(ctx.destination);

  // Acoustic guitar warm body resonance bus
  const guitarBus = ctx.createGain();
  guitarBus.gain.value = 0.92;
  const guitarHp = ctx.createBiquadFilter();
  guitarHp.type = 'highpass';
  guitarHp.frequency.value = 110;
  const guitarBody = ctx.createBiquadFilter();
  guitarBody.type = 'peaking';
  guitarBody.frequency.value = 215;
  guitarBody.Q.value = 1.2;
  guitarBody.gain.value = 2.6;
  const guitarPresence = ctx.createBiquadFilter();
  guitarPresence.type = 'peaking';
  guitarPresence.frequency.value = 2850;
  guitarPresence.Q.value = 1.1;
  guitarPresence.gain.value = 2.2;
  guitarBus.connect(guitarHp);
  guitarHp.connect(guitarBody);
  guitarBody.connect(guitarPresence);
  guitarPresence.connect(masterGain);

  // Warm intimate acoustic room reverb
  const reverb = ctx.createConvolver();
  reverb.buffer = createAcousticRoomReverb(ctx, 1.55);
  const reverbReturn = ctx.createGain();
  reverbReturn.gain.value = 0.28;
  reverb.connect(reverbReturn);
  reverbReturn.connect(masterGain);

  guitarPresence.connect(reverb);

  // Light bouncy dotted-8th stereo ping-pong delay (lead sparkle & guitar air)
  const delayL = ctx.createDelay(1.2);
  delayL.delayTime.value = BEAT_SEC * 0.75; // dotted 8th
  const delayR = ctx.createDelay(1.2);
  delayR.delayTime.value = BEAT_SEC * 0.5; // 8th
  const dToneL = ctx.createBiquadFilter();
  dToneL.type = 'lowpass';
  dToneL.frequency.value = 2800;
  const dToneR = ctx.createBiquadFilter();
  dToneR.type = 'lowpass';
  dToneR.frequency.value = 2400;
  const fbL = ctx.createGain();
  const fbR = ctx.createGain();
  fbL.gain.value = 0.28;
  fbR.gain.value = 0.24;
  const dPanL = ctx.createStereoPanner();
  const dPanR = ctx.createStereoPanner();
  dPanL.pan.value = -0.48;
  dPanR.pan.value = 0.48;
  const dOut = ctx.createGain();
  dOut.gain.value = 0.24;

  delayL.connect(dToneL);
  dToneL.connect(fbL);
  fbL.connect(delayR);
  delayR.connect(dToneR);
  dToneR.connect(fbR);
  fbR.connect(delayL);
  dToneL.connect(dPanL);
  dToneR.connect(dPanR);
  dPanL.connect(dOut);
  dPanR.connect(dOut);
  dOut.connect(masterGain);
  dOut.connect(reverb);

  const noiseBuf = createNoiseBuffer(ctx, 1.0);

  // Pre-render Karplus-Strong acoustic guitar string cache
  const guitarBufCache = new Map<string, AudioBuffer>();
  const getGuitarBuf = (midi: number, muted: boolean): AudioBuffer => {
    const key = `${midi}_${muted ? 'm' : 'o'}`;
    let existing = guitarBufCache.get(key);
    if (!existing) {
      const dur = muted ? 0.28 : 1.15;
      existing = createGuitarStringBuffer(ctx, midiToHz(midi), muted, dur, midi * 97 + (muted ? 13 : 511));
      guitarBufCache.set(key, existing);
    }
    return existing;
  };

  // Pre-warm all needed strings across our chord progression
  PROGRESSION.forEach((bar) => {
    bar.guitarChord.forEach((midi) => {
      getGuitarBuf(midi, true);
      getGuitarBuf(midi, false);
    });
  });

  // 1. Realistic Strummed Acoustic Guitar (down/up, open or palm-muted)
  const triggerGuitarStrum = (
    startTime: number,
    chord: number[],
    opts: {
      muted?: boolean;
      upstroke?: boolean;
      vel?: number;
      panPos?: number;
      spreadSec?: number;
      maxStrings?: number;
    }
  ) => {
    const muted = Boolean(opts.muted);
    const upstroke = Boolean(opts.upstroke);
    const vel = opts.vel ?? 0.72;
    const spread = opts.spreadSec ?? (upstroke ? 0.012 : 0.018);
    const baseSlice = opts.maxStrings ? chord.slice(upstroke ? Math.max(0, chord.length - opts.maxStrings) : 0, upstroke ? chord.length : opts.maxStrings) : chord;
    const order = upstroke ? [...baseSlice].reverse() : baseSlice;

    order.forEach((midi, idx) => {
      const t = startTime + idx * spread;
      const src = ctx.createBufferSource();
      src.buffer = getGuitarBuf(midi, muted);

      const env = ctx.createGain();
      const perStrVel = vel * (upstroke ? 0.85 : 1.0) * (1 - idx * 0.04) * (0.42 / Math.max(3, order.length) * 2.1);
      env.gain.setValueAtTime(0.0001, t);
      env.gain.linearRampToValueAtTime(perStrVel, t + 0.003);
      env.gain.exponentialRampToValueAtTime(0.0001, t + (muted ? 0.165 : 0.92));

      const pan = ctx.createStereoPanner();
      pan.pan.value = (opts.panPos ?? -0.18) + (idx - order.length / 2) * 0.03;

      src.connect(env);
      env.connect(pan);
      pan.connect(guitarBus);

      src.start(t);
      src.stop(t + (muted ? 0.22 : 1.05));
    });
  };

  // Subtle percussive acoustic guitar body/string "chk" mute slap
  const triggerGuitarChk = (startTime: number, vel = 0.52, panPos = -0.2) => {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1750;
    bp.Q.value = 1.9;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(0.075 * vel, startTime + 0.002);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.042);

    const pan = ctx.createStereoPanner();
    pan.pan.value = panPos;

    src.connect(bp);
    bp.connect(env);
    env.connect(pan);
    pan.connect(guitarBus);
    src.start(startTime);
    src.stop(startTime + 0.055);
  };

  // 2. Warm Airy Wordless Sunshine Pad (soft "ooh"-timbre formant synth, zero lyrics)
  const triggerAirySunshinePad = (
    startTime: number,
    dur: number,
    notes: number[],
    intensity: number
  ) => {
    const formant1 = ctx.createBiquadFilter();
    formant1.type = 'lowpass';
    formant1.frequency.setValueAtTime(640, startTime);
    formant1.frequency.linearRampToValueAtTime(1080 + intensity * 380, startTime + dur * 0.5);
    formant1.frequency.linearRampToValueAtTime(760, startTime + dur);
    formant1.Q.value = 1.1;

    const breathGain = ctx.createGain();
    breathGain.gain.setValueAtTime(0.0001, startTime);
    breathGain.gain.linearRampToValueAtTime(0.088 * intensity, startTime + Math.min(0.45, dur * 0.28));
    breathGain.gain.setValueAtTime(0.082 * intensity, startTime + Math.max(0.5, dur - 0.35));
    breathGain.gain.exponentialRampToValueAtTime(0.0001, startTime + dur + 0.35);

    formant1.connect(breathGain);
    breathGain.connect(masterGain);
    breathGain.connect(reverb);

    notes.forEach((midi, idx) => {
      const freq = midiToHz(midi);
      [-4.5, 4.5].forEach((cents, dIdx) => {
        const osc = ctx.createOscillator();
        osc.type = dIdx === 0 ? 'triangle' : 'sine';
        osc.frequency.value = freq;
        osc.detune.value = cents;

        const g = ctx.createGain();
        g.gain.value = (dIdx === 0 ? 0.55 : 0.45) / notes.length;
        const pan = ctx.createStereoPanner();
        pan.pan.value = ((idx + dIdx) % 3 - 1) * 0.46;

        osc.connect(g);
        g.connect(pan);
        pan.connect(formant1);

        osc.start(startTime);
        osc.stop(startTime + dur + 0.42);
      });
    });

    // Subtle breathy air whisper layered softly on chorus pads
    if (intensity > 0.6) {
      const air = ctx.createBufferSource();
      air.buffer = noiseBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1600;
      bp.Q.value = 0.85;
      const aEnv = ctx.createGain();
      aEnv.gain.setValueAtTime(0.0001, startTime);
      aEnv.gain.linearRampToValueAtTime(0.011 * intensity, startTime + dur * 0.35);
      aEnv.gain.exponentialRampToValueAtTime(0.0001, startTime + dur + 0.1);
      air.connect(bp);
      bp.connect(aEnv);
      aEnv.connect(reverb);
      air.start(startTime);
      air.stop(startTime + dur + 0.15);
    }
  };

  // 3. Soft Warm Electric Piano / Rhodes Chords (adds lush golden warmth)
  const triggerSoftRhodesNote = (startTime: number, dur: number, midi: number, vel: number) => {
    const freq = midiToHz(midi);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(0.068 * vel, startTime + 0.012);
    env.gain.exponentialRampToValueAtTime(0.028 * vel, startTime + dur * 0.45);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + dur + 0.18);

    const fundamental = ctx.createOscillator();
    fundamental.type = 'sine';
    fundamental.frequency.value = freq;

    const tine = ctx.createOscillator();
    tine.type = 'triangle';
    tine.frequency.value = freq * 2;
    const tEnv = ctx.createGain();
    tEnv.gain.setValueAtTime(0.0001, startTime);
    tEnv.gain.linearRampToValueAtTime(0.028 * vel, startTime + 0.005);
    tEnv.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.24);

    const pan = ctx.createStereoPanner();
    pan.pan.value = Math.max(-0.4, Math.min(0.4, (midi - 62) * 0.02));

    fundamental.connect(env);
    tine.connect(tEnv);
    tEnv.connect(env);
    env.connect(pan);
    pan.connect(masterGain);
    pan.connect(reverb);

    fundamental.start(startTime);
    tine.start(startTime);
    fundamental.stop(startTime + dur + 0.22);
    tine.stop(startTime + 0.28);
  };

  // 4. Sparkling Kalimba / Acoustic Bell Counter-Pluck
  const triggerKalimbaPluck = (startTime: number, midi: number, vel: number, panPos = 0.28) => {
    const freq = midiToHz(midi);
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = freq;

    const overtone = ctx.createOscillator();
    overtone.type = 'triangle';
    overtone.frequency.value = freq * 3;
    const oEnv = ctx.createGain();
    oEnv.gain.setValueAtTime(0.0001, startTime);
    oEnv.gain.linearRampToValueAtTime(0.018 * vel, startTime + 0.002);
    oEnv.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.085);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(0.072 * vel, startTime + 0.004);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.42);

    const pan = ctx.createStereoPanner();
    pan.pan.value = panPos;

    osc.connect(env);
    overtone.connect(oEnv);
    oEnv.connect(env);
    env.connect(pan);
    pan.connect(masterGain);
    pan.connect(reverb);
    pan.connect(delayL);

    osc.start(startTime);
    overtone.start(startTime);
    osc.stop(startTime + 0.46);
    overtone.stop(startTime + 0.11);
  };

  // 5. Joyful Bright Singing Lead (Marimba-Kalimba Attack + Warm Airy Flute Body)
  const triggerSunshineLead = (startTime: number, dur: number, midi: number, vel: number) => {
    // Crisp wooden kalimba sparkle right on the note onset
    triggerKalimbaPluck(startTime, midi, vel * 0.78, 0.12);

    const freq = midiToHz(midi);
    const osc1 = ctx.createOscillator();
    osc1.type = 'triangle';
    osc1.frequency.value = freq;

    const osc2 = ctx.createOscillator();
    osc2.type = 'sine';
    osc2.frequency.value = freq * 1.0011;

    const vib = ctx.createOscillator();
    const vibGain = ctx.createGain();
    vib.frequency.value = 5.2;
    vibGain.gain.setValueAtTime(0, startTime);
    vibGain.gain.linearRampToValueAtTime(freq * 0.0032, startTime + 0.2);
    vib.connect(vibGain);
    vibGain.connect(osc1.frequency);
    vibGain.connect(osc2.frequency);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(2450, startTime);
    lp.frequency.exponentialRampToValueAtTime(1450, startTime + Math.max(0.15, dur));

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(0.098 * vel, startTime + 0.028);
    env.gain.setValueAtTime(0.086 * vel, startTime + Math.max(0.05, dur - 0.1));
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + dur + 0.16);

    const pan = ctx.createStereoPanner();
    pan.pan.value = 0.06;

    osc1.connect(lp);
    osc2.connect(lp);
    lp.connect(env);
    env.connect(pan);
    pan.connect(masterGain);
    pan.connect(reverb);
    pan.connect(delayR);

    osc1.start(startTime);
    osc2.start(startTime);
    vib.start(startTime);
    const stopAt = startTime + dur + 0.2;
    osc1.stop(stopAt);
    osc2.stop(stopAt);
    vib.stop(stopAt);
  };

  // 6. Warm Rounded Acoustic Pop Bass
  const triggerWarmBass = (startTime: number, dur: number, midi: number, vel: number) => {
    const freq = midiToHz(midi);
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.value = freq;

    const body = ctx.createOscillator();
    body.type = 'triangle';
    body.frequency.value = freq;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(480, startTime);
    lp.frequency.exponentialRampToValueAtTime(175, startTime + Math.min(dur, 0.28));

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(0.26 * vel, startTime + 0.012);
    env.gain.setValueAtTime(0.18 * vel, startTime + Math.max(0.04, dur - 0.1));
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + dur + 0.02);

    sub.connect(env);
    body.connect(lp);
    lp.connect(env);
    env.connect(masterGain);

    sub.start(startTime);
    body.start(startTime);
    sub.stop(startTime + dur + 0.05);
    body.stop(startTime + dur + 0.05);
  };

  // 7. Soft Punchy Pop Kick + Layered Handclap/Snap + Crisp Shaker + Subtle Hat
  const triggerWarmKick = (startTime: number, vel = 0.85) => {
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(132, startTime);
    osc.frequency.exponentialRampToValueAtTime(48, startTime + 0.088);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(0.36 * vel, startTime + 0.004);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.21);

    // Subtle soft beater click for phone-speaker warmth & clarity
    const click = ctx.createBufferSource();
    click.buffer = noiseBuf;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1350;
    bp.Q.value = 1.6;
    const cEnv = ctx.createGain();
    cEnv.gain.setValueAtTime(0.0001, startTime);
    cEnv.gain.linearRampToValueAtTime(0.032 * vel, startTime + 0.002);
    cEnv.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.022);

    osc.connect(env);
    env.connect(masterGain);
    click.connect(bp);
    bp.connect(cEnv);
    cEnv.connect(masterGain);

    osc.start(startTime);
    click.start(startTime);
    osc.stop(startTime + 0.25);
    click.stop(startTime + 0.035);
  };

  const triggerFingerSnap = (startTime: number, vel = 0.65) => {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 2450;
    bp.Q.value = 2.6;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(0.095 * vel, startTime + 0.003);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.052);

    const pan = ctx.createStereoPanner();
    pan.pan.value = 0.14;

    src.connect(bp);
    bp.connect(env);
    env.connect(pan);
    pan.connect(masterGain);
    pan.connect(reverb);

    src.start(startTime);
    src.stop(startTime + 0.07);
  };

  const triggerHandClap = (startTime: number, vel = 0.78) => {
    [0, 0.01, 0.019].forEach((offset, idx) => {
      const t = startTime + offset;
      const src = ctx.createBufferSource();
      src.buffer = noiseBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1420 + idx * 240;
      bp.Q.value = 1.6;

      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, t);
      env.gain.linearRampToValueAtTime(0.072 * vel, t + 0.0025);
      env.gain.exponentialRampToValueAtTime(0.0001, t + (idx === 2 ? 0.12 : 0.03));

      const pan = ctx.createStereoPanner();
      pan.pan.value = idx === 0 ? -0.18 : idx === 1 ? 0.18 : 0;

      src.connect(bp);
      bp.connect(env);
      env.connect(pan);
      pan.connect(masterGain);
      pan.connect(reverb);

      src.start(t);
      src.stop(t + 0.14);
    });
  };

  const triggerShaker = (startTime: number, accent: number, panPos = 0.24) => {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 6400;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(0.028 * accent, startTime + 0.006);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.048);

    const pan = ctx.createStereoPanner();
    pan.pan.value = panPos;

    src.connect(hp);
    hp.connect(env);
    env.connect(pan);
    pan.connect(masterGain);

    src.start(startTime);
    src.stop(startTime + 0.06);
  };

  const triggerSoftRim = (startTime: number, vel = 0.55) => {
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(840, startTime);
    osc.frequency.exponentialRampToValueAtTime(420, startTime + 0.025);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(0.075 * vel, startTime + 0.0015);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.036);

    const pan = ctx.createStereoPanner();
    pan.pan.value = -0.22;

    osc.connect(env);
    env.connect(pan);
    pan.connect(masterGain);
    osc.start(startTime);
    osc.stop(startTime + 0.045);
  };

  const triggerSoftSwellAndShimmer = (impactTime: number, strength = 0.8) => {
    const swellDur = BEAT_SEC * 2.5;
    const start = Math.max(0.01, impactTime - swellDur);
    const swellSrc = ctx.createBufferSource();
    swellSrc.buffer = noiseBuf;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(750, start);
    bp.frequency.exponentialRampToValueAtTime(4600, impactTime);
    bp.Q.value = 1.2;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, start);
    env.gain.exponentialRampToValueAtTime(0.055 * strength, impactTime - 0.02);
    env.gain.exponentialRampToValueAtTime(0.0001, impactTime + 0.05);

    swellSrc.connect(bp);
    bp.connect(env);
    env.connect(reverb);
    swellSrc.start(start);
    swellSrc.stop(impactTime + 0.06);

    const crash = ctx.createBufferSource();
    crash.buffer = noiseBuf;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 4200;
    const cEnv = ctx.createGain();
    cEnv.gain.setValueAtTime(0.0001, impactTime);
    cEnv.gain.linearRampToValueAtTime(0.048 * strength, impactTime + 0.016);
    cEnv.gain.exponentialRampToValueAtTime(0.0001, impactTime + 0.95);
    crash.connect(hp);
    hp.connect(cEnv);
    cEnv.connect(masterGain);
    cEnv.connect(reverb);
    crash.start(impactTime);
    crash.stop(impactTime + 1.0);
  };

  // Gentle uplifting transitions into Chorus (Bar 17) and Verse (Bar 9)
  triggerSoftSwellAndShimmer(8 * BAR_SEC, 0.52);
  triggerSoftSwellAndShimmer(16 * BAR_SEC, 0.92);
  triggerSoftSwellAndShimmer(28 * BAR_SEC, 0.45);

  // Schedule all 32 bars
  PROGRESSION.forEach((bar, barIdx) => {
    const barStart = barIdx * BAR_SEC;
    const isIntro = barIdx < 4;
    const isLift = barIdx >= 4 && barIdx < 8;
    const isVerse = barIdx >= 8 && barIdx < 16;
    const isChorus = barIdx >= 16 && barIdx < 24;
    const isBridge = barIdx >= 24 && barIdx < 28;
    const isOutro = barIdx >= 28;

    // 1. Acoustic Guitar Rhythm (signature bouncy palm-muted & open groove)
    if (isIntro) {
      // Exact opening acoustic palm-muted chug feel: steady warm pulse + light offbeat ghost
      triggerGuitarStrum(barStart + 0 * BEAT_SEC, bar.guitarChord, { muted: true, vel: 0.96, panPos: -0.14 });
      triggerGuitarStrum(barStart + 1 * BEAT_SEC, bar.guitarChord, { muted: true, vel: 0.72, maxStrings: 4, panPos: -0.18 });
      triggerGuitarStrum(barStart + 2 * BEAT_SEC, bar.guitarChord, { muted: true, vel: 0.9, panPos: -0.12 });
      triggerGuitarChk(barStart + 2.5 * BEAT_SEC + SWING_SEC, 0.38, -0.16);
      triggerGuitarStrum(barStart + 3 * BEAT_SEC, bar.guitarChord, { muted: true, vel: 0.76, maxStrings: 4, panPos: -0.18 });
      if (barIdx >= 2) {
        triggerGuitarStrum(barStart + 3.5 * BEAT_SEC + SWING_SEC, bar.guitarChord, { muted: true, upstroke: true, vel: 0.54, maxStrings: 3, panPos: -0.2 });
      }
    } else if (isLift || isBridge) {
      // Warm airy strumming + subtle muted slap
      triggerGuitarStrum(barStart + 0 * BEAT_SEC, bar.guitarChord, { muted: false, vel: 0.68, panPos: -0.22 });
      triggerGuitarStrum(barStart + 1.5 * BEAT_SEC + SWING_SEC, bar.guitarChord, { muted: true, upstroke: true, vel: 0.44, maxStrings: 3, panPos: -0.18 });
      triggerGuitarStrum(barStart + 2 * BEAT_SEC, bar.guitarChord, { muted: false, vel: 0.58, maxStrings: 4, panPos: -0.24 });
      triggerGuitarChk(barStart + 3 * BEAT_SEC, 0.42, -0.16);
      triggerGuitarStrum(barStart + 3.5 * BEAT_SEC + SWING_SEC, bar.guitarChord, { muted: false, upstroke: true, vel: 0.48, maxStrings: 3, panPos: -0.2 });
    } else if (isVerse || isOutro) {
      // Bouncy acoustic-pop verse groove (Down - ghost - Down-Up - Chk - Down-Up)
      triggerGuitarStrum(barStart + 0 * BEAT_SEC, bar.guitarChord, { muted: false, vel: 0.78, panPos: -0.22 });
      triggerGuitarStrum(barStart + 1 * BEAT_SEC, bar.guitarChord, { muted: true, vel: 0.58, maxStrings: 4, panPos: -0.18 });
      triggerGuitarStrum(barStart + 1.5 * BEAT_SEC + SWING_SEC, bar.guitarChord, { muted: true, upstroke: true, vel: 0.5, maxStrings: 3, panPos: -0.2 });
      triggerGuitarChk(barStart + 2 * BEAT_SEC, 0.64, -0.15);
      triggerGuitarStrum(barStart + 2.5 * BEAT_SEC + SWING_SEC, bar.guitarChord, { muted: false, upstroke: true, vel: 0.56, maxStrings: 4, panPos: -0.24 });
      triggerGuitarStrum(barStart + 3 * BEAT_SEC, bar.guitarChord, { muted: true, vel: 0.62, maxStrings: 4, panPos: -0.18 });
      triggerGuitarStrum(barStart + 3.5 * BEAT_SEC + SWING_SEC, bar.guitarChord, { muted: false, upstroke: true, vel: 0.58, maxStrings: 3, panPos: -0.22 });
    } else if (isChorus) {
      // Full double-tracked joyful acoustic chorus strums (left open + right tight bright chop!)
      triggerGuitarStrum(barStart + 0 * BEAT_SEC, bar.guitarChord, { muted: false, vel: 0.88, panPos: -0.34 });
      triggerGuitarStrum(barStart + 0 * BEAT_SEC + 0.008, bar.guitarChord, { muted: true, vel: 0.56, panPos: 0.34, maxStrings: 4 });
      triggerGuitarStrum(barStart + 1 * BEAT_SEC, bar.guitarChord, { muted: true, vel: 0.62, panPos: -0.26, maxStrings: 4 });
      triggerGuitarStrum(barStart + 1.5 * BEAT_SEC + SWING_SEC, bar.guitarChord, { muted: false, upstroke: true, vel: 0.6, panPos: 0.3, maxStrings: 3 });
      triggerGuitarChk(barStart + 2 * BEAT_SEC, 0.72, -0.12);
      triggerGuitarStrum(barStart + 2.5 * BEAT_SEC + SWING_SEC, bar.guitarChord, { muted: false, upstroke: true, vel: 0.68, panPos: -0.32, maxStrings: 4 });
      triggerGuitarStrum(barStart + 3 * BEAT_SEC, bar.guitarChord, { muted: false, vel: 0.74, panPos: 0.32, maxStrings: 4 });
      triggerGuitarStrum(barStart + 3.5 * BEAT_SEC + SWING_SEC, bar.guitarChord, { muted: true, upstroke: true, vel: 0.58, panPos: -0.28, maxStrings: 3 });
    }

    // 2. Warm Airy Wordless Sunshine Pad (blooms softly from Bar 5 onward)
    if (!isIntro) {
      const padIntensity = isChorus ? 0.96 : isBridge ? 0.78 : isLift ? 0.68 : 0.62;
      triggerAirySunshinePad(barStart, BAR_SEC, bar.padChord, padIntensity);
    }

    // 3. Soft Rhodes / Electric Piano golden chords
    if (isLift || isVerse || isChorus || isOutro) {
      const rVel = isChorus ? 0.78 : isVerse ? 0.6 : 0.5;
      bar.rhodesTop.forEach((n, idx) => {
        triggerSoftRhodesNote(barStart + idx * 0.015, BEAT_SEC * 2.4, n, rVel);
      });
      if (isChorus) {
        bar.rhodesTop.slice(1).forEach((n, idx) => {
          triggerSoftRhodesNote(barStart + 2.5 * BEAT_SEC + idx * 0.012, BEAT_SEC * 1.4, n, rVel * 0.75);
        });
      }
    }

    // 4. Sparkling Kalimba Counter-Arpeggio (adds cheerful movement!)
    if (!isIntro) {
      const kVel = isChorus ? 0.52 : isBridge ? 0.38 : 0.34;
      bar.plucks.forEach((midi, idx) => {
        const beatOffset = idx + (idx % 2 === 1 ? 0.5 : 0);
        if (beatOffset < 4) {
          triggerKalimbaPluck(
            barStart + beatOffset * BEAT_SEC + (idx % 2 === 1 ? SWING_SEC : 0),
            midi,
            kVel,
            idx % 2 === 0 ? 0.34 : -0.32
          );
        }
      });
    }

    // 5. Warm Melodic Pop Bass (starts Bar 5 softly, bounces richly in Verse/Chorus)
    if (isLift || isBridge) {
      triggerWarmBass(barStart, BEAT_SEC * 2.8, bar.root, 0.58);
      triggerWarmBass(barStart + 3 * BEAT_SEC, BEAT_SEC * 0.9, bar.fifth, 0.44);
    } else if (isVerse || isOutro) {
      const bv = isVerse ? 0.8 : 0.7;
      triggerWarmBass(barStart + 0 * BEAT_SEC, BEAT_SEC * 1.35, bar.root, bv);
      triggerWarmBass(barStart + 1.5 * BEAT_SEC + SWING_SEC, BEAT_SEC * 0.45, bar.root, bv * 0.76);
      triggerWarmBass(barStart + 2.5 * BEAT_SEC + SWING_SEC, BEAT_SEC * 0.8, bar.fifth, bv * 0.74);
      triggerWarmBass(barStart + 3.5 * BEAT_SEC + SWING_SEC, BEAT_SEC * 0.45, bar.root + 12, bv * 0.55);
    } else if (isChorus) {
      triggerWarmBass(barStart + 0 * BEAT_SEC, BEAT_SEC * 1.35, bar.root, 0.95);
      triggerWarmBass(barStart + 1.5 * BEAT_SEC + SWING_SEC, BEAT_SEC * 0.48, bar.fifth, 0.78);
      triggerWarmBass(barStart + 2 * BEAT_SEC, BEAT_SEC * 0.88, bar.root, 0.86);
      triggerWarmBass(barStart + 3 * BEAT_SEC, BEAT_SEC * 0.45, bar.fifth, 0.8);
      triggerWarmBass(barStart + 3.5 * BEAT_SEC + SWING_SEC, BEAT_SEC * 0.45, bar.root + 12, 0.65);
    }

    // 6. Bouncy Acoustic Pop Percussion (half-time 72 BPM groove inside 144 BPM grid!)
    if (isLift) {
      // Airy finger snaps on beat 3 (half-time backbeat) + soft brushed shaker
      triggerFingerSnap(barStart + 2 * BEAT_SEC, 0.58);
      for (let e = 0; e < 8; e += 1) {
        triggerShaker(
          barStart + e * (BEAT_SEC * 0.5) + (e % 2 === 1 ? SWING_SEC : 0),
          e % 2 === 0 ? 0.58 : 0.34,
          0.26
        );
      }
    } else if (isBridge) {
      triggerWarmKick(barStart + 0 * BEAT_SEC, 0.58);
      triggerFingerSnap(barStart + 2 * BEAT_SEC, 0.52);
      for (let e = 0; e < 4; e += 1) {
        triggerShaker(barStart + e * BEAT_SEC, 0.42, 0.22);
      }
    } else if (isVerse || isOutro) {
      // Warm bouncy syncopated pop kick
      triggerWarmKick(barStart + 0 * BEAT_SEC, 0.84);
      triggerWarmKick(barStart + 1.5 * BEAT_SEC + SWING_SEC, 0.64);
      if (barIdx % 2 === 1) {
        triggerWarmKick(barStart + 2.5 * BEAT_SEC + SWING_SEC, 0.56);
      }
      // Crisp snap + soft wood rim on half-time backbeat (beat 3)
      triggerFingerSnap(barStart + 2 * BEAT_SEC, 0.72);
      triggerSoftRim(barStart + 2 * BEAT_SEC, 0.46);
      // Light bouncing ghost rim on beat 4.5
      if (barIdx % 2 === 1) {
        triggerSoftRim(barStart + 3.5 * BEAT_SEC + SWING_SEC, 0.32);
      }
      // Gentle swung 8th shaker groove
      for (let e = 0; e < 8; e += 1) {
        const accent = e === 0 || e === 4 ? 0.86 : e % 2 === 0 ? 0.68 : 0.44;
        triggerShaker(
          barStart + e * (BEAT_SEC * 0.5) + (e % 2 === 1 ? SWING_SEC : 0),
          accent * 0.85,
          0.24
        );
      }
    } else if (isChorus) {
      // Joyful full acoustic-pop chorus beat!
      triggerWarmKick(barStart + 0 * BEAT_SEC, 0.98);
      triggerWarmKick(barStart + 1.5 * BEAT_SEC + SWING_SEC, 0.76);
      triggerWarmKick(barStart + 2.5 * BEAT_SEC + SWING_SEC, 0.72);
      if (barIdx % 2 === 1) {
        triggerWarmKick(barStart + 3.5 * BEAT_SEC + SWING_SEC, 0.58);
      }
      // Crisp layered handclap + finger snap on beat 3 (and light clap pickup bar 23/24)
      triggerHandClap(barStart + 2 * BEAT_SEC, 0.86);
      triggerFingerSnap(barStart + 2 * BEAT_SEC, 0.64);
      if (barIdx % 4 === 3) {
        triggerHandClap(barStart + 3.5 * BEAT_SEC + SWING_SEC, 0.48);
      }
      triggerSoftRim(barStart + 1 * BEAT_SEC, 0.3);
      // Lively crisp 8th/16th shaker pocket
      for (let e = 0; e < 8; e += 1) {
        const accent = e === 0 || e === 4 ? 1.0 : e % 2 === 0 ? 0.78 : 0.52;
        triggerShaker(
          barStart + e * (BEAT_SEC * 0.5) + (e % 2 === 1 ? SWING_SEC : 0),
          accent,
          e % 2 === 0 ? 0.28 : 0.16
        );
      }
    }
  });

  // 7. Original Bright Sunshine Lead Melody (zero lyrics, pure instrumental)
  ORIGINAL_SUNSHINE_HOOK.forEach(([beatStart, midi, durBeats, vel]) => {
    triggerSunshineLead(beatStart * BEAT_SEC, durBeats * BEAT_SEC, midi, vel);
  });

  const renderedBuffer = await ctx.startRendering();
  return encodeStereoWavWithSeamlessWrap(renderedBuffer, loopFrames);
}

class AvalonAnthemController {
  private audioEl: HTMLAudioElement | null = null;
  private wavBlobUrl: string | null = null;
  private renderPromise: Promise<string> | null = null;
  private listeners = new Set<(state: AvalonAnthemState) => void>();
  private state: AvalonAnthemState = {
    isPlaying: false,
    isPreparing: false,
    volume: loadSavedVolume(),
    error: null,
    ready: false,
  };

  public getState(): AvalonAnthemState {
    return { ...this.state };
  }

  public subscribe(listener: (state: AvalonAnthemState) => void): () => void {
    this.listeners.add(listener);
    listener(this.getState());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    const snap = this.getState();
    this.listeners.forEach((fn) => fn(snap));
  }

  private ensureAudioElement(srcUrl: string): HTMLAudioElement {
    if (!this.audioEl) {
      const el = new Audio(srcUrl);
      el.loop = true;
      el.preload = 'auto';
      el.volume = this.state.volume;
      el.addEventListener('play', () => {
        this.state.isPlaying = true;
        this.syncMediaSessionPlaybackState('playing');
        this.emit();
      });
      el.addEventListener('pause', () => {
        this.state.isPlaying = false;
        this.syncMediaSessionPlaybackState('paused');
        this.emit();
      });
      this.audioEl = el;
    } else if (this.audioEl.src !== srcUrl) {
      this.audioEl.src = srcUrl;
    }
    this.registerMediaSessionMetadata();
    return this.audioEl;
  }

  private registerMediaSessionMetadata(): void {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    try {
      const absoluteArtwork =
        typeof window !== 'undefined'
          ? new URL(avalonEagleLogo, window.location.origin).href
          : avalonEagleLogo;
      navigator.mediaSession.metadata = new MediaMetadata({
        title: 'AVALON ANTHEM (Acoustic-Pop Instrumental)',
        artist: 'AVALON INVESTMENT',
        album: 'Original Instrumental Beat',
        artwork: [{ src: absoluteArtwork, sizes: '512x512', type: 'image/png' }],
      });
      navigator.mediaSession.setActionHandler('play', () => {
        void this.play();
      });
      navigator.mediaSession.setActionHandler('pause', () => {
        this.pause();
      });
      navigator.mediaSession.setActionHandler('stop', () => {
        this.pause();
      });
    } catch {
      // MediaSession optional
    }
  }

  private syncMediaSessionPlaybackState(state: 'playing' | 'paused'): void {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.playbackState = state;
    } catch {
      // Ignore
    }
  }

  public async ensurePrepared(): Promise<string> {
    if (this.wavBlobUrl) return this.wavBlobUrl;
    if (this.renderPromise) return this.renderPromise;

    this.state.isPreparing = true;
    this.state.error = null;
    this.emit();

    this.renderPromise = renderAvalonAnthemWavBlob()
      .then((blob) => {
        const url = URL.createObjectURL(blob);
        this.wavBlobUrl = url;
        this.state.ready = true;
        this.state.isPreparing = false;
        this.emit();
        return url;
      })
      .catch((err) => {
        this.renderPromise = null;
        this.state.isPreparing = false;
        this.state.error =
          err instanceof Error ? err.message : 'Imeshindwa kuandaa sauti ya Avalon Anthem.';
        this.emit();
        throw err;
      });

    return this.renderPromise;
  }

  public async play(): Promise<void> {
    try {
      const url = await this.ensurePrepared();
      const el = this.ensureAudioElement(url);
      el.volume = this.state.volume;
      await el.play();
      this.state.isPlaying = true;
      this.state.error = null;
      this.emit();
    } catch (err) {
      this.state.isPlaying = false;
      this.state.error =
        err instanceof Error
          ? err.message
          : 'Bonyeza tena kuwasha AVALON ANTHEM.';
      this.emit();
    }
  }

  public pause(): void {
    if (this.audioEl) {
      this.audioEl.pause();
    }
    this.state.isPlaying = false;
    this.emit();
  }

  public async toggle(): Promise<void> {
    if (this.state.isPlaying) {
      this.pause();
    } else {
      await this.play();
    }
  }

  public setVolume(next: number): void {
    const clamped = Math.max(0, Math.min(1, next));
    this.state.volume = clamped;
    saveVolumePreference(clamped);
    if (this.audioEl) {
      this.audioEl.volume = clamped;
    }
    this.emit();
  }

  public async downloadWav(): Promise<void> {
    const url = await this.ensurePrepared();
    const a = document.createElement('a');
    a.href = url;
    a.download = 'AVALON-BEAT-Acoustic-Pop-Instrumental.wav';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }
}

export const avalonAnthem = new AvalonAnthemController();

export function useAvalonAnthem(): AvalonAnthemState {
  const [state, setState] = useState<AvalonAnthemState>(() => avalonAnthem.getState());
  useEffect(() => avalonAnthem.subscribe(setState), []);
  return state;
}
