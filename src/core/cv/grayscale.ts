import { CV_HEIGHT, CV_WIDTH } from "./types";

/**
 * Downscales an RGBA buffer to a grayscale luminance buffer using area box-averaging.
 * Luminance uses BT.601 weights (0.299 R + 0.587 G + 0.114 B).
 */
export function rgbaToGrayDownscaled(
  rgba: Uint8ClampedArray | Uint8Array,
  srcWidth: number,
  srcHeight: number,
  dstWidth = CV_WIDTH,
  dstHeight = CV_HEIGHT,
): Uint8Array {
  const out = new Uint8Array(dstWidth * dstHeight);
  const scaleX = srcWidth / dstWidth;
  const scaleY = srcHeight / dstHeight;

  // Fast path: 1:1 dimensions avoid box-averaging loop overhead
  if (srcWidth === dstWidth && srcHeight === dstHeight) {
    for (let p = 0, i = 0; p < out.length; p++, i += 4) {
      out[p] = (77 * rgba[i] + 150 * rgba[i + 1] + 29 * rgba[i + 2] + 128) >> 8;
    }
    return out;
  }

  // Precompute integer column bounds once instead of per row
  const xStarts = new Int32Array(dstWidth);
  const xEnds = new Int32Array(dstWidth);
  for (let dx = 0; dx < dstWidth; dx++) {
    const sx0 = (dx * scaleX) | 0;
    const sx1 = Math.min(srcWidth, Math.ceil((dx + 1) * scaleX));
    xStarts[dx] = sx0;
    xEnds[dx] = sx1 > sx0 ? sx1 : sx0 + 1;
  }

  const rowStride = srcWidth * 4;
  // Stride-2 subsampling inside large area blocks (>4x downscale) cuts CPU ~3-4x with negligible quality loss
  const strideY = scaleY >= 4 ? 2 : 1;
  const strideX = scaleX >= 4 ? 2 : 1;

  for (let dy = 0; dy < dstHeight; dy++) {
    const sy0 = (dy * scaleY) | 0;
    const syRaw = Math.ceil((dy + 1) * scaleY);
    const sy1 = syRaw < srcHeight ? (syRaw > sy0 ? syRaw : sy0 + 1) : srcHeight;
    const dstRow = dy * dstWidth;

    for (let dx = 0; dx < dstWidth; dx++) {
      const sx0 = xStarts[dx];
      const sx1 = xEnds[dx];
      let sum = 0;
      let count = 0;

      for (let sy = sy0; sy < sy1; sy += strideY) {
        const rowOffset = sy * rowStride;
        for (let sx = sx0; sx < sx1; sx += strideX) {
          const i = rowOffset + (sx << 2);
          sum += (77 * rgba[i] + 150 * rgba[i + 1] + 29 * rgba[i + 2] + 128) >> 8;
          count++;
        }
      }
      out[dstRow + dx] = count > 0 ? (sum / count) | 0 : 0;
    }
  }

  return out;
}

/** Encodes a Uint8Array grayscale buffer as a base64 string for JSON-safe MV3 IPC. */
export function encodeGrayBase64(gray: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < gray.length; i += chunkSize) {
    const slice = gray.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

/** Decodes a base64-encoded grayscale string back into a Uint8Array. */
export function decodeGrayBase64(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}
