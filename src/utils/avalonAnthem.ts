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
  if (typeof window === 'undefined') return 0.55;
  try {
    const raw = window.localStorage.getItem(VOLUME_STORAGE_KEY);
    if (!raw) return 0.55;
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 1) {
      return parsed;
    }
  } catch {
    // Ignore storage restriction
  }
  return 0.55;
}

function saveVolumePreference(volume: number): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(VOLUME_STORAGE_KEY, String(Math.round(volume * 100) / 100));
  } catch {
    // Ignore storage restriction
  }
}

// MIDI note -> frequency Hz
function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

// 16-bar uplifting, calm-of-mind executive journey progression in D Major / B Minor (88 BPM)
// Part A (Bars 0..7): Calm Journey -> Part B (Bars 8..15): Inspiring Horizon
const BARS = 16;
const BPM = 88;
const BEAT_SEC = 60 / BPM; // ~0.6818s
const BAR_SEC = BEAT_SEC * 4; // ~2.7273s
const LOOP_DURATION_SEC = BAR_SEC * BARS; // ~43.636s
const TAIL_SEC = 2.4;

interface ChordDef {
  bass: number;
  pad: number[];
  arp: number[];
}

const CHORD_PROGRESSION: ChordDef[] = [
  // Bars 1-4: Bm9 -> Gmaj9 -> Dmaj9 -> A6sus4
  { bass: 47, pad: [54, 57, 61, 62, 66], arp: [62, 66, 69, 73, 74, 73, 69, 66] }, // Bm9
  { bass: 43, pad: [55, 59, 62, 66, 69], arp: [62, 66, 67, 71, 74, 71, 67, 66] }, // Gmaj9
  { bass: 50, pad: [57, 61, 62, 66, 69], arp: [62, 66, 69, 73, 76, 73, 69, 66] }, // Dmaj9
  { bass: 45, pad: [52, 57, 59, 62, 64], arp: [64, 67, 69, 73, 76, 73, 69, 64] }, // A6sus4 -> A
  // Bars 5-8: Bm9 -> Gmaj9 -> Em9 -> A13sus4
  { bass: 47, pad: [54, 57, 61, 62, 66], arp: [62, 66, 69, 73, 74, 73, 69, 66] },
  { bass: 43, pad: [55, 59, 62, 66, 69], arp: [62, 66, 67, 71, 74, 71, 67, 66] },
  { bass: 40, pad: [52, 55, 59, 62, 66], arp: [59, 64, 66, 67, 71, 67, 66, 64] }, // Em9
  { bass: 45, pad: [52, 55, 57, 59, 64], arp: [64, 67, 69, 71, 76, 73, 69, 64] }, // A13sus4
  // Bars 9-12: Inspiring Horizon Lift (Gmaj9 -> Aadd9 -> Bm9 -> Dmaj7/F#)
  { bass: 43, pad: [55, 59, 62, 66, 69], arp: [62, 66, 67, 71, 74, 78, 74, 71] },
  { bass: 45, pad: [57, 61, 64, 69, 71], arp: [64, 69, 71, 73, 76, 81, 76, 73] },
  { bass: 47, pad: [54, 59, 62, 66, 73], arp: [66, 69, 73, 74, 78, 74, 73, 69] },
  { bass: 42, pad: [54, 57, 61, 62, 66], arp: [62, 66, 69, 73, 78, 73, 69, 66] }, // D/F#
  // Bars 13-16: Gmaj9 -> Em9 -> A13sus4 -> Dmaj9 (Resolution)
  { bass: 43, pad: [55, 59, 62, 66, 69], arp: [62, 66, 67, 71, 74, 78, 74, 71] },
  { bass: 40, pad: [52, 55, 59, 62, 66], arp: [59, 64, 66, 67, 71, 74, 71, 67] },
  { bass: 45, pad: [52, 55, 57, 61, 64], arp: [61, 64, 67, 69, 73, 76, 73, 69] },
  { bass: 50, pad: [54, 57, 61, 62, 69], arp: [62, 66, 69, 73, 76, 74, 69, 66] },
];

