import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import { SPIN_GROUP_SIZE, type SpinGroup } from '../communityAndSpinTypes';

interface SpinWheelCanvasProps {
  group: SpinGroup | null;
  serverOffsetMs?: number;
  onSpinVisualComplete?: (groupId: string) => void;
}

const SLICE_PALETTE = [
  { bg: '#0E3A8A', accent: '#FBBF24', text: '#FFFFFF' }, // Royal Blue
  { bg: '#047857', accent: '#A7F3D0', text: '#FFFFFF' }, // Emerald
  { bg: '#B45309', accent: '#FEF3C7', text: '#FFFFFF' }, // Amber Gold
  { bg: '#9F1239', accent: '#FECDD3', text: '#FFFFFF' }, // Crimson
  { bg: '#4338CA', accent: '#C7D2FE', text: '#FFFFFF' }, // Indigo
] as const;

function hashGroupOffsetDeg(groupId: string): number {
  let h = 0;
  for (let i = 0; i < groupId.length; i += 1) {
    h = (h * 31 + groupId.charCodeAt(i)) | 0;
  }
  // Keep pointer comfortably inside [-14, +14] degrees around the center of the 72-deg slice
  const mod = Math.abs(h) % 29;
  return mod - 14;
}

function polarToCartesian(cx: number, cy: number, r: number, angleDegFromTop: number) {
  const rad = ((angleDegFromTop - 90) * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function buildSlicePath(cx: number, cy: number, r: number, startAngle: number, endAngle: number): string {
  const p1 = polarToCartesian(cx, cy, r, startAngle);
  const p2 = polarToCartesian(cx, cy, r, endAngle);
  const largeArc = endAngle - startAngle <= 180 ? '0' : '1';
  return `M ${cx} ${cy} L ${p1.x.toFixed(2)} ${p1.y.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${p2.x.toFixed(2)} ${p2.y.toFixed(2)} Z`;
}

function truncateLabel(text: string, maxLen: number): string {
  const clean = text.trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}…`;
}

function playAudioBeep(ctx: AudioContext, freq: number, durationSec: number, volume: number) {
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
    // Ignore audio context autoplay blocks
  }
}

export const SpinWheelCanvas: React.FC<SpinWheelCanvasProps> = ({
  group,
  serverOffsetMs = 0,
  onSpinVisualComplete,
}) => {
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [rotationDeg, setRotationDeg] = useState(0);
  const [remainingSec, setRemainingSec] = useState<number>(0);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const lastSliceTickRef = useRef<number>(-1);
  const completedNotifyRef = useRef<string | null>(null);

  const slots = useMemo(() => {
    const list = new Array(SPIN_GROUP_SIZE).fill(null) as Array<SpinGroup['entries'][number] | null>;
    if (group?.entries) {
      for (const e of group.entries) {
        if (e.slotIndex >= 0 && e.slotIndex < SPIN_GROUP_SIZE) {
          list[e.slotIndex] = e;
        }
      }
    }
    return list;
  }, [group]);

  const targetFinalAngle = useMemo(() => {
    if (!group || group.winnerSlotIndex === null || group.winnerSlotIndex === undefined) {
      return 0;
    }
    const sliceDeg = 360 / SPIN_GROUP_SIZE; // 72
    const sliceCenter = group.winnerSlotIndex * sliceDeg + sliceDeg / 2;
    const subtleOffset = hashGroupOffsetDeg(group.id);
    const alignDeg = ((360 - (sliceCenter + subtleOffset)) % 360 + 360) % 360;
    // 14 full dramatic rotations across 40 seconds
    return 14 * 360 + alignDeg;
  }, [group]);

  useEffect(() => {
    if (!group) {
      setRotationDeg(0);
      setRemainingSec(0);
      return;
    }

    if (group.status === 'COMPLETED' && group.winnerSlotIndex !== null) {
      setRotationDeg(targetFinalAngle);
      setRemainingSec(0);
      return;
    }

    if (group.status !== 'SPINNING' || !group.spinStartedAt || !group.spinEndsAt) {
      setRotationDeg(0);
      setRemainingSec(0);
      return;
    }

    const startMs = Date.parse(group.spinStartedAt);
    const endMs = Date.parse(group.spinEndsAt);
    const totalMs = Math.max(1000, endMs - startMs);
    let rafId = 0;

    const getAudioCtx = (): AudioContext | null => {
      if (!soundEnabled || typeof window === 'undefined') return null;
      if (!audioCtxRef.current) {
        const AudioCtor =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (AudioCtor) {
          audioCtxRef.current = new AudioCtor();
        }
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
      // Smooth quintic-like deceleration across the 40 seconds
      const eased = 1 - Math.pow(1 - progress, 4.2);
      const currentDeg = targetFinalAngle * eased;
      setRotationDeg(currentDeg);

      const remSec = Math.max(0, Math.ceil((endMs - serverNowMs) / 1000));
      setRemainingSec(remSec);

      const sliceStep = Math.floor(currentDeg / 72);
      if (sliceStep !== lastSliceTickRef.current && progress < 1) {
        lastSliceTickRef.current = sliceStep;
        const ctx = getAudioCtx();
        if (ctx) {
          playAudioBeep(ctx, 520 + (sliceStep % 5) * 45, 0.045, 0.05);
        }
      }

      if (progress < 1) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        setRotationDeg(targetFinalAngle);
        setRemainingSec(0);
        if (completedNotifyRef.current !== group.id) {
          completedNotifyRef.current = group.id;
          const ctx = getAudioCtx();
          if (ctx) {
            playAudioBeep(ctx, 660, 0.14, 0.08);
            window.setTimeout(() => playAudioBeep(ctx, 880, 0.25, 0.09), 130);
          }
          onSpinVisualComplete?.(group.id);
        }
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [group, serverOffsetMs, soundEnabled, targetFinalAngle, onSpinVisualComplete]);

  const isSpinningActive = group?.status === 'SPINNING' && remainingSec > 0;
  const showWinnerHighlight =
    group !== null &&
    group.winnerSlotIndex !== null &&
    (group.status === 'COMPLETED' || (group.status === 'SPINNING' && remainingSec === 0));

  const bulbs = useMemo(() => {
    const arr: Array<{ x: number; y: number; odd: boolean }> = [];
    for (let i = 0; i < 20; i += 1) {
      const pt = polarToCartesian(220, 220, 206, i * 18);
      arr.push({ x: pt.x, y: pt.y, odd: i % 2 === 0 });
    }
    return arr;
  }, []);

  return (
    <div className="relative flex flex-col items-center">
      {/* Sound & Live Timer Bar */}
      <div className="w-full flex items-center justify-between gap-2 mb-3 px-1">
        <div className="text-xs font-bold uppercase tracking-wider text-amber-300 tabular-nums">
          {isSpinningActive
            ? `INAZUNGUKA · SEKUNDE ${remainingSec}s`
            : showWinnerHighlight
            ? 'MZUNGUKO UMEKAMILIKA'
            : group
            ? `${group.groupLabel.toUpperCase()} · ${group.entries.length}/5`
            : 'CHAGUA KUNDI'}
        </div>
        <button
          type="button"
          onClick={() => setSoundEnabled((prev) => !prev)}
          aria-label={soundEnabled ? 'Zima sauti' : 'Washa sauti'}
          className="h-8 px-2.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
        >
          {soundEnabled ? <Volume2 className="w-3.5 h-3.5 text-amber-300" /> : <VolumeX className="w-3.5 h-3.5 text-slate-300" />}
          <span>{soundEnabled ? 'Sauti' : 'Kimya'}</span>
        </button>
      </div>

      {/* Wheel Container */}
      <div className="relative w-full max-w-[380px] aspect-square select-none">
        {/* Top Fixed Pointer (Mshare wa Ushindi) */}
        <div
          className="absolute left-1/2 -top-2 -translate-x-1/2 z-20 drop-shadow-lg"
          aria-hidden="true"
        >
          <svg width="42" height="46" viewBox="0 0 42 46">
            <path
              d="M21 44 L4 10 C2 5 6 1 11 1 L31 1 C36 1 40 5 38 10 Z"
              fill="#FBBF24"
              stroke="#071942"
              strokeWidth="3"
            />
            <circle cx="21" cy="13" r="4.5" fill="#071942" />
          </svg>
        </div>

        {/* SVG Wheel */}
        <svg viewBox="0 0 440 440" className="w-full h-full drop-shadow-2xl">
          {/* Outer Metallic Bezel */}
          <circle cx="220" cy="220" r="216" fill="#04102B" stroke="#FBBF24" strokeWidth="4" />
          <circle cx="220" cy="220" r="196" fill="#071942" />

          {/* Perimeter Bulbs */}
          {bulbs.map((b, idx) => (
            <circle
              key={idx}
              cx={b.x}
              cy={b.y}
              r="4.2"
              fill={
                isSpinningActive
                  ? b.odd
                    ? '#FBBF24'
                    : '#FFFBEB'
                  : b.odd
                  ? '#F59E0B'
                  : '#94A3B8'
              }
            />
          ))}

          {/* Rotating 5 Slices Group */}
          <g style={{ transform: `rotate(${rotationDeg}deg)`, transformOrigin: '220px 220px' }}>
            {slots.map((entry, idx) => {
              const startDeg = idx * 72;
              const endDeg = startDeg + 72;
              const midDeg = startDeg + 36;
              const palette = SLICE_PALETTE[idx % SLICE_PALETTE.length];
              const isWinnerSlice = showWinnerHighlight && group?.winnerSlotIndex === idx;

              return (
                <g key={idx}>
                  <path
                    d={buildSlicePath(220, 220, 192, startDeg, endDeg)}
                    fill={palette.bg}
                    stroke={isWinnerSlice ? '#FBBF24' : '#04102B'}
                    strokeWidth={isWinnerSlice ? 5 : 2.5}
                  />
                  {/* Radial Label Group aligned along slice bisector */}
                  <g transform={`rotate(${midDeg}, 220, 220)`}>
                    <text
                      x="220"
                      y="64"
                      textAnchor="middle"
                      fill={palette.accent}
                      fontSize="11"
                      fontWeight="800"
                      letterSpacing="0.06em"
                    >
                      {`#${idx + 1}`}
                    </text>
                    <text
                      x="220"
                      y="92"
                      textAnchor="middle"
                      fill={entry ? palette.text : '#CBD5E1'}
                      fontSize="13.5"
                      fontWeight="800"
                    >
                      {entry ? truncateLabel(entry.customerName, 14) : 'Nafasi Wazi'}
                    </text>
                    <text
                      x="220"
                      y="112"
                      textAnchor="middle"
                      fill={entry ? '#FEF08A' : '#94A3B8'}
                      fontSize="11.5"
                      fontWeight="700"
                      fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                    >
                      {entry ? truncateLabel(entry.customerPhone, 14) : '---'}
                    </text>
                  </g>
                </g>
              );
            })}
          </g>

          {/* Center Hub */}
          <circle cx="220" cy="220" r="38" fill="#071942" stroke="#FBBF24" strokeWidth="4" />
          <text
            x="220"
            y="216"
            textAnchor="middle"
            fill="#FBBF24"
            fontSize="11"
            fontWeight="900"
            letterSpacing="0.08em"
          >
            AVALON
          </text>
          <text
            x="220"
            y="233"
            textAnchor="middle"
            fill="#FFFFFF"
            fontSize="10.5"
            fontWeight="700"
          >
            {isSpinningActive ? `${remainingSec}s` : 'SPIN 40s'}
          </text>
        </svg>
      </div>
    </div>
  );
};
