import React, { useState } from 'react';
import {
  Download,
  Loader2,
  Music2,
  Pause,
  Play,
  SlidersHorizontal,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useLanguage } from '../i18n';
import { avalonAnthem, useAvalonAnthem } from '../utils/avalonAnthem';

interface AvalonAnthemControlProps {
  variant: 'corner' | 'header' | 'card';
  hasMobileBottomBar?: boolean;
}

const EqualizerBars: React.FC<{ active: boolean; dark?: boolean }> = ({
  active,
  dark = false,
}) => (
  <span className="inline-flex items-end gap-[2px] h-3.5 w-3.5 justify-center" aria-hidden="true">
    <span
      className={`w-[2.5px] rounded-full transition-all duration-300 ${
        dark ? 'bg-[#071942]' : 'bg-amber-400'
      } ${active ? 'h-3 animate-pulse' : 'h-1.5 opacity-70'}`}
    />
    <span
      className={`w-[2.5px] rounded-full transition-all duration-300 ${
        dark ? 'bg-[#071942]' : 'bg-amber-400'
      } ${active ? 'h-3.5 animate-pulse [animation-delay:120ms]' : 'h-2.5 opacity-70'}`}
    />
    <span
      className={`w-[2.5px] rounded-full transition-all duration-300 ${
        dark ? 'bg-[#071942]' : 'bg-amber-400'
      } ${active ? 'h-2 animate-pulse [animation-delay:240ms]' : 'h-1.5 opacity-70'}`}
    />
  </span>
);

