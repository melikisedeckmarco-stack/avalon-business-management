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
  if (typeof window === 'undefined') return 0.58;
  try {
    const raw = window.localStorage.getItem(VOLUME_STORAGE_KEY);
    if (!raw) return 0.58;
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 1) {
      return parsed;
    }
  } catch {
    // Ignore storage restriction
  }
  return 0.58;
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

// 24-bar Uplifting & Inspiring Corporate Journey in D Major (116 BPM · ~49.65s seamless loop)
// Inspired by bright motivational piano, palm-muted delayed guitar ostinato,
// soaring cinema strings, and forward-moving uplifting percussion (zero vocals).
const BARS = 24;
const BPM = 116;
const BEAT_SEC = 60 / BPM; // ~0.51724s
const BAR_SEC = BEAT_SEC * 4; // ~2.06897s
const LOOP_DURATION_SEC = BAR_SEC * BARS; // ~49.655s
const TAIL_SEC = 2.6;

interface UpliftingBarDef {
  bass: number;
  pianoChord: number[];
  mutedNotes: number[];
  strings: number[];
  pianoArp: number[];
}

// Progression:
// Bars 1-4 (Intro Calm Horizon): Dadd9 -> A/C# -> Bm7 -> Gmaj9
// Bars 5-8 (Building Momentum): Dadd9 -> A/C# -> Bm7 -> Gmaj7 -> A6 lift
// Bars 9-16 (Inspiring Peak Chorus): Gmaj9 -> Aadd9 -> Bm7 -> Dmaj7/F# -> Gmaj9 -> D/F# -> Em9 -> A11
// Bars 17-24 (Executive Journey Resolve): Dmaj9 -> A/C# -> Bm7 -> Gmaj9 -> Em9 -> A6sus4 -> Gmaj7 -> A9 -> back to D
const PROGRESSION: UpliftingBarDef[] = [
  // Bars 1-4: Calm Uplifting Opening
  {
    bass: 38, // D2
    pianoChord: [50, 57, 62, 66, 69],
    mutedNotes: [57, 62, 66, 62, 57, 62, 66, 64],
    strings: [62, 66, 69, 74],
    pianoArp: [62, 66, 69, 74, 76, 74, 69, 66],
  },
  {
    bass: 37, // C#2 (A/C#)
    pianoChord: [49, 57, 61, 64, 69],
    mutedNotes: [57, 61, 64, 61, 57, 61, 64, 69],
    strings: [61, 64, 69, 73],
    pianoArp: [61, 64, 69, 73, 76, 73, 69, 64],
  },
  {
    bass: 35, // B1 (Bm7)
    pianoChord: [47, 54, 59, 62, 66],
    mutedNotes: [54, 59, 62, 59, 54, 59, 62, 66],
    strings: [59, 62, 66, 71],
    pianoArp: [59, 62, 66, 69, 74, 69, 66, 62],
  },
  {
    bass: 43, // G2 (Gmaj9)
    pianoChord: [43, 55, 59, 62, 66],
    mutedNotes: [55, 59, 62, 59, 55, 59, 62, 66],
    strings: [59, 62, 66, 71],
    pianoArp: [59, 62, 66, 69, 74, 71, 66, 62],
  },

  // Bars 5-8: Momentum Builds
  {
    bass: 38,
    pianoChord: [50, 57, 62, 66, 69],
    mutedNotes: [57, 62, 66, 62, 57, 62, 66, 69],
    strings: [62, 66, 69, 74],
    pianoArp: [62, 66, 69, 74, 78, 74, 69, 66],
  },
  {
    bass: 37,
    pianoChord: [49, 57, 61, 64, 69],
    mutedNotes: [57, 61, 64, 61, 57, 61, 64, 69],
    strings: [61, 64, 69, 76],
    pianoArp: [61, 64, 69, 73, 76, 73, 69, 64],
  },
  {
    bass: 35,
    pianoChord: [47, 54, 59, 62, 66],
    mutedNotes: [54, 59, 62, 59, 54, 59, 62, 66],
    strings: [59, 62, 66, 74],
    pianoArp: [59, 62, 66, 71, 74, 71, 66, 62],
  },
  {
    bass: 45, // A2 (A6sus4 lift into chorus)
    pianoChord: [45, 55, 57, 62, 64],
    mutedNotes: [57, 62, 64, 62, 57, 61, 64, 69],
    strings: [57, 61, 64, 73],
    pianoArp: [61, 64, 69, 73, 76, 78, 76, 73],
  },

  // Bars 9-16: Inspiring Uplifting Peak (Jackson Frost vibe)
  {
    bass: 43, // Gmaj9
    pianoChord: [43, 55, 59, 62, 66, 69],
    mutedNotes: [55, 59, 62, 59, 55, 59, 66, 62],
    strings: [59, 62, 66, 74, 78],
    pianoArp: [62, 66, 69, 74, 78, 74, 69, 66],
  },
  {
    bass: 45, // Aadd9
    pianoChord: [45, 57, 61, 64, 69, 71],
    mutedNotes: [57, 61, 64, 61, 57, 61, 69, 64],
    strings: [61, 64, 69, 76, 81],
    pianoArp: [64, 69, 73, 76, 81, 76, 73, 69],
  },
  {
    bass: 47, // Bm7
    pianoChord: [47, 54, 59, 62, 66, 69],
    mutedNotes: [54, 59, 62, 59, 54, 59, 66, 62],
    strings: [59, 62, 66, 74, 78],
    pianoArp: [62, 66, 69, 74, 78, 74, 71, 66],
  },
  {
    bass: 42, // Dmaj7/F#
    pianoChord: [42, 54, 57, 62, 66, 69],
    mutedNotes: [57, 62, 66, 62, 57, 62, 69, 66],
    strings: [62, 66, 69, 74, 81],
    pianoArp: [62, 66, 69, 74, 78, 81, 78, 74],
  },
  {
    bass: 43, // Gmaj9
    pianoChord: [43, 55, 59, 62, 66, 69],
    mutedNotes: [55, 59, 62, 59, 55, 59, 66, 62],
    strings: [59, 62, 66, 74, 78],
    pianoArp: [62, 66, 69, 74, 78, 74, 69, 66],
  },
  {
    bass: 40, // Em9
    pianoChord: [40, 52, 55, 59, 62, 66],
    mutedNotes: [55, 59, 62, 59, 55, 59, 66, 62],
    strings: [59, 62, 66, 71, 76],
    pianoArp: [59, 64, 67, 71, 76, 71, 67, 64],
  },
  {
    bass: 45, // A6sus4 -> A
    pianoChord: [45, 57, 61, 64, 67, 69],
    mutedNotes: [57, 61, 64, 61, 57, 61, 69, 64],
    strings: [61, 64, 69, 73, 76],
    pianoArp: [61, 64, 69, 73, 76, 73, 69, 64],
  },
  {
    bass: 50, // Dmaj9 triumphant landing
    pianoChord: [50, 57, 62, 66, 69, 73],
    mutedNotes: [57, 62, 66, 62, 57, 62, 69, 66],
    strings: [62, 66, 69, 74, 78],
    pianoArp: [62, 66, 69, 73, 78, 74, 69, 66],
  },

  // Bars 17-24: Soaring Second Phrase & Graceful Return to Bar 1
  {
    bass: 50, // Dadd9
    pianoChord: [50, 57, 62, 66, 69],
    mutedNotes: [57, 62, 66, 62, 57, 62, 66, 69],
    strings: [62, 66, 69, 74, 78],
    pianoArp: [62, 66, 69, 74, 78, 74, 69, 66],
  },
  {
    bass: 49, // A/C#
    pianoChord: [49, 57, 61, 64, 69],
    mutedNotes: [57, 61, 64, 61, 57, 61, 64, 69],
    strings: [61, 64, 69, 73, 76],
    pianoArp: [61, 64, 69, 73, 76, 73, 69, 64],
  },
  {
    bass: 47, // Bm9
    pianoChord: [47, 54, 59, 61, 66],
    mutedNotes: [54, 59, 62, 59, 54, 59, 62, 66],
    strings: [59, 62, 66, 73, 74],
    pianoArp: [59, 62, 66, 71, 74, 71, 66, 62],
  },
  {
    bass: 43, // Gmaj9
    pianoChord: [43, 55, 59, 62, 66],
    mutedNotes: [55, 59, 62, 59, 55, 59, 62, 66],
    strings: [59, 62, 66, 71, 74],
    pianoArp: [59, 62, 66, 69, 74, 71, 66, 62],
  },
  {
    bass: 40, // Em9
    pianoChord: [40, 52, 55, 59, 62, 66],
    mutedNotes: [55, 59, 62, 59, 55, 59, 62, 66],
    strings: [59, 62, 66, 71, 74],
    pianoArp: [59, 64, 67, 71, 74, 71, 67, 64],
  },
  {
    bass: 42, // D/F#
    pianoChord: [42, 54, 57, 62, 66],
    mutedNotes: [57, 62, 66, 62, 57, 62, 66, 69],
    strings: [62, 66, 69, 74],
    pianoArp: [62, 66, 69, 74, 78, 74, 69, 66],
  },
  {
    bass: 43, // Gmaj9
    pianoChord: [43, 55, 59, 62, 66],
    mutedNotes: [55, 59, 62, 59, 55, 59, 66, 62],
    strings: [59, 62, 66, 74],
    pianoArp: [62, 66, 69, 74, 78, 74, 69, 66],
  },
  {
    bass: 45, // A9sus4 -> smooth home lift into Bar 1
    pianoChord: [45, 55, 57, 61, 64],
    mutedNotes: [57, 61, 64, 61, 57, 61, 64, 69],
    strings: [57, 61, 64, 69, 73],
    pianoArp: [61, 64, 67, 69, 73, 71, 69, 64],
  },
];

