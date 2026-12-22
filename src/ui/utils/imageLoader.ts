export interface DecodedImageResult {
  canvas: HTMLCanvasElement;
  naturalWidth: number;
  naturalHeight: number;
  hasAlpha: boolean;
}

const IMAGE_EXT_REGEX = /\.(png|jpe?g|jfif|webp|gif|bmp|avif|svg|ico)$/i;
const SVG_EXT_REGEX = /\.svg$/i;

export function isSupportedImageFile(file: File): boolean {
  if (file.type && file.type.startsWith('image/')) return true;
  if (file.name && IMAGE_EXT_REGEX.test(file.name)) return true;
  return false;
}

function isSvgFile(file: File): boolean {
  return (
    file.type === 'image/svg+xml' ||
    (file.name ? SVG_EXT_REGEX.test(file.name) : false)
  );
}

function detectCanvasHasAlpha(canvas: HTMLCanvasElement): boolean {
  if (canvas.width <= 0 || canvas.height <= 0) return false;
  try {
    const w = Math.min(128, canvas.width);
    const h = Math.min(128, canvas.height);
    const probe = document.createElement('canvas');
    probe.width = w;
    probe.height = h;
    const pctx = probe.getContext('2d');
    if (!pctx) return false;
    pctx.drawImage(canvas, 0, 0, w, h);
    const data = pctx.getImageData(0, 0, w, h).data;
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] < 252) return true;
    }
  } catch {
    return false;
  }
  return false;
}

function drawSourceToCappedCanvas(
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  maxStoredEdge: number
): HTMLCanvasElement {
  const scale = Math.min(1, maxStoredEdge / Math.max(1, srcW, srcH));
  const outW = Math.max(1, Math.round(srcW * scale));
  const outH = Math.max(1, Math.round(srcH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Contexte Canvas 2D indisponible pour décoder l’image.');
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, outW, outH);
  return canvas;
}

function decodeViaHtmlImage(
  file: File,
  maxStoredEdge: number
): Promise<DecodedImageResult> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        let natW = img.naturalWidth;
        let natH = img.naturalHeight;

        // SVGs without explicit width/height attributes may report 0x0
        if ((natW <= 0 || natH <= 0) && isSvgFile(file)) {
          natW = 1024;
          natH = 1024;
        }
        if (natW <= 0 || natH <= 0) {
          throw new Error('Dimensions d’image invalides.');
        }

        const canvas = drawSourceToCappedCanvas(img, natW, natH, maxStoredEdge);
        const hasAlpha = detectCanvasHasAlpha(canvas);
        resolve({
          canvas,
          naturalWidth: natW,
          naturalHeight: natH,
          hasAlpha,
        });
      } catch (err) {
        reject(err instanceof Error ? err : new Error(String(err)));
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Impossible de décoder cette image (format non supporté ou fichier corrompu).'));
    };
    img.src = url;
  });
}

/**
 * Decodes any user image (handles EXIF orientation via createImageBitmap when available,
 * zero-dimension SVGs, and huge 50MP+ photos capped safely at `maxStoredEdge`).
 */
export async function decodeImageToCanvas(
  file: File,
  maxStoredEdge = 3200
): Promise<DecodedImageResult> {
  if (typeof createImageBitmap === 'function' && !isSvgFile(file)) {
    try {
      const bitmap = await createImageBitmap(file);
      try {
        const natW = bitmap.width;
        const natH = bitmap.height;
        if (natW <= 0 || natH <= 0) {
          throw new Error('Dimensions d’image invalides.');
        }
        const canvas = drawSourceToCappedCanvas(bitmap, natW, natH, maxStoredEdge);
        const hasAlpha = detectCanvasHasAlpha(canvas);
        return {
          canvas,
          naturalWidth: natW,
          naturalHeight: natH,
          hasAlpha,
        };
      } finally {
        bitmap.close();
      }
    } catch {
      // Fallback cleanly to HTMLImageElement for formats createImageBitmap rejects
    }
  }

  return decodeViaHtmlImage(file, maxStoredEdge);
}