export const AvalonAnthemControl: React.FC<AvalonAnthemControlProps> = ({
  variant,
  hasMobileBottomBar = false,
}) => {
  const { t } = useLanguage();
  const state = useAvalonAnthem();
  const [expanded, setExpanded] = useState(false);

  const volPct = Math.round(state.volume * 100);

  if (variant === 'header') {
    return (
      <button
        type="button"
        onClick={() => void avalonAnthem.toggle()}
        title={
          state.isPlaying
            ? t('Zima AVALON ANTHEM', 'Pause AVALON ANTHEM')
            : t('Washa AVALON ANTHEM (Instrumental)', 'Play AVALON ANTHEM (Instrumental)')
        }
        aria-label={t('AVALON ANTHEM Play/Pause', 'AVALON ANTHEM Play/Pause')}
        className={`min-h-[38px] lg:min-h-[36px] px-2.5 rounded-lg border text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
          state.isPlaying
            ? 'bg-[#071942] border-amber-400 text-amber-300 shadow-xs'
            : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
        }`}
      >
        {state.isPreparing ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-500 shrink-0" />
        ) : state.isPlaying ? (
          <EqualizerBars active />
        ) : (
          <Music2 className="w-3.5 h-3.5 text-amber-600 shrink-0" />
        )}
        <span className="hidden xl:inline">Anthem</span>
        {state.isPlaying ? (
          <Pause className="w-3 h-3 shrink-0" />
        ) : (
          <Play className="w-3 h-3 shrink-0" />
        )}
      </button>
    );
  }

  if (variant === 'card') {
    return (
      <section className="border-2 border-amber-300/75 bg-gradient-to-br from-[#071942] via-[#0b2358] to-[#051232] text-white rounded-2xl p-4 space-y-3 text-xs shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-0.5 min-w-0">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-amber-400 text-[#071942] flex items-center justify-center shrink-0">
                {state.isPlaying ? (
                  <EqualizerBars active dark />
                ) : (
                  <Music2 className="w-4 h-4" />
                )}
              </div>
              <div>
                <h3 className="font-display font-extrabold text-sm text-amber-300 tracking-wide">
                  AVALON ANTHEM
                </h3>
                <p className="text-[11px] text-blue-100/85">
                  {t(
                    'Mdundo wa Utulivu, Safari & Msukumo wa Biashara (Bila Maneno · Instrumental)',
                    'Calm Journey & Business Idealist Instrumental (Zero Vocals)'
                  )}
                </p>
              </div>
            </div>
          </div>

          <button
            type="button"
            disabled={state.isPreparing}
            onClick={() => void avalonAnthem.toggle()}
            className={`min-h-[40px] px-4 rounded-xl font-extrabold text-xs inline-flex items-center gap-2 cursor-pointer transition-colors shrink-0 ${
              state.isPlaying
                ? 'bg-amber-400 hover:bg-amber-300 text-[#071942]'
                : 'bg-white hover:bg-amber-50 text-[#071942]'
            }`}
          >
            {state.isPreparing ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>{t('Inatengeneza Mdundo...', 'Preparing Beat...')}</span>
              </>
            ) : state.isPlaying ? (
              <>
                <Pause className="w-4 h-4" />
                <span>{t('Zima Anthem', 'Pause Anthem')}</span>
              </>
            ) : (
              <>
                <Play className="w-4 h-4" />
                <span>{t('Cheza Anthem', 'Play Anthem')}</span>
              </>
            )}
          </button>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-white/10">
          <div className="flex items-center gap-2.5 flex-1">
            <button
              type="button"
              onClick={() => avalonAnthem.setVolume(state.volume > 0 ? 0 : 0.55)}
              aria-label={t('Sauti ya Anthem', 'Anthem Volume')}
              className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-amber-300 cursor-pointer shrink-0"
            >
              {state.volume === 0 ? (
                <VolumeX className="w-4 h-4" />
              ) : (
                <Volume2 className="w-4 h-4" />
              )}
            </button>
            <input
              type="range"
              min={0}
              max={100}
              value={volPct}
              onChange={(e) => avalonAnthem.setVolume(Number(e.target.value) / 100)}
              aria-label={t('Kiwango cha Sauti', 'Volume level')}
              className="flex-1 accent-amber-400 cursor-pointer h-1.5"
            />
            <span className="font-mono text-[11px] font-bold text-amber-300 w-9 text-right tabular-nums">
              {volPct}%
            </span>
          </div>

          <button
            type="button"
            disabled={state.isPreparing}
            onClick={() => void avalonAnthem.downloadWav()}
            className="min-h-[36px] px-3 rounded-xl border border-amber-400/50 bg-white/10 hover:bg-white/15 text-amber-200 font-bold text-[11px] inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{t('Pakua Anthem (.WAV) ya Matangazo', 'Download .WAV for Ads')}</span>
          </button>
        </div>

        <p className="text-[11px] text-blue-100/75 leading-relaxed">
          {t(
            'Mdundo unaendelea kucheza kwa utulivu hata unapohama kurasa mbalimbali au kufanya shughuli nyingine kwenye simu.',
            'Plays smoothly in the background across customer screens, dashboard pages, and mobile multitasking.'
          )}
        </p>

        {state.error && (
          <div className="text-[11px] text-rose-200 bg-rose-950/50 border border-rose-400/30 rounded-xl px-3 py-2">
            {state.error}
          </div>
        )}
      </section>
    );
  }

  // Corner unobtrusive widget for Customer Interface & Login screens
  return (
    <div
      className={`fixed right-3 sm:right-4 z-30 no-print flex flex-col items-end gap-2 ${
        hasMobileBottomBar ? 'bottom-[calc(4.25rem+env(safe-area-inset-bottom,0px))] md:bottom-4' : 'bottom-4 pb-safe'
      }`}
    >
      {expanded && (
        <div className="w-64 rounded-2xl bg-[#071942]/95 backdrop-blur-md text-white border border-amber-400/50 shadow-2xl p-3.5 space-y-2.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Music2 className="w-4 h-4 text-amber-400 shrink-0" />
              <div className="min-w-0">
                <div className="font-display font-extrabold text-xs text-amber-300 truncate">
                  AVALON ANTHEM
                </div>
                <div className="text-[10px] text-blue-200 truncate">
                  {t('Utulivu & Msukumo (Instrumental)', 'Calm & Inspiring Beat')}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setExpanded(false)}
              aria-label={t('Funga', 'Close')}
              className="p-1 rounded-lg text-blue-200 hover:bg-white/10 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => avalonAnthem.setVolume(state.volume > 0 ? 0 : 0.55)}
              className="p-1 rounded-lg bg-white/10 text-amber-300 cursor-pointer"
              aria-label="Mute toggle"
            >
              {state.volume === 0 ? (
                <VolumeX className="w-3.5 h-3.5" />
              ) : (
                <Volume2 className="w-3.5 h-3.5" />
              )}
            </button>
            <input
              type="range"
              min={0}
              max={100}
              value={volPct}
              onChange={(e) => avalonAnthem.setVolume(Number(e.target.value) / 100)}
              aria-label="Anthem volume"
              className="flex-1 accent-amber-400 cursor-pointer h-1.5"
            />
            <span className="font-mono text-[10px] text-amber-300 w-8 text-right tabular-nums">
              {volPct}%
            </span>
          </div>

          <div className="flex items-center gap-1.5 pt-0.5">
            <button
              type="button"
              disabled={state.isPreparing}
              onClick={() => void avalonAnthem.toggle()}
              className="flex-1 min-h-[34px] px-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-[#071942] font-extrabold text-[11px] inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              {state.isPreparing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : state.isPlaying ? (
                <Pause className="w-3.5 h-3.5" />
              ) : (
                <Play className="w-3.5 h-3.5" />
              )}
              <span>{state.isPlaying ? t('Zima', 'Pause') : t('Cheza', 'Play')}</span>
            </button>
            <button
              type="button"
              disabled={state.isPreparing}
              onClick={() => void avalonAnthem.downloadWav()}
              title={t('Pakua (.WAV)', 'Download (.WAV)')}
              className="min-h-[34px] px-2.5 rounded-xl border border-amber-400/50 bg-white/10 hover:bg-white/20 text-amber-200 font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>WAV</span>
            </button>
          </div>
        </div>
      )}

      <div className="inline-flex items-center rounded-xl bg-[#071942]/95 backdrop-blur-md border border-amber-400/60 shadow-xl overflow-hidden">
        <button
          type="button"
          disabled={state.isPreparing}
          onClick={() => void avalonAnthem.toggle()}
          aria-label={
            state.isPlaying
              ? t('Zima AVALON ANTHEM', 'Pause AVALON ANTHEM')
              : t('Cheza AVALON ANTHEM', 'Play AVALON ANTHEM')
          }
          className="min-h-[40px] pl-3 pr-2.5 text-white hover:bg-white/10 inline-flex items-center gap-2 cursor-pointer transition-colors"
        >
          {state.isPreparing ? (
            <Loader2 className="w-4 h-4 animate-spin text-amber-400 shrink-0" />
          ) : state.isPlaying ? (
            <EqualizerBars active />
          ) : (
            <Music2 className="w-4 h-4 text-amber-400 shrink-0" />
          )}
          <span className="text-[11px] font-extrabold tracking-wide text-amber-300 whitespace-nowrap">
            AVALON ANTHEM
          </span>
          <span className="w-6 h-6 rounded-lg bg-amber-400 text-[#071942] flex items-center justify-center shrink-0">
            {state.isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
          </span>
        </button>
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          aria-label={t('Mipangilio ya Anthem', 'Anthem settings')}
          className="min-h-[40px] px-2.5 border-l border-white/15 text-blue-200 hover:text-amber-300 hover:bg-white/10 flex items-center justify-center cursor-pointer transition-colors"
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
