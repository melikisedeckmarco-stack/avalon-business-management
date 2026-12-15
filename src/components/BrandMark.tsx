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

  return (
    <div className="flex items-center gap-3 select-none">
      <div
        className={`flex items-center justify-center rounded-xl overflow-hidden shrink-0 bg-[#061b48] shadow-sm border ${
          compact ? 'w-9 h-9' : 'w-11 h-11'
        } ${
          isLight
            ? 'border-amber-400/60'
            : 'border-royal-900/20 ring-1 ring-amber-400/40'
        }`}
      >
        <img
          src={avalonEagleLogo}
          alt="AVALON Eagle Emblem"
          className="w-full h-full object-cover"
          draggable={false}
        />
      </div>
      <div className="min-w-0">
        <div
          className={`font-display font-bold tracking-tight leading-none whitespace-nowrap ${
            compact ? 'text-base' : 'text-lg'
          } ${isLight ? 'text-white' : 'text-royal-950'}`}
        >
          {title}
        </div>
        {!compact && (
          <div
            className={`text-[11px] font-medium tracking-wide mt-1 whitespace-nowrap ${
              isLight ? 'text-amber-300/90' : 'text-slate-500'
            }`}
          >
            {subtitle}
          </div>
        )}
      </div>
    </div>
  );
};
