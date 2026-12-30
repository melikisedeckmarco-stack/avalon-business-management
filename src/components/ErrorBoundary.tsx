import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import {
  attemptChunkAutoReload,
  clearSwCachesOnly,
  isChunkLoadError,
} from '../utils/lazyWithRetry.ts';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
  autoReloading: boolean;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '', autoReloading: false };
  }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    const rawMsg = error instanceof Error ? error.message : String(error);
    let friendly = rawMsg;
    try {
      const parsed = JSON.parse(rawMsg) as { error?: string; operationType?: string };
      if (parsed && parsed.error) {
        friendly = `Tatizo la Cloud Sync (${parsed.operationType || 'read/write'}): ${parsed.error}`;
      }
    } catch {
      // keep rawMsg
    }
    return {
      hasError: true,
      message: friendly,
      autoReloading: isChunkLoadError(error),
    };
  }

  componentDidCatch(error: unknown) {
    console.error('Avalon UI ErrorBoundary caught:', error);
    if (isChunkLoadError(error)) {
      const triggered = attemptChunkAutoReload();
      if (!triggered) {
        this.setState({ autoReloading: false });
      }
    }
  }

  render() {
    if (this.state.hasError) {
      let isEn = false;
      try {
        isEn = typeof window !== 'undefined' && window.localStorage.getItem('avalon.ui.lang.v1') === 'en';
      } catch {
        isEn = false;
      }
      if (this.state.autoReloading) {
        return (
          <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
            <div className="max-w-sm w-full bg-white border border-slate-200 rounded-2xl p-6 shadow-sm text-center space-y-3">
              <div className="w-9 h-9 rounded-full border-2 border-royal-800 border-t-transparent animate-spin mx-auto" />
              <div className="font-display font-bold text-base text-royal-950">
                {isEn ? 'Updating Application...' : 'Inasasisha Mfumo...'}
              </div>
              <p className="text-xs text-slate-500">
                {isEn
                  ? 'Loading the latest version automatically.'
                  : 'Inapakia toleo jipya la mfumo moja kwa moja.'}
              </p>
            </div>
          </div>
        );
      }
      return (
        <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white border border-red-200 rounded-2xl p-6 shadow-sm space-y-4">
            <div className="flex items-center gap-3 text-red-700">
              <AlertTriangle className="w-6 h-6 shrink-0" />
              <h1 className="font-display font-bold text-lg text-royal-950">
                {isEn ? 'A Temporary Error Occurred' : 'Hitilafu ya Muda Imejitokeza'}
              </h1>
            </div>
            <p className="text-sm text-slate-600 leading-relaxed break-words">
              {this.state.message ||
                (isEn
                  ? 'The system encountered an unexpected error.'
                  : 'Mfumo umepata hitilafu ya ghafla.')}
            </p>
            <button
              type="button"
              onClick={() => {
                void clearSwCachesOnly().finally(() => {
                  window.location.reload();
                });
              }}
              className="w-full min-h-[44px] bg-royal-900 hover:bg-royal-800 text-white font-semibold text-sm rounded-xl px-4 py-2.5 inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              <span>{isEn ? 'Reload Application' : 'Pakia Upya Programu'}</span>
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
