import React, { useEffect, useRef, useState } from 'react';
import { Camera, X } from 'lucide-react';
import { useLanguage } from '../../i18n.tsx';

interface CameraBarcodeModalProps {
  open: boolean;
  title?: string;
  onDetected: (code: string) => void;
  onClose: () => void;
}

export const CameraBarcodeModal: React.FC<CameraBarcodeModalProps> = ({
  open,
  title,
  onDetected,
  onClose,
}) => {
  const { t } = useLanguage();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [manualCode, setManualCode] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let active = true;
    let stream: MediaStream | null = null;
    let rafId = 0;

    const startCamera = async () => {
      setError(null);
      if (!navigator.mediaDevices?.getUserMedia) {
        setError(
          t(
            'Kivinjari hiki hakiruhusu kamera moja kwa moja. Andika au bandika barcode hapa chini.',
            'Camera access is unavailable in this browser. Enter barcode manually below.'
          )
        );
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
        });
        if (!active) {
          stream.getTracks().forEach((tr) => tr.stop());
          return;
        }
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        const BarcodeDetectorCtor = (
          window as unknown as {
            BarcodeDetector?: new (opts?: { formats?: string[] }) => {
              detect: (source: ImageBitmapSource) => Promise<Array<{ rawValue: string }>>;
            };
          }
        ).BarcodeDetector;

        if (!BarcodeDetectorCtor) {
          setError(
            t(
              'Kamera iko tayari, lakini kisomaji cha moja kwa moja hakipatikani kwenye kivinjari hiki. Tumia kisanduku cha chini au skana ya USB.',
              'Camera preview active, but native BarcodeDetector is unavailable in this browser. Use manual entry or USB scanner below.'
            )
          );
          return;
        }

        const detector = new BarcodeDetectorCtor();
        const scanLoop = async () => {
          if (!active || !videoRef.current) return;
          try {
            const codes = await detector.detect(videoRef.current);
            if (codes.length > 0 && codes[0].rawValue) {
              const found = codes[0].rawValue.trim();
              if (found) {
                onDetected(found);
                onClose();
                return;
              }
            }
          } catch {
            // Ignore transient frame decode errors
          }
          rafId = window.requestAnimationFrame(() => {
            void scanLoop();
          });
        };
        rafId = window.requestAnimationFrame(() => {
          void scanLoop();
        });
      } catch {
        setError(
          t(
            'Ruhusa ya kamera imekataliwa au kamera haikupatikana. Tumia kuandika barcode hapa chini.',
            'Camera permission denied or no camera available. Enter barcode manually below.'
          )
        );
      }
    };

    void startCamera();

    return () => {
      active = false;
      if (rafId) window.cancelAnimationFrame(rafId);
      if (stream) {
        stream.getTracks().forEach((tr) => tr.stop());
      }
    };
  }, [open, onDetected, onClose, t]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl border border-slate-200 max-w-md w-full p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="font-display font-bold text-base text-royal-950 flex items-center gap-2">
            <Camera className="w-4 h-4 text-royal-800" />
            <span>{title || t('Skana Barcode kwa Kamera', 'Camera Barcode Scanner')}</span>
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="rounded-xl overflow-hidden bg-slate-900 aspect-video flex items-center justify-center">
          <video ref={videoRef} className="w-full h-full object-cover" muted playsInline />
        </div>

        {error && (
          <div className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-xl p-3">
            {error}
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            const clean = manualCode.trim();
            if (!clean) return;
            onDetected(clean);
            setManualCode('');
            onClose();
          }}
          className="flex gap-2"
        >
          <input
            type="text"
            value={manualCode}
            onChange={(e) => setManualCode(e.target.value)}
            placeholder={t('Au andika / bandika barcode...', 'Or type / paste barcode...')}
            className="flex-1 h-11 px-3 rounded-xl border border-slate-200 font-mono text-xs"
          />
          <button
            type="submit"
            className="min-h-[44px] px-4 rounded-xl bg-royal-900 text-white text-xs font-bold cursor-pointer"
          >
            {t('Tumia', 'Apply')}
          </button>
        </form>
      </div>
    </div>
  );
};
