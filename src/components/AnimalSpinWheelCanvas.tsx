import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import { SAFARI_ANIMALS, type AnimalSpinRound } from '../communityAndSpinTypes';

interface AnimalSpinWheelCanvasProps {
  round: AnimalSpinRound | null;
  serverOffsetMs?: number;
  selectedAnimalIndex?: number | null;
  onSpinVisualComplete?: (roundId: string) => void;
}

function hashRoundOffsetDeg(roundId: string): number {
  let h = 0;
  for (let i = 0; i < roundId.length; i += 1) {
    h = (h * 31 + roundId.charCodeAt(i)) | 0;
  }
  // Stay comfortably within [-5, +5] deg of the 18-deg slice center
  const mod = Math.abs(h) % 11;
  return mod - 5;
}

function polarToCartesian(cx: number, cy: number, r: number, angleDegFromTop: number) {
  const rad = ((angleDegFromTop - 90) * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function buildSlicePath(
  cx: number,
  cy: number,
  r: number,
  startAngle: number,
  endAngle: number
): string {
  const p1 = polarToCartesian(cx, cy, r, startAngle);
  const p2 = polarToCartesian(cx, cy, r, endAngle);
  const largeArc = endAngle - startAngle <= 180 ? '0' : '1';
  return `M ${cx} ${cy} L ${p1.x.toFixed(2)} ${p1.y.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${p2.x.toFixed(2)} ${p2.y.toFixed(2)} Z`;
}

function playBeep(ctx: AudioContext, freq: number, durationSec: number, volume: number) {
  try {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, ctx.currentTime);
    gain.gain.setValueAtTime(volume, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + durationSec);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + durationSec);
  } catch {
    // Ignore Web Audio autoplay blocks
  }
}

