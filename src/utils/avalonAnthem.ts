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
const ANTHEM_AUDIO_URL =
  '/assets/aistudio/Inspiring___CORPORATE_BACKGROUND_MUSIC_NO_COPYRIGHT_256k__24803fd5.mp3';
const ANTHEM_DOWNLOAD_FILENAME = 'AVALON-ANTHEM.mp3';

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

class AvalonAnthemController {
  private audioEl: HTMLAudioElement | null = null;
  private listeners = new Set<(state: AvalonAnthemState) => void>();
  private state: AvalonAnthemState = {
    isPlaying: false,
    isPreparing: false,
    volume: loadSavedVolume(),
    error: null,
    ready: true,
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

  private ensureAudioElement(): HTMLAudioElement {
    if (!this.audioEl) {
      const el = new Audio(ANTHEM_AUDIO_URL);
      el.loop = true;
      el.preload = 'auto';
      el.volume = this.state.volume;
      el.addEventListener('play', () => {
        this.state.isPlaying = true;
        this.state.error = null;
        this.syncMediaSessionPlaybackState('playing');
        this.emit();
      });
      el.addEventListener('pause', () => {
        this.state.isPlaying = false;
        this.syncMediaSessionPlaybackState('paused');
        this.emit();
      });
      el.addEventListener('loadstart', () => {
        this.state.isPreparing = true;
        this.emit();
      });
      el.addEventListener('waiting', () => {
        this.state.isPreparing = true;
        this.emit();
      });
      el.addEventListener('canplay', () => {
        this.state.isPreparing = false;
        this.state.ready = true;
        this.emit();
      });
      el.addEventListener('playing', () => {
        this.state.isPreparing = false;
        this.state.isPlaying = true;
        this.state.error = null;
        this.emit();
      });
      el.addEventListener('error', () => {
        this.state.isPreparing = false;
        this.state.isPlaying = false;
        this.state.error = 'Imeshindwa kupakia sauti ya AVALON ANTHEM.';
        this.emit();
      });
      this.audioEl = el;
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
        title: 'AVALON ANTHEM',
        artist: 'AVALON INVESTMENT',
        album: 'Official Anthem Instrumental',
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
    this.ensureAudioElement();
    this.state.ready = true;
    return ANTHEM_AUDIO_URL;
  }

  public async play(): Promise<void> {
    try {
      const el = this.ensureAudioElement();
      el.volume = this.state.volume;
      this.state.error = null;
      await el.play();
      this.state.isPlaying = true;
      this.state.isPreparing = false;
      this.emit();
    } catch (err) {
      this.state.isPlaying = false;
      this.state.isPreparing = false;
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
    this.state.isPreparing = false;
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
    const a = document.createElement('a');
    a.href = ANTHEM_AUDIO_URL;
    a.download = ANTHEM_DOWNLOAD_FILENAME;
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
