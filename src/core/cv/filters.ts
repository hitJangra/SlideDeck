import { FilterMode } from "./types";

// Target warm paper surface for dark-board ink-saver mode (#F7F4EE)
const PAPER_R = 247;
const PAPER_G = 244;
const PAPER_B = 238;

function hueToRgb(p: number, q: number, t: number): number {
  let tt = t;
  if (tt < 0) tt += 1;
  else if (tt > 1) tt -= 1;
  if (tt < 1 / 6) return p + (q - p) * 6 * tt;
  if (tt < 0.5) return q;
  if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
  return p;
}

function estimateMeanLuma(rgba: Uint8ClampedArray): number {
  const step = Math.max(4, Math.floor(rgba.length / 4 / 2000) * 4);
  let sum = 0;
  let count = 0;
  for (let i = 0; i < rgba.length; i += step) {
    sum += (77 * rgba[i] + 150 * rgba[i + 1] + 29 * rgba[i + 2]) >> 8;
    count++;
  }
  return count > 0 ? sum / (count * 255) : 0.5;
}

/**
 * Applies the selected visual filter to an RGBA pixel buffer (zero per-pixel heap allocations):
 * - "original": unmodified copy
 * - "gray": high-contrast grayscale tuned for readable slide ink
 * - "paper": hue-preserving luminance inversion converting dark boards
 *            into warm #F7F4EE paper while keeping colored strokes crisp.
 */
export function applyFilterToRgba(
  rgba: Uint8ClampedArray,
  filter: FilterMode,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(rgba.length);
  if (filter === "original") {
    out.set(rgba);
    return out;
  }

  if (filter === "gray") {
    for (let i = 0; i < rgba.length; i += 4) {
      const lum = (77 * rgba[i] + 150 * rgba[i + 1] + 29 * rgba[i + 2]) >> 8;
      const norm = (lum / 255 - 0.5) * 1.35 + 0.52;
      const v = norm <= 0 ? 0 : norm >= 1 ? 255 : Math.round(norm * 255);
      out[i] = v;
      out[i + 1] = v;
      out[i + 2] = v;
      out[i + 3] = 255;
    }
    return out;
  }

  // "paper": detect dark smartboard/chalkboard vs already-light slide
  const isDarkBoard = estimateMeanLuma(rgba) < 0.48;
  const inv255 = 1 / 255;
  const paperScaleR = PAPER_R / 255;
  const paperScaleG = PAPER_G / 255;
  const paperScaleB = PAPER_B / 255;

  for (let i = 0; i < rgba.length; i += 4) {
    const rn = rgba[i] * inv255;
    const gn = rgba[i + 1] * inv255;
    const bn = rgba[i + 2] * inv255;

    const max = rn > gn ? (rn > bn ? rn : bn) : gn > bn ? gn : bn;
    const min = rn < gn ? (rn < bn ? rn : bn) : gn < bn ? gn : bn;
    const l = (max + min) * 0.5;
    const d = max - min;

    let h = 0;
    let s = 0;
    if (d !== 0) {
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === rn) {
        h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6;
      } else if (max === gn) {
        h = ((bn - rn) / d + 2) / 6;
      } else {
        h = ((rn - gn) / d + 4) / 6;
      }
    }

    let targetL: number;
    let outS: number;

    if (isDarkBoard) {
      const invL = l >= 1 ? 0 : l <= 0 ? 1 : 1 - l;
      targetL =
        invL >= 0.76
          ? 1.0
          : invL <= 0.22
            ? invL * 0.85 < 0.08
              ? 0.08
              : invL * 0.85
            : 0.18 + ((invL - 0.22) / 0.54) * 0.82;
      outS =
        targetL > 0.88 && s < 0.25
          ? 0
          : Math.min(1, s * (targetL < 0.8 ? 1.25 : 0.45));
    } else {
      targetL = l > 0.82 ? 1.0 : l <= 0.08 ? 0 : (l - 0.08) / 0.82;
      outS = l > 0.85 && s < 0.18 ? 0 : Math.min(1, s * 1.1);
    }

    if (outS === 0) {
      const v = targetL * 255;
      out[i] = (v * paperScaleR + 0.5) | 0;
      out[i + 1] = (v * paperScaleG + 0.5) | 0;
      out[i + 2] = (v * paperScaleB + 0.5) | 0;
    } else {
      const q = targetL < 0.5 ? targetL * (1 + outS) : targetL + outS - targetL * outS;
      const p = 2 * targetL - q;
      out[i] = (hueToRgb(p, q, h + 1 / 3) * PAPER_R + 0.5) | 0;
      out[i + 1] = (hueToRgb(p, q, h) * PAPER_G + 0.5) | 0;
      out[i + 2] = (hueToRgb(p, q, h - 1 / 3) * PAPER_B + 0.5) | 0;
    }
    out[i + 3] = 255;
  }

  return out;
}
