import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';

interface QrCodeBoxProps {
  value: string;
  size?: number;
  className?: string;
  caption?: string;
}

export const QrCodeBox: React.FC<QrCodeBoxProps> = ({
  value,
  size = 96,
  className = '',
  caption,
}) => {
  const [dataUrl, setDataUrl] = useState<string>('');

  useEffect(() => {
    let active = true;
    const clean = (value || '').trim();
    if (!clean) {
      setDataUrl('');
      return;
    }
    QRCode.toDataURL(clean, {
      width: Math.max(96, size * 2),
      margin: 1,
      color: {
        dark: '#071942',
        light: '#ffffff',
      },
      errorCorrectionLevel: 'M',
    })
      .then((url) => {
        if (active) setDataUrl(url);
      })
      .catch(() => {
        if (active) setDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [value, size]);

  if (!dataUrl) {
    return (
      <div
        style={{ width: size, height: size }}
        className={`rounded-xl bg-white border border-slate-200 flex items-center justify-center text-[10px] font-mono text-slate-400 shrink-0 ${className}`}
      >
        QR
      </div>
    );
  }

  return (
    <div className={`inline-flex flex-col items-center gap-1 shrink-0 ${className}`}>
      <div className="p-1.5 rounded-xl bg-white border border-slate-200 shadow-xs">
        <img
          src={dataUrl}
          alt={`QR ${value}`}
          width={size}
          height={size}
          className="block rounded-md"
        />
      </div>
      {caption && (
        <span className="text-[10px] font-mono font-bold text-slate-500 text-center">
          {caption}
        </span>
      )}
    </div>
  );
};