export const AnimalSpinWheelCanvas: React.FC<AnimalSpinWheelCanvasProps> = ({
  round,
  serverOffsetMs = 0,
  selectedAnimalIndex = null,
  onSpinVisualComplete,
}) => {
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [rotationDeg, setRotationDeg] = useState(0);
  const [remainingSec, setRemainingSec] = useState(0);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const lastTickRef = useRef<number>(-1);
  const completedNotifyRef = useRef<string | null>(null);

  const sliceCount = SAFARI_ANIMALS.length; // 20
  const sliceDeg = 360 / sliceCount; // 18

  const targetFinalAngle = useMemo(() => {
    if (
      !round ||
      round.winningAnimalIndex === null ||
      round.winningAnimalIndex === undefined
    ) {
      return 0;
    }
    const center = round.winningAnimalIndex * sliceDeg + sliceDeg / 2;
    const offset = hashRoundOffsetDeg(round.id);
    const alignDeg = ((360 - (center + offset)) % 360 + 360) % 360;
    return 12 * 360 + alignDeg;
  }, [round, sliceDeg]);

  useEffect(() => {
    if (!round) {
      setRotationDeg(0);
      setRemainingSec(0);
      return;
    }
    if (round.status === 'COMPLETED' && round.winningAnimalIndex !== null) {
      setRotationDeg(targetFinalAngle);
      setRemainingSec(0);
      return;
    }
    if (round.status !== 'SPINNING' || !round.spinStartedAt || !round.spinEndsAt) {
      setRotationDeg(0);
      setRemainingSec(0);
      return;
    }

    const startMs = Date.parse(round.spinStartedAt);
    const endMs = Date.parse(round.spinEndsAt);
    const totalMs = Math.max(1000, endMs - startMs);
    let rafId = 0;

    const getAudioCtx = (): AudioContext | null => {
      if (!soundEnabled || typeof window === 'undefined') return null;
      if (!audioCtxRef.current) {
        const AudioCtor =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext })
            .webkitAudioContext;
        if (AudioCtor) audioCtxRef.current = new AudioCtor();
      }
      if (audioCtxRef.current?.state === 'suspended') {
        void audioCtxRef.current.resume().catch(() => {});
      }
      return audioCtxRef.current;
    };

    const tick = () => {
      const serverNowMs = Date.now() + serverOffsetMs;
      const elapsed = Math.max(0, serverNowMs - startMs);
      const progress = Math.min(1, elapsed / totalMs);
      const eased = 1 - Math.pow(1 - progress, 4.1);
      const currentDeg = targetFinalAngle * eased;
      setRotationDeg(currentDeg);

      const remSec = Math.max(0, Math.ceil((endMs - serverNowMs) / 1000));
      setRemainingSec(remSec);

      const step = Math.floor(currentDeg / sliceDeg);
      if (step !== lastTickRef.current && progress < 1) {
        lastTickRef.current = step;
        const ctx = getAudioCtx();
        if (ctx) {
          playBeep(ctx, 480 + (step % 8) * 35, 0.035, 0.045);
        }
      }

      if (progress < 1) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        setRotationDeg(targetFinalAngle);
        setRemainingSec(0);
        if (completedNotifyRef.current !== round.id) {
          completedNotifyRef.current = round.id;
          const ctx = getAudioCtx();
          if (ctx) {
            playBeep(ctx, 660, 0.14, 0.08);
            window.setTimeout(() => playBeep(ctx, 880, 0.25, 0.09), 130);
          }
          onSpinVisualComplete?.(round.id);
        }
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [round, serverOffsetMs, soundEnabled, sliceDeg, targetFinalAngle, onSpinVisualComplete]);

  const isSpinningActive = round?.status === 'SPINNING' && remainingSec > 0;
  const showWinnerHighlight =
    round !== null &&
    round.winningAnimalIndex !== null &&
    (round.status === 'COMPLETED' || (round.status === 'SPINNING' && remainingSec === 0));

  const bulbs = useMemo(() => {
    const arr: Array<{ x: number; y: number; odd: boolean }> = [];
    for (let i = 0; i < 20; i += 1) {
      const pt = polarToCartesian(220, 220, 208, i * 18);
      arr.push({ x: pt.x, y: pt.y, odd: i % 2 === 0 });
    }
    return arr;
  }, []);

  const winningAnimal =
    showWinnerHighlight && round?.winningAnimalIndex !== null
      ? SAFARI_ANIMALS[round.winningAnimalIndex]
      : null;

  return (
    <div className="relative flex flex-col items-center">
      <div className="w-full flex items-center justify-between gap-2 mb-3 px-1">
        <div className="text-xs font-bold uppercase tracking-wider text-amber-300 tabular-nums">
          {isSpinningActive
            ? `WANYAMA 20 WANAZUNGUKA · ${remainingSec}s`
            : winningAnimal
            ? `MSHINDI: ${winningAnimal.emoji} ${winningAnimal.swName.toUpperCase()}`
            : round
            ? `${round.roundLabel.toUpperCase()} · WANYAMA 20`
            : 'SPIN YA WANYAMA 20'}
        </div>
        <button
          type="button"
          onClick={() => setSoundEnabled((p) => !p)}
          className="h-8 px-2.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
        >
          {soundEnabled ? (
            <Volume2 className="w-3.5 h-3.5 text-amber-300" />
          ) : (
            <VolumeX className="w-3.5 h-3.5 text-slate-300" />
          )}
          <span>{soundEnabled ? 'Sauti' : 'Kimya'}</span>
        </button>
      </div>

      <div className="relative w-full max-w-[400px] aspect-square select-none">
        {/* Top Fixed Pointer */}
        <div className="absolute left-1/2 -top-2 -translate-x-1/2 z-20 drop-shadow-lg" aria-hidden="true">
          <svg width="40" height="44" viewBox="0 0 42 46">
            <path
              d="M21 44 L4 10 C2 5 6 1 11 1 L31 1 C36 1 40 5 38 10 Z"
              fill="#FBBF24"
              stroke="#071942"
              strokeWidth="3"
            />
            <circle cx="21" cy="13" r="4.5" fill="#071942" />
          </svg>
        </div>

        <svg viewBox="0 0 440 440" className="w-full h-full drop-shadow-2xl">
          <circle cx="220" cy="220" r="216" fill="#04102B" stroke="#FBBF24" strokeWidth="4" />
          <circle cx="220" cy="220" r="198" fill="#071942" />

          {bulbs.map((b, idx) => (
            <circle
              key={idx}
              cx={b.x}
              cy={b.y}
              r="3.8"
              fill={isSpinningActive ? (b.odd ? '#FBBF24' : '#FFFBEB') : b.odd ? '#F59E0B' : '#94A3B8'}
            />
          ))}

          <g style={{ transform: `rotate(${rotationDeg}deg)`, transformOrigin: '220px 220px' }}>
            {SAFARI_ANIMALS.map((animal) => {
              const startDeg = animal.index * sliceDeg;
              const endDeg = startDeg + sliceDeg;
              const midDeg = startDeg + sliceDeg / 2;
              const isWinner =
                showWinnerHighlight && round?.winningAnimalIndex === animal.index;
              const isPicked = !isSpinningActive && selectedAnimalIndex === animal.index;

              return (
                <g key={animal.code}>
                  <path
                    d={buildSlicePath(220, 220, 194, startDeg, endDeg)}
                    fill={animal.color}
                    stroke={isWinner ? '#FBBF24' : isPicked ? '#34D399' : '#04102B'}
                    strokeWidth={isWinner ? 4 : isPicked ? 3 : 1.5}
                  />
                  <g transform={`rotate(${midDeg}, 220, 220)`}>
                    <text x="220" y="50" textAnchor="middle" fontSize="14">
                      {animal.emoji}
                    </text>
                    <text
                      x="220"
                      y="72"
                      textAnchor="middle"
                      fill="#FFFFFF"
                      fontSize="7.4"
                      fontWeight="800"
                    >
                      {animal.swName}
                    </text>
                  </g>
                </g>
              );
            })}
          </g>

          <circle cx="220" cy="220" r="40" fill="#071942" stroke="#FBBF24" strokeWidth="4" />
          <text
            x="220"
            y="214"
            textAnchor="middle"
            fill="#FBBF24"
            fontSize="16"
            fontWeight="900"
          >
            {winningAnimal ? winningAnimal.emoji : '🦁'}
          </text>
          <text
            x="220"
            y="233"
            textAnchor="middle"
            fill="#FFFFFF"
            fontSize="10"
            fontWeight="800"
          >
            {isSpinningActive
              ? `${remainingSec}s`
              : winningAnimal
              ? winningAnimal.swName.toUpperCase()
              : 'WANYAMA 20'}
          </text>
        </svg>
      </div>
    </div>
  );
};
