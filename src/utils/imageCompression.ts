export interface CompressedImageResult {
  dataUrl: string;
  byteLength: number;
  width: number;
  height: number;
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Imeshindikana kusoma faili la picha.'));
    img.src = src;
  });
}

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Imeshindikana kusoma picha.'));
    };
    reader.onerror = () => reject(new Error('Imeshindikana kusoma picha.'));
    reader.readAsDataURL(blob);
  });
}

function estimateBase64Bytes(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx < 0) return dataUrl.length;
  const b64 = dataUrl.slice(commaIdx + 1);
  return Math.floor((b64.length * 3) / 4);
}

/**
 * Resizes and compresses any large phone camera / gallery / remote image
 * into a crisp lightweight WebP/JPEG data URL (typically 35–95 KB, max 640px).
 */
export async function compressProductImageSource(
  source: File | Blob | string,
  options?: { maxDimension?: number; targetMaxBytes?: number }
): Promise<CompressedImageResult> {
  const maxDimension = options?.maxDimension ?? 640;
  const targetMaxBytes = options?.targetMaxBytes ?? 95 * 1024;

  const srcUrl =
    typeof source === 'string' ? source : await readBlobAsDataUrl(source);
  const img = await loadImageElement(srcUrl);

  const naturalW = img.naturalWidth || img.width || 640;
  const naturalH = img.naturalHeight || img.height || 640;
  const scale = Math.min(1, maxDimension / Math.max(naturalW, naturalH));
  const targetW = Math.max(1, Math.round(naturalW * scale));
  const targetH = Math.max(1, Math.round(naturalH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Kivinjari hakiungi mkono kubana picha.');
  }
  // White backdrop ensures transparent PNGs render cleanly as compressed photos
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, targetW, targetH);
  ctx.drawImage(img, 0, 0, targetW, targetH);

  const mimeCandidates = ['image/webp', 'image/jpeg'];
  const qualitySteps = [0.82, 0.7, 0.56, 0.42];

  let bestDataUrl = '';
  let bestBytes = Infinity;

  for (const mime of mimeCandidates) {
    for (const q of qualitySteps) {
      const encoded = canvas.toDataURL(mime, q);
      if (!encoded.startsWith(`data:${mime}`)) {
        break; // Browser doesn't support this mime type (e.g., older Safari WebP)
      }
      const bytes = estimateBase64Bytes(encoded);
      if (bytes < bestBytes) {
        bestBytes = bytes;
        bestDataUrl = encoded;
      }
      if (bytes <= targetMaxBytes) {
        return {
          dataUrl: encoded,
          byteLength: bytes,
          width: targetW,
          height: targetH,
        };
      }
    }
  }

  if (!bestDataUrl) {
    bestDataUrl = canvas.toDataURL('image/jpeg', 0.72);
    bestBytes = estimateBase64Bytes(bestDataUrl);
  }

  return {
    dataUrl: bestDataUrl,
    byteLength: bestBytes,
    width: targetW,
    height: targetH,
  };
}