// Bright Inspiring AVALON Anthem Hook (piano octaves + warm flute/glock lead)
// [beatStart, midi, durationBeats, velocity]
const INSPIRING_LEAD_THEME: Array<[number, number, number, number]> = [
  // Bars 5-8: Rising Anticipation Motif
  [4 * 4 + 0.0, 78, 0.75, 0.62], // F#5
  [4 * 4 + 0.75, 76, 0.75, 0.56], // E5
  [4 * 4 + 1.5, 74, 2.0, 0.64], // D5
  [5 * 4 + 0.0, 76, 0.75, 0.64], // E5
  [5 * 4 + 0.75, 74, 0.75, 0.58], // D5
  [5 * 4 + 1.5, 73, 2.0, 0.62], // C#5
  [6 * 4 + 0.0, 74, 0.75, 0.64], // D5
  [6 * 4 + 0.75, 76, 0.75, 0.66], // E5
  [6 * 4 + 1.5, 78, 2.0, 0.72], // F#5
  [7 * 4 + 0.0, 76, 1.5, 0.68], // E5
  [7 * 4 + 1.5, 81, 1.75, 0.76], // A5
  [7 * 4 + 3.5, 78, 0.5, 0.64], // F#5 pickup

  // Bars 9-16: Uplifting Chorus Soar
  [8 * 4 + 0.0, 78, 1.5, 0.85], // F#5
  [8 * 4 + 1.5, 76, 0.5, 0.7], // E5
  [8 * 4 + 2.0, 74, 1.5, 0.8], // D5
  [8 * 4 + 3.5, 76, 0.5, 0.72], // E5
  [9 * 4 + 0.0, 76, 1.5, 0.86], // E5
  [9 * 4 + 1.5, 73, 0.5, 0.72], // C#5
  [9 * 4 + 2.0, 69, 1.75, 0.76], // A4
  [10 * 4 + 0.0, 74, 0.75, 0.8], // D5
  [10 * 4 + 0.75, 76, 0.75, 0.82], // E5
  [10 * 4 + 1.5, 78, 1.5, 0.88], // F#5
  [10 * 4 + 3.0, 81, 1.0, 0.9], // A5
  [11 * 4 + 0.0, 86, 2.25, 0.94], // D6 (bright soaring crest)
  [11 * 4 + 2.5, 85, 0.75, 0.84], // C#6
  [11 * 4 + 3.25, 81, 0.75, 0.8], // A5

  [12 * 4 + 0.0, 83, 1.5, 0.88], // B5
  [12 * 4 + 1.5, 81, 0.5, 0.76], // A5
  [12 * 4 + 2.0, 78, 1.75, 0.84], // F#5
  [13 * 4 + 0.0, 76, 1.0, 0.82], // E5
  [13 * 4 + 1.0, 78, 0.75, 0.84], // F#5
  [13 * 4 + 1.75, 79, 1.5, 0.86], // G5
  [14 * 4 + 0.0, 78, 1.0, 0.84], // F#5
  [14 * 4 + 1.0, 76, 1.0, 0.82], // E5
  [14 * 4 + 2.0, 73, 1.75, 0.78], // C#5
  [15 * 4 + 0.0, 74, 3.25, 0.88], // D5 (heroic home)

  // Bars 17-24: Inspirational Reprise (Calm Glow -> Loop Ready)
  [16 * 4 + 0.0, 78, 1.25, 0.76],
  [16 * 4 + 1.5, 76, 0.5, 0.65],
  [16 * 4 + 2.0, 74, 1.75, 0.74],
  [17 * 4 + 0.0, 73, 1.25, 0.72],
  [17 * 4 + 1.5, 76, 0.5, 0.66],
  [17 * 4 + 2.0, 81, 1.75, 0.78],
  [18 * 4 + 0.0, 78, 1.5, 0.78],
  [18 * 4 + 1.5, 74, 0.5, 0.66],
  [18 * 4 + 2.0, 71, 1.75, 0.72],
  [19 * 4 + 0.0, 74, 2.5, 0.76],
  [20 * 4 + 0.0, 76, 1.5, 0.76],
  [20 * 4 + 1.5, 79, 0.5, 0.7],
  [20 * 4 + 2.0, 78, 1.75, 0.76],
  [21 * 4 + 0.0, 81, 1.5, 0.82],
  [21 * 4 + 1.5, 78, 0.5, 0.7],
  [21 * 4 + 2.0, 74, 1.75, 0.74],
  [22 * 4 + 0.0, 78, 1.5, 0.78],
  [22 * 4 + 1.5, 76, 0.5, 0.68],
  [22 * 4 + 2.0, 74, 1.75, 0.74],
  [23 * 4 + 0.0, 73, 2.0, 0.68],
  [23 * 4 + 2.25, 76, 1.5, 0.64],
];

