import React from 'react';
import avalonEagleLogo from '../assets/avalon-eagle.png';

interface BrandMarkProps {
  variant?: 'light' | 'dark';
  compact?: boolean;
  title?: string;
  subtitle?: string;
}

export const BrandMark: React.FC<BrandMarkProps> = ({
  variant = 'dark',
  compact = false,
  title = 'AVALON MONEY',
  subtitle = 'Subsidiary of AVALON INVESTMENT',
}) => {
  const isLight = variant === 'light';

  // Split title if starts with AVALON to give second word radiant gold treatment
  const titleParts = title.startsWith('AVALON ')
    ? { prefix: 'AVALON', suffix: title.slice(7) }
    : { prefix: title, suffix: '' };

  return (
    <div className="flex items-center gap-3 select-none">
      {/* Luxury Metallic Gold Bezel around Eagle Emblem */}
      <div
        className={`relative p-[1.5px] rounded-2xl shrink-0 bg-gradient-to-br from-amber-200 via-amber-400 to-amber-600 shadow-sm transition-transform ${
          isLight ? 'shadow-amber-500/20 ring-1 ring-amber-300/40' : 'ring-1 ring-amber-400/50'
        }`}
      >
        <div
          className={`rounded-[14px] overflow-hidden bg-[#06183d] flex items-center justify-center ${
            compact ? 'w-9 h-9' : 'w-11 h-11'
          }`}
        >
          <img
            src={avalonEagleLogo}
            alt="AVALON Eagle Emblem"
            className="w-full h-full object-cover transition-transform duration-300 hover:scale-105"
            draggable={false}
          />
        </div>
      </div>

      <div className="min-w-0">
        <div
          className={`font-display font-extrabold tracking-tight leading-none whitespace-nowrap ${
            compact ? 'text-base' : 'text-lg'
          }`}
        >
          <span className={isLight ? 'text-white' : 'text-royal-950'}>{titleParts.prefix}</span>
          {titleParts.suffix && (
            <span className="ml-1.5 text-transparent bg-clip-text bg-gradient-to-r from-amber-400 via-amber-300 to-amber-500 font-black">
              {titleParts.suffix}
            </span>
          )}
        </div>
        {!compact && (
          <div
            className={`text-[11px] font-medium tracking-wide mt-1 whitespace-nowrap flex items-center gap-1.5 ${
              isLight ? 'text-amber-300/90' : 'text-slate-500'
            }`}
          >
            <span className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0" />
            <span className="truncate">{subtitle}</span>
          </div>
        )}
      </div>
    </div>
  );
};
