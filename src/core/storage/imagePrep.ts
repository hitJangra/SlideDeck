import { applyFilterToRgba, computeTemporalMedianRgba, FilterMode } from "../cv";
import { MAX_SLIDE_WIDTH } from "../pdf/types";

export function dataUrlToBlob(dataUrl: string): Blob {
  const commaIdx = dataUrl.indexOf(",");
  if (!dataUrl.startsWith("data:") || commaIdx === -1) {
    throw new Error("Invalid data URL.");
  }
  const meta = dataUrl.slice(5, commaIdx);
  const body = dataUrl.slice(commaIdx + 1);
  const mimeMatch = meta.match(/^([^;]+)/);
  const mime = mimeMatch ? mimeMatch[1] : "image/jpeg";
  const isBase64 = meta.includes(";base64");

  if (!isBase64) {
    return new Blob([decodeURIComponent(body)], { type: mime });
  }

  const binary = atob(body);
  const buf = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("Failed to read blob"));
    reader.readAsDataURL(blob);
  });
}

function createCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function computeTargetDimensions(
  srcW: number,
  srcH: number,
  maxWidth = MAX_SLIDE_WIDTH,
): { width: number; height: number } {
  if (srcW <= maxWidth) return { width: srcW, height: srcH };
  const scale = maxWidth / srcW;
  return {
    width: maxWidth,
    height: Math.max(1, Math.round(srcH * scale)),
  };
}

/**
 * Computes the pixel-wise temporal median JPEG blob across multiple candidate frame dataURLs.
 * Used at slide-commit time so Ghost-Erase is instantaneous at export time.
 */
export async function computeMedianFrameBlob(
  frameDataUrls: string[],
  maxWidth = 1280,
  jpegQuality = 0.86,
): Promise<Blob> {
  if (frameDataUrls.length === 0) {
    throw new Error("Cannot compute median of empty frame list.");
  }
  if (frameDataUrls.length === 1) {
    return dataUrlToBlob(frameDataUrls[0]);
  }

  const bitmaps = await Promise.all(
    frameDataUrls.map((url) => createImageBitmap(dataUrlToBlob(url))),
  );

  try {
    const { width, height } = computeTargetDimensions(
      bitmaps[0].width,
      bitmaps[0].height,
      maxWidth,
    );
    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("2D canvas context unavailable.");

    const rgbaFrames: Uint8ClampedArray[] = [];
    for (const bmp of bitmaps) {
      ctx.drawImage(bmp, 0, 0, width, height);
      const data = ctx.getImageData(0, 0, width, height).data;
      rgbaFrames.push(new Uint8ClampedArray(data));
    }

    const medianRgba = computeTemporalMedianRgba(rgbaFrames);
    const imgData = new ImageData(new Uint8ClampedArray(medianRgba), width, height);
    ctx.putImageData(imgData, 0, 0);

    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error("Median JPEG encoding failed."))),
        "image/jpeg",
        jpegQuality,
      );
    });
  } finally {
    bitmaps.forEach((b) => b.close());
  }
}

/**
 * Resizes a slide blob (max 1600px wide), applies the active filter
 * (Original / Paper / Gray), and encodes compressed JPEG bytes for pdf-lib.
 */
export async function prepareSlideJpegBytes(
  blob: Blob,
  filter: FilterMode,
  quality: number,
  maxWidth = MAX_SLIDE_WIDTH,
): Promise<{ jpegBytes: Uint8Array; width: number; height: number }> {
  const bmp = await createImageBitmap(blob);
  try {
    const { width, height } = computeTargetDimensions(bmp.width, bmp.height, maxWidth);
    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("2D canvas context unavailable.");

    ctx.drawImage(bmp, 0, 0, width, height);

    if (filter !== "original") {
      const src = ctx.getImageData(0, 0, width, height);
      const filtered = applyFilterToRgba(src.data, filter);
      ctx.putImageData(new ImageData(new Uint8ClampedArray(filtered), width, height), 0, 0);
    }

    const jpegBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error("Slide JPEG compression failed."))),
        "image/jpeg",
        quality,
      );
    });

    const buf = await jpegBlob.arrayBuffer();
    return {
      jpegBytes: new Uint8Array(buf),
      width,
      height,
    };
  } finally {
    bmp.close();
  }
}