function createStudioReverbBuffer(ctx: BaseAudioContext, seconds = 2.4): AudioBuffer {
  const rate = ctx.sampleRate;
  const length = Math.floor(rate * seconds);
  const impulse = ctx.createBuffer(2, length, rate);
  for (let ch = 0; ch < 2; ch += 1) {
    const data = impulse.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < length; i += 1) {
      const t = i / length;
      const env = Math.pow(1 - t, 2.5) * (1 - Math.exp(-i / (rate * 0.014)));
      const white = Math.random() * 2 - 1;
      lp = lp * 0.68 + white * 0.32;
      data[i] = lp * env;
    }
  }
  return impulse;
}

function createNoiseBuffer(ctx: BaseAudioContext, seconds = 1.2): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i += 1) {
    data[i] = Math.random() * 2 - 1;
  }
  return buf;
}

function encodeStereoWavWithSeamlessWrap(
  rendered: AudioBuffer,
  loopFrames: number
): Blob {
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

    // Smooth soft-clip saturation at +/-0.97
    const lClamped = Math.tanh(lSample * 0.92);
    const rClamped = Math.tanh(rSample * 0.92);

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

  // Master mastering bus: clean sub-30Hz rolloff + warm glue compressor
  const masterHp = ctx.createBiquadFilter();
  masterHp.type = 'highpass';
  masterHp.frequency.value = 30;

  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -14;
  compressor.knee.value = 16;
  compressor.ratio.value = 3.2;
  compressor.attack.value = 0.012;
  compressor.release.value = 0.22;

  const masterGain = ctx.createGain();
  masterGain.gain.value = 0.9;
  masterGain.connect(masterHp);
  masterHp.connect(compressor);
  compressor.connect(ctx.destination);

  // Spacious corporate concert-hall reverb
  const reverb = ctx.createConvolver();
  reverb.buffer = createStudioReverbBuffer(ctx, 2.35);
  const reverbReturn = ctx.createGain();
  reverbReturn.gain.value = 0.34;
  reverb.connect(reverbReturn);
  reverbReturn.connect(masterGain);

  // Signature dotted-8th + quarter stereo delay bus (creates the iconic uplifting corporate guitar & piano bounce)
  const delayL = ctx.createDelay(1.5);
  delayL.delayTime.value = BEAT_SEC * 0.75; // dotted 8th
  const delayR = ctx.createDelay(1.5);
  delayR.delayTime.value = BEAT_SEC * 0.5; // 8th note
  const delayToneL = ctx.createBiquadFilter();
  delayToneL.type = 'lowpass';
  delayToneL.frequency.value = 2600;
  const delayToneR = ctx.createBiquadFilter();
  delayToneR.type = 'lowpass';
  delayToneR.frequency.value = 2400;

  const fbL = ctx.createGain();
  const fbR = ctx.createGain();
  fbL.gain.value = 0.34;
  fbR.gain.value = 0.3;
  const panL = ctx.createStereoPanner();
  const panR = ctx.createStereoPanner();
  panL.pan.value = -0.52;
  panR.pan.value = 0.52;
  const delayOut = ctx.createGain();
  delayOut.gain.value = 0.3;

  delayL.connect(delayToneL);
  delayToneL.connect(fbL);
  fbL.connect(delayR);

  delayR.connect(delayToneR);
  delayToneR.connect(fbR);
  fbR.connect(delayL);

  delayToneL.connect(panL);
  delayToneR.connect(panR);
  panL.connect(delayOut);
  panR.connect(delayOut);
  delayOut.connect(masterGain);
  delayOut.connect(reverb);

  const noiseBuf = createNoiseBuffer(ctx, 1.2);

  // 1. Bright Warm Grand Piano (multi-harmonic string decay + subtle felt hammer transient)
  const triggerGrandPianoNote = (
    startTime: number,
    dur: number,
    midi: number,
    vel: number,
    delaySend = 0.16
  ) => {
    const freq = midiToHz(midi);
    const bodyFilter = ctx.createBiquadFilter();
    bodyFilter.type = 'lowpass';
    bodyFilter.frequency.setValueAtTime(Math.min(4800, freq * 6.5), startTime);
    bodyFilter.frequency.exponentialRampToValueAtTime(Math.max(720, freq * 2.1), startTime + Math.min(dur, 1.4));
    bodyFilter.Q.value = 0.6;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(0.115 * vel, startTime + 0.008);
    env.gain.exponentialRampToValueAtTime(0.045 * vel, startTime + Math.min(dur * 0.45, 0.55));
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + dur + 0.12);

    const pan = ctx.createStereoPanner();
    pan.pan.value = Math.max(-0.45, Math.min(0.45, (midi - 62) * 0.016));

    // Fundamental + slightly detuned unison + 2nd & 3rd string harmonics
    const osc1 = ctx.createOscillator();
    osc1.type = 'triangle';
    osc1.frequency.value = freq;

    const osc2 = ctx.createOscillator();
    osc2.type = 'sine';
    osc2.frequency.value = freq * 1.0012;

    const osc3 = ctx.createOscillator();
    osc3.type = 'sine';
    osc3.frequency.value = freq * 2;
    const g3 = ctx.createGain();
    g3.gain.value = 0.34;

    osc1.connect(bodyFilter);
    osc2.connect(bodyFilter);
    osc3.connect(g3);
    g3.connect(bodyFilter);

    // Subtle soft felt hammer tap
    const hammer = ctx.createBufferSource();
    hammer.buffer = noiseBuf;
    const hBp = ctx.createBiquadFilter();
    hBp.type = 'bandpass';
    hBp.frequency.value = 1750;
    hBp.Q.value = 1.5;
    const hEnv = ctx.createGain();
    hEnv.gain.setValueAtTime(0.0001, startTime);
    hEnv.gain.linearRampToValueAtTime(0.022 * vel, startTime + 0.002);
    hEnv.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.018);
    hammer.connect(hBp);
    hBp.connect(hEnv);
    hEnv.connect(pan);

    bodyFilter.connect(env);
    env.connect(pan);
    pan.connect(masterGain);
    pan.connect(reverb);

    if (delaySend > 0) {
      const dGain = ctx.createGain();
      dGain.gain.value = delaySend;
      pan.connect(dGain);
      dGain.connect(delayL);
    }

    osc1.start(startTime);
    osc2.start(startTime);
    osc3.start(startTime);
    hammer.start(startTime);

    const stopAt = startTime + dur + 0.16;
    osc1.stop(stopAt);
    osc2.stop(stopAt);
    osc3.stop(stopAt);
    hammer.stop(startTime + 0.03);
  };

  // 2. Signature Corporate Palm-Muted Delay Electric Guitar Ostinato
  const triggerMutedGuitar = (
    startTime: number,
    midi: number,
    vel: number,
    panPos = -0.22
  ) => {
    const freq = midiToHz(midi);
    const osc1 = ctx.createOscillator();
    osc1.type = 'sawtooth';
    osc1.frequency.value = freq;

    const osc2 = ctx.createOscillator();
    osc2.type = 'triangle';
    osc2.frequency.value = freq * 1.0018;

    const palmFilter = ctx.createBiquadFilter();
    palmFilter.type = 'lowpass';
    palmFilter.frequency.setValueAtTime(1650, startTime);
    palmFilter.frequency.exponentialRampToValueAtTime(340, startTime + 0.11);
    palmFilter.Q.value = 1.6;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(0.095 * vel, startTime + 0.005);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.155);

    const pan = ctx.createStereoPanner();
    pan.pan.value = panPos;

    osc1.connect(palmFilter);
    osc2.connect(palmFilter);
    palmFilter.connect(env);
    env.connect(pan);
    pan.connect(masterGain);
    pan.connect(delayL);
    pan.connect(reverb);

    osc1.start(startTime);
    osc2.start(startTime);
    osc1.stop(startTime + 0.18);
    osc2.stop(startTime + 0.18);
  };

  // 3. Soaring Wide Cinema Strings Ensemble (swelling warm orchestral lift)
  const triggerCinemaStrings = (
    startTime: number,
    dur: number,
    notes: number[],
    intensity: number
  ) => {
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(520, startTime);
    lp.frequency.linearRampToValueAtTime(1450 + intensity * 650, startTime + dur * 0.58);
    lp.frequency.linearRampToValueAtTime(840, startTime + dur);
    lp.Q.value = 0.65;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(0.095 * intensity, startTime + Math.min(0.65, dur * 0.32));
    env.gain.setValueAtTime(0.09 * intensity, startTime + Math.max(0.7, dur - 0.35));
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + dur + 0.35);

    lp.connect(env);
    env.connect(masterGain);
    env.connect(reverb);

    notes.forEach((midi, idx) => {
      const freq = midiToHz(midi);
      const detunes = [-5.5, 0, 5.5];
      detunes.forEach((cents, dIdx) => {
        const osc = ctx.createOscillator();
        osc.type = dIdx === 1 ? 'triangle' : 'sawtooth';
        osc.frequency.value = freq;
        osc.detune.value = cents;

        const pan = ctx.createStereoPanner();
        pan.pan.value = ((idx + dIdx) % 3 - 1) * 0.42;

        const voiceGain = ctx.createGain();
        voiceGain.gain.value = (dIdx === 1 ? 0.55 : 0.32) / notes.length;

        osc.connect(voiceGain);
        voiceGain.connect(pan);
        pan.connect(lp);

        osc.start(startTime);
        osc.stop(startTime + dur + 0.4);
      });
    });
  };

  // 4. Driving Warm Pop Bass (tight root anchor)
  const triggerPopBass = (startTime: number, dur: number, midi: number, vel: number) => {
    const freq = midiToHz(midi);
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.value = freq;

    const body = ctx.createOscillator();
    body.type = 'triangle';
    body.frequency.value = freq;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(420, startTime);
    lp.frequency.exponentialRampToValueAtTime(190, startTime + Math.min(dur, 0.3));

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(0.24 * vel, startTime + 0.015);
    env.gain.setValueAtTime(0.19 * vel, startTime + Math.max(0.05, dur - 0.12));
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + dur);

    sub.connect(env);
    body.connect(lp);
    lp.connect(env);
    env.connect(masterGain);

    sub.start(startTime);
    body.start(startTime);
    sub.stop(startTime + dur + 0.04);
    body.stop(startTime + dur + 0.04);
  };

  // 5. Inspiring Singing Lead (Warm Flute/Synth Bell + Piano Sparkle)
  const triggerInspiringLead = (startTime: number, dur: number, midi: number, vel: number) => {
    // Piano octave double for bright uplifting clarity
    triggerGrandPianoNote(startTime, dur + 0.25, midi, vel * 0.72, 0.25);

    const freq = midiToHz(midi);
    const osc1 = ctx.createOscillator();
    osc1.type = 'triangle';
    osc1.frequency.value = freq;

    const osc2 = ctx.createOscillator();
    osc2.type = 'sine';
    osc2.frequency.value = freq * 1.0014;

    const vib = ctx.createOscillator();
    const vibGain = ctx.createGain();
    vib.frequency.value = 5.4;
    vibGain.gain.setValueAtTime(0, startTime);
    vibGain.gain.linearRampToValueAtTime(freq * 0.0038, startTime + 0.28);
    vib.connect(vibGain);
    vibGain.connect(osc1.frequency);
    vibGain.connect(osc2.frequency);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(2200, startTime);
    lp.frequency.exponentialRampToValueAtTime(1350, startTime + dur);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(0.115 * vel, startTime + 0.05);
    env.gain.setValueAtTime(0.1 * vel, startTime + Math.max(0.07, dur - 0.12));
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + dur + 0.18);

    osc1.connect(lp);
    osc2.connect(lp);
    lp.connect(env);
    env.connect(masterGain);
    env.connect(reverb);
    env.connect(delayR);

    osc1.start(startTime);
    osc2.start(startTime);
    vib.start(startTime);
    const stopAt = startTime + dur + 0.24;
    osc1.stop(stopAt);
    osc2.stop(stopAt);
    vib.stop(stopAt);
  };

  // 6. Modern Corporate Kick, Layered Clap & Crisp 16th Shaker
  const triggerWarmKick = (startTime: number, vel = 0.85) => {
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(118, startTime);
    osc.frequency.exponentialRampToValueAtTime(46, startTime + 0.095);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 240;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(0.32 * vel, startTime + 0.004);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.24);

    osc.connect(lp);
    lp.connect(env);
    env.connect(masterGain);

    osc.start(startTime);
    osc.stop(startTime + 0.28);
  };

  const triggerStudioClap = (startTime: number, vel = 0.72) => {
    // 3 staggered noise bursts + soft body thump = warm corporate pop clap
    [0, 0.011, 0.022].forEach((offset, idx) => {
      const t = startTime + offset;
      const src = ctx.createBufferSource();
      src.buffer = noiseBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1480 + idx * 190;
      bp.Q.value = 1.8;

      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, t);
      env.gain.linearRampToValueAtTime(0.062 * vel, t + 0.003);
      env.gain.exponentialRampToValueAtTime(0.0001, t + (idx === 2 ? 0.13 : 0.032));

      const pan = ctx.createStereoPanner();
      pan.pan.value = idx === 0 ? -0.14 : idx === 1 ? 0.14 : 0.0;

      src.connect(bp);
      bp.connect(env);
      env.connect(pan);
      pan.connect(masterGain);
      pan.connect(reverb);

      src.start(t);
      src.stop(t + 0.15);
    });
  };

  const triggerCrispShaker = (startTime: number, accent: number) => {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 6800;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(0.024 * accent, startTime + 0.005);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.048);

    const pan = ctx.createStereoPanner();
    pan.pan.value = 0.2;

    src.connect(hp);
    hp.connect(env);
    env.connect(pan);
    pan.connect(masterGain);

    src.start(startTime);
    src.stop(startTime + 0.06);
  };

  const triggerReverseSwellAndCrash = (impactTime: number, strength = 0.85) => {
    const swellDur = BEAT_SEC * 2;
    const start = Math.max(0.01, impactTime - swellDur);
    const swellSrc = ctx.createBufferSource();
    swellSrc.buffer = noiseBuf;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(550, start);
    bp.frequency.exponentialRampToValueAtTime(4200, impactTime);
    bp.Q.value = 1.1;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, start);
    env.gain.exponentialRampToValueAtTime(0.075 * strength, impactTime - 0.02);
    env.gain.exponentialRampToValueAtTime(0.0001, impactTime + 0.05);

    swellSrc.connect(bp);
    bp.connect(env);
    env.connect(masterGain);
    env.connect(reverb);
    swellSrc.start(start);
    swellSrc.stop(impactTime + 0.06);

    // Warm cymbal wash right on the downbeat
    const crashSrc = ctx.createBufferSource();
    crashSrc.buffer = noiseBuf;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 3400;
    const cEnv = ctx.createGain();
    cEnv.gain.setValueAtTime(0.0001, impactTime);
    cEnv.gain.linearRampToValueAtTime(0.065 * strength, impactTime + 0.015);
    cEnv.gain.exponentialRampToValueAtTime(0.0001, impactTime + 1.15);

    crashSrc.connect(hp);
    hp.connect(cEnv);
    cEnv.connect(masterGain);
    cEnv.connect(reverb);
    crashSrc.start(impactTime);
    crashSrc.stop(impactTime + 1.18);
  };

  // Smooth transition swells into Momentum (Bar 5) and Peak Chorus (Bar 9)
  triggerReverseSwellAndCrash(4 * BAR_SEC, 0.6);
  triggerReverseSwellAndCrash(8 * BAR_SEC, 1.0);
  triggerReverseSwellAndCrash(16 * BAR_SEC, 0.72);

  // Schedule all 24 bars
  PROGRESSION.forEach((bar, barIdx) => {
    const barStart = barIdx * BAR_SEC;
    const isPeak = barIdx >= 8 && barIdx < 16;
    const isReprise = barIdx >= 16;
    const isIntro = barIdx < 4;

    // 1. Bright Piano Chords (steady uplifting hits on beat 1 and syncopated 2.5)
    bar.pianoChord.forEach((note, idx) => {
      triggerGrandPianoNote(
        barStart + idx * 0.012,
        BEAT_SEC * 2.5,
        note,
        isPeak ? 0.88 : isIntro ? 0.66 : 0.76,
        0.18
      );
    });
    bar.pianoChord.slice(1, 5).forEach((note, idx) => {
      triggerGrandPianoNote(
        barStart + BEAT_SEC * 2.5 + idx * 0.01,
        BEAT_SEC * 1.45,
        note,
        isPeak ? 0.7 : 0.56,
        0.14
      );
    });

    // 2. Signature Flowing Bright Piano 8th-Note Arpeggio (gives uplifting forward motion)
    bar.pianoArp.forEach((note, step) => {
      const t = barStart + step * (BEAT_SEC * 0.5);
      triggerGrandPianoNote(
        t,
        BEAT_SEC * 0.75,
        note,
        isIntro ? 0.42 : isPeak ? 0.56 : 0.48,
        0.24
      );
    });

    // 3. Corporate Palm-Muted Delayed Guitar Ostinato (from Bar 1 through 24)
    bar.mutedNotes.forEach((note, step) => {
      const t = barStart + step * (BEAT_SEC * 0.5);
      const accent = step % 2 === 0 ? 1.0 : 0.74;
      const level = isIntro ? 0.62 : isPeak ? 1.0 : 0.84;
      triggerMutedGuitar(t, note, accent * level, -0.22);
    });

    // 4. Soaring Cinema Strings (soft warm bloom from Bar 1, big orchestral lift from Bar 8)
    const stringIntensity = isIntro ? 0.48 : isPeak ? 1.0 : isReprise ? 0.82 : 0.68;
    triggerCinemaStrings(barStart, BAR_SEC, bar.strings, stringIntensity);

    // 5. Anchoring Pop Bass (starts softly at Bar 3, drives cleanly from Bar 5)
    if (barIdx >= 2) {
      const bassVel = isPeak ? 0.96 : isReprise ? 0.84 : 0.72;
      triggerPopBass(barStart, BEAT_SEC * 1.9, bar.bass, bassVel);
      triggerPopBass(barStart + BEAT_SEC * 2.0, BEAT_SEC * 0.95, bar.bass, bassVel * 0.82);
      triggerPopBass(barStart + BEAT_SEC * 3.0, BEAT_SEC * 0.95, bar.bass, bassVel * 0.86);
    }

    // 6. Uplifting Corporate Percussion
    if (barIdx >= 4) {
      // Four-on-the-floor warm pop kick
      const kickLevel = isPeak ? 0.95 : isReprise ? 0.78 : 0.7;
      for (let b = 0; b < 4; b += 1) {
        triggerWarmKick(barStart + b * BEAT_SEC, b === 0 ? kickLevel : kickLevel * 0.86);
      }

      // Layered studio clap on beats 2 and 4
      if (isPeak || isReprise) {
        triggerStudioClap(barStart + BEAT_SEC * 1, isPeak ? 0.85 : 0.64);
        triggerStudioClap(barStart + BEAT_SEC * 3, isPeak ? 0.9 : 0.68);
      }

      // Crisp 16th-note shaker drive
      const shakerAccents = [1.0, 0.34, 0.68, 0.4];
      for (let s = 0; s < 16; s += 1) {
        const sLevel = isPeak ? 1.0 : 0.72;
        triggerCrispShaker(
          barStart + s * (BEAT_SEC * 0.25),
          shakerAccents[s % 4] * sLevel
        );
      }
    }
  });

  // 7. Signature Bright Inspiring Lead Theme
  INSPIRING_LEAD_THEME.forEach(([beatStart, midi, durBeats, vel]) => {
    triggerInspiringLead(beatStart * BEAT_SEC, durBeats * BEAT_SEC, midi, vel);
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
        title: 'AVALON ANTHEM (Inspiring Instrumental)',
        artist: 'AVALON INVESTMENT',
        album: 'Inspiring Corporate Journey',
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
    a.download = 'AVALON-ANTHEM-Inspiring-Instrumental.wav';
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