// Signature AVALON Theme Melody (bar offset in beats, midi, duration in beats, velocity)
const ANTHEM_MELODY: Array<[number, number, number, number]> = [
  // Bars 5-8: Gentle intro motif
  [4 * 4 + 0.0, 74, 1.5, 0.55], // D5
  [4 * 4 + 1.5, 73, 0.5, 0.45], // C#5
  [4 * 4 + 2.0, 71, 1.75, 0.52], // B4
  [5 * 4 + 0.0, 69, 1.5, 0.52], // A4
  [5 * 4 + 1.5, 71, 0.5, 0.46], // B4
  [5 * 4 + 2.0, 74, 1.75, 0.56], // D5
  [6 * 4 + 0.0, 76, 1.5, 0.58], // E5
  [6 * 4 + 1.5, 74, 0.5, 0.48], // D5
  [6 * 4 + 2.0, 71, 1.5, 0.52], // B4
  [7 * 4 + 0.0, 73, 2.5, 0.54], // C#5
  [7 * 4 + 3.0, 74, 0.9, 0.48], // D5 pickup

  // Bars 9-12: Inspiring Horizon Soar
  [8 * 4 + 0.0, 78, 1.5, 0.68], // F#5
  [8 * 4 + 1.5, 76, 0.5, 0.54], // E5
  [8 * 4 + 2.0, 74, 1.5, 0.62], // D5
  [8 * 4 + 3.5, 76, 0.5, 0.54], // E5
  [9 * 4 + 0.0, 76, 1.5, 0.66], // E5
  [9 * 4 + 1.5, 73, 0.5, 0.54], // C#5
  [9 * 4 + 2.0, 69, 1.75, 0.56], // A4
  [10 * 4 + 0.0, 74, 1.0, 0.62], // D5
  [10 * 4 + 1.0, 76, 1.0, 0.64], // E5
  [10 * 4 + 2.0, 78, 1.75, 0.7], // F#5
  [11 * 4 + 0.0, 81, 2.25, 0.72], // A5 (soaring peak)
  [11 * 4 + 2.5, 78, 1.25, 0.62], // F#5

  // Bars 13-16: Confident Resolve
  [12 * 4 + 0.0, 78, 1.5, 0.65], // F#5
  [12 * 4 + 1.5, 76, 0.5, 0.55], // E5
  [12 * 4 + 2.0, 74, 1.75, 0.6], // D5
  [13 * 4 + 0.0, 71, 1.5, 0.58], // B4
  [13 * 4 + 1.5, 74, 0.5, 0.52], // D5
  [13 * 4 + 2.0, 76, 1.75, 0.6], // E5
  [14 * 4 + 0.0, 76, 1.5, 0.62], // E5
  [14 * 4 + 1.5, 74, 0.5, 0.52], // D5
  [14 * 4 + 2.0, 73, 1.75, 0.56], // C#5
  [15 * 4 + 0.0, 74, 3.4, 0.64], // D5 (warm home)
];

function createStudioReverbBuffer(ctx: BaseAudioContext, seconds = 2.2): AudioBuffer {
  const rate = ctx.sampleRate;
  const length = Math.floor(rate * seconds);
  const impulse = ctx.createBuffer(2, length, rate);
  for (let ch = 0; ch < 2; ch += 1) {
    const data = impulse.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < length; i += 1) {
      const t = i / length;
      const env = Math.pow(1 - t, 2.7) * (1 - Math.exp(-i / (rate * 0.015)));
      const white = Math.random() * 2 - 1;
      // Gentle warm damping on the reverb tail
      lp = lp * 0.72 + white * 0.28;
      data[i] = lp * env;
    }
  }
  return impulse;
}

