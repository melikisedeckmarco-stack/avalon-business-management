import React from 'react';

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
        className={`flex items-center justify-center rounded-xl shrink-0 ${
          compact ? 'w-9 h-9' : 'w-10 h-10'
        } ${
          isLight
            ? 'bg-amber-400 text-royal-950 shadow-sm'
            : 'bg-royal-900 text-amber-400 shadow-sm'
        }`}
        aria-hidden="true"
      >
        <svg
          viewBox="0 0 32 32"
          fill="none"
          className={compact ? 'w-5 h-5' : 'w-6 h-6'}
        >
          <path
            d="M16 3L27 8.5V16.5C27 22.8 22.2 27.6 16 29.5C9.8 27.6 5 22.8 5 16.5V8.5L16 3Z"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinejoin="round"
          />
          <path
            d="M11 21L16 10L21 21M13 17.5H19"
            stroke={isLight ? '#071942' : '#FACC15'}
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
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