function createNoiseBuffer(ctx: BaseAudioContext, seconds = 0.25): AudioBuffer {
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
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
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

    // Soft saturation limiter at +/-0.98
    const lClamped = Math.max(-0.98, Math.min(0.98, lSample));
    const rClamped = Math.max(-0.98, Math.min(0.98, rSample));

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

  // Master chain: Warm compressor + gentle tilt filter
  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -16;
  compressor.knee.value = 18;
  compressor.ratio.value = 3;
  compressor.attack.value = 0.015;
  compressor.release.value = 0.25;

  const masterGain = ctx.createGain();
  masterGain.gain.value = 0.85;
  masterGain.connect(compressor);
  compressor.connect(ctx.destination);

  // Warm studio reverb bus
  const reverb = ctx.createConvolver();
  reverb.buffer = createStudioReverbBuffer(ctx, 2.1);
  const reverbReturn = ctx.createGain();
  reverbReturn.gain.value = 0.36;
  reverb.connect(reverbReturn);
  reverbReturn.connect(masterGain);

  // Stereo dotted-8th delay bus for inspiring spaciousness
  const delayL = ctx.createDelay(1.5);
  delayL.delayTime.value = BEAT_SEC * 0.75;
  const delayR = ctx.createDelay(1.5);
  delayR.delayTime.value = BEAT_SEC * 0.5;
  const fbL = ctx.createGain();
  const fbR = ctx.createGain();
  fbL.gain.value = 0.32;
  fbR.gain.value = 0.28;
  const panL = ctx.createStereoPanner();
  const panR = ctx.createStereoPanner();
  panL.pan.value = -0.45;
  panR.pan.value = 0.45;
  const delayOut = ctx.createGain();
  delayOut.gain.value = 0.26;

  delayL.connect(fbL);
  fbL.connect(delayR);
  delayR.connect(fbR);
  fbR.connect(delayL);
  delayL.connect(panL);
  delayR.connect(panR);
  panL.connect(delayOut);
  panR.connect(delayOut);
  delayOut.connect(masterGain);
  delayOut.connect(reverb);

  const noiseBuf = createNoiseBuffer(ctx, 0.2);

  // Helpers to synthesize each warm instrument
  const triggerPadChord = (startTime: number, dur: number, notes: number[]) => {
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(620, startTime);
    filter.frequency.linearRampToValueAtTime(1080, startTime + dur * 0.55);
    filter.frequency.linearRampToValueAtTime(680, startTime + dur);
    filter.Q.value = 0.7;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(0.11, startTime + 0.55);
    env.gain.setValueAtTime(0.105, startTime + Math.max(0.6, dur - 0.55));
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + dur + 0.35);

    filter.connect(env);
    env.connect(masterGain);
    env.connect(reverb);

    notes.forEach((midi, idx) => {
      const freq = midiToHz(midi);
      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      osc1.type = 'triangle';
      osc2.type = 'sine';
      osc1.frequency.value = freq;
      osc2.frequency.value = freq * (idx % 2 === 0 ? 1.0022 : 0.9978);

      const voiceGain = ctx.createGain();
      voiceGain.gain.value = 1 / notes.length;
      osc1.connect(voiceGain);
      osc2.connect(voiceGain);
      voiceGain.connect(filter);

      osc1.start(startTime);
      osc2.start(startTime);
      osc1.stop(startTime + dur + 0.4);
      osc2.stop(startTime + dur + 0.4);
    });
  };

  const triggerWarmKeys = (startTime: number, dur: number, midi: number, vel: number) => {
    const freq = midiToHz(midi);
    const body = ctx.createOscillator();
    body.type = 'sine';
    body.frequency.value = freq;

    const tine = ctx.createOscillator();
    tine.type = 'triangle';
    tine.frequency.value = freq * 2;

    const bodyGain = ctx.createGain();
    bodyGain.gain.setValueAtTime(0.0001, startTime);
    bodyGain.gain.linearRampToValueAtTime(0.12 * vel, startTime + 0.015);
    bodyGain.gain.exponentialRampToValueAtTime(0.0001, startTime + dur);

    const tineGain = ctx.createGain();
    tineGain.gain.setValueAtTime(0.0001, startTime);
    tineGain.gain.linearRampToValueAtTime(0.035 * vel, startTime + 0.008);
    tineGain.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.22);

    body.connect(bodyGain);
    tine.connect(tineGain);
    bodyGain.connect(masterGain);
    bodyGain.connect(reverb);
    tineGain.connect(reverb);

    body.start(startTime);
    tine.start(startTime);
    body.stop(startTime + dur + 0.05);
    tine.stop(startTime + 0.28);
  };

  const triggerSubBass = (startTime: number, dur: number, midi: number, vel = 0.85) => {
    const freq = midiToHz(midi);
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = freq;

    const overtone = ctx.createOscillator();
    overtone.type = 'triangle';
    overtone.frequency.value = freq;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 180;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(0.24 * vel, startTime + 0.035);
    env.gain.setValueAtTime(0.2 * vel, startTime + Math.max(0.05, dur - 0.18));
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + dur);

    osc.connect(env);
    overtone.connect(lp);
    lp.connect(env);
    env.connect(masterGain);

    osc.start(startTime);
    overtone.start(startTime);
    osc.stop(startTime + dur + 0.04);
    overtone.stop(startTime + dur + 0.04);
  };

  const triggerMarimbaPluck = (startTime: number, midi: number, panPos: number, vel: number) => {
    const freq = midiToHz(midi);
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = freq;

    const chime = ctx.createOscillator();
    chime.type = 'sine';
    chime.frequency.value = freq * 3;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(0.085 * vel, startTime + 0.008);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.42);

    const chimeEnv = ctx.createGain();
    chimeEnv.gain.setValueAtTime(0.0001, startTime);
    chimeEnv.gain.linearRampToValueAtTime(0.018 * vel, startTime + 0.005);
    chimeEnv.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.08);

    const panner = ctx.createStereoPanner();
    panner.pan.value = panPos;

    osc.connect(env);
    chime.connect(chimeEnv);
    chimeEnv.connect(env);
    env.connect(panner);
    panner.connect(masterGain);
    panner.connect(delayL);
    panner.connect(reverb);

    osc.start(startTime);
    chime.start(startTime);
    osc.stop(startTime + 0.48);
    chime.stop(startTime + 0.12);
  };

  const triggerLeadNote = (startTime: number, dur: number, midi: number, vel: number) => {
    const freq = midiToHz(midi);
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    osc1.type = 'triangle';
    osc2.type = 'sine';
    osc1.frequency.value = freq;
    osc2.frequency.value = freq * 1.0015;

    const vib = ctx.createOscillator();
    const vibGain = ctx.createGain();
    vib.frequency.value = 5.1;
    vibGain.gain.setValueAtTime(0, startTime);
    vibGain.gain.linearRampToValueAtTime(freq * 0.0035, startTime + 0.35);
    vib.connect(vibGain);
    vibGain.connect(osc1.frequency);
    vibGain.connect(osc2.frequency);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1600, startTime);
    lp.frequency.exponentialRampToValueAtTime(1100, startTime + dur);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(0.14 * vel, startTime + 0.065);
    env.gain.setValueAtTime(0.12 * vel, startTime + Math.max(0.08, dur - 0.14));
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
    osc1.stop(startTime + dur + 0.25);
    osc2.stop(startTime + dur + 0.25);
    vib.stop(startTime + dur + 0.25);
  };

  const triggerSoftKick = (startTime: number, vel = 0.85) => {
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(102, startTime);
    osc.frequency.exponentialRampToValueAtTime(43, startTime + 0.13);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 190;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(0.32 * vel, startTime + 0.006);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.28);

    osc.connect(lp);
    lp.connect(env);
    env.connect(masterGain);

    osc.start(startTime);
    osc.stop(startTime + 0.32);
  };

  const triggerSoftRim = (startTime: number, vel = 0.65) => {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1550;
    bp.Q.value = 2.4;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(0.065 * vel, startTime + 0.003);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.065);

    const pan = ctx.createStereoPanner();
    pan.pan.value = 0.12;

    src.connect(bp);
    bp.connect(env);
    env.connect(pan);
    pan.connect(masterGain);
    pan.connect(reverb);

    src.start(startTime);
    src.stop(startTime + 0.08);
  };

  const triggerShaker = (startTime: number, accent: number) => {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 6200;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(0.022 * accent, startTime + 0.008);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.055);

    const pan = ctx.createStereoPanner();
    pan.pan.value = -0.18;

    src.connect(hp);
    hp.connect(env);
    env.connect(pan);
    pan.connect(masterGain);

    src.start(startTime);
    src.stop(startTime + 0.07);
  };

  // Schedule all 16 bars
  CHORD_PROGRESSION.forEach((chord, barIdx) => {
    const barStart = barIdx * BAR_SEC;

    // 1. Lush Pad on every bar
    triggerPadChord(barStart, BAR_SEC, chord.pad);

    // 2. Warm Electric Piano voicings (beat 1 & gentle syncopated lift)
    chord.pad.slice(0, 4).forEach((note, idx) => {
      triggerWarmKeys(barStart + idx * 0.022, BEAT_SEC * 2.4, note, 0.72);
    });
    if (barIdx >= 2) {
      chord.pad.slice(1, 4).forEach((note, idx) => {
        triggerWarmKeys(barStart + BEAT_SEC * 2.5 + idx * 0.018, BEAT_SEC * 1.4, note, 0.5);
      });
    }

    // 3. Warm Sub Bass
    triggerSubBass(barStart, BEAT_SEC * 2.4, chord.bass, barIdx >= 8 ? 0.95 : 0.78);
    triggerSubBass(barStart + BEAT_SEC * 2.5, BEAT_SEC * 1.35, chord.bass, barIdx >= 8 ? 0.85 : 0.65);

    // 4. Inspiring Marimba/Bell Arpeggiator
    chord.arp.forEach((note, step) => {
      const stepTime = barStart + step * (BEAT_SEC * 0.5);
      const pan = step % 2 === 0 ? -0.25 : 0.25;
      const vel = barIdx >= 8 ? 0.88 : 0.68;
      triggerMarimbaPluck(stepTime, note, pan, vel);
    });

    // 5. Calm Heartbeat Percussion (soft intro from bar 4, richer groove from bar 8)
    if (barIdx >= 4) {
      triggerSoftKick(barStart, barIdx >= 8 ? 0.92 : 0.68);
      triggerSoftKick(barStart + BEAT_SEC * 2, barIdx >= 8 ? 0.82 : 0.6);
      if (barIdx >= 8) {
        triggerSoftKick(barStart + BEAT_SEC * 1.5, 0.52);
      }
      triggerSoftRim(barStart + BEAT_SEC * 1, barIdx >= 8 ? 0.72 : 0.5);
      triggerSoftRim(barStart + BEAT_SEC * 3, barIdx >= 8 ? 0.78 : 0.54);

      for (let s = 0; s < 8; s += 1) {
        triggerShaker(barStart + s * (BEAT_SEC * 0.5), s % 2 === 0 ? 1.0 : 0.58);
      }
    }
  });

  // 6. Signature AVALON Anthem Lead Theme
  ANTHEM_MELODY.forEach(([beatStart, midi, durBeats, vel]) => {
    triggerLeadNote(beatStart * BEAT_SEC, durBeats * BEAT_SEC, midi, vel);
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
        title: 'AVALON ANTHEM (Instrumental)',
        artist: 'AVALON INVESTMENT',
        album: 'Business Journey & Calm Focus',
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
    a.download = 'AVALON-ANTHEM-Instrumental.wav';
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
