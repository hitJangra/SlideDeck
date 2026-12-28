import { computeBlockDHashes } from "./dhash";
import { computeSobelMetrics } from "./quality";
import { PipelineFrameInput } from "./types";

function medianOf(arr: Uint8Array | number[], len: number): number {
  for (let i = 1; i < len; i++) {
    const key = arr[i];
    let j = i - 1;
    while (j >= 0 && arr[j] > key) {
      arr[j + 1] = arr[j];
      j--;
    }
    arr[j + 1] = key;
  }
  const mid = len >> 1;
  return (len & 1) === 1
    ? arr[mid]
    : Math.round((arr[mid - 1] + arr[mid]) / 2);
}

export function computeTemporalMedianGray(frames: Uint8Array[]): Uint8Array {
  if (frames.length === 0) return new Uint8Array(0);
  if (frames.length === 1) return new Uint8Array(frames[0]);

  const len = frames[0].length;
  const n = frames.length;
  const out = new Uint8Array(len);
  const scratch = new Uint8Array(n);

  for (let i = 0; i < len; i++) {
    for (let f = 0; f < n; f++) {
      scratch[f] = frames[f][i];
    }
    out[i] = medianOf(scratch, n);
  }

  return out;
}

export function computeTemporalMedianRgba(
  frames: Uint8ClampedArray[],
): Uint8ClampedArray {
  if (frames.length === 0) return new Uint8ClampedArray(0);
  if (frames.length === 1) return new Uint8ClampedArray(frames[0]);

  const len = frames[0].length;
  const n = frames.length;
  const out = new Uint8ClampedArray(len);
  const scratch = new Uint8Array(n);

  for (let i = 0; i < len; i += 4) {
    for (let c = 0; c < 3; c++) {
      for (let f = 0; f < n; f++) {
        scratch[f] = frames[f][i + c];
      }
      out[i + c] = medianOf(scratch, n);
    }
    out[i + 3] = 255;
  }

  return out;
}

function percentileFromHist32(hist: Int32Array, count: number, frac: number): number {
  if (count <= 0) return 0;
  const target = count * frac;
  let acc = 0;
  for (let b = 0; b < 32; b++) {
    acc += hist[b];
    if (acc >= target) return b * 8 + 4;
  }
  return 252;
}

/**
 * Board-Aware Latest-Unoccluded Teacher Eraser.
 * Given chronologically ordered frames [0 .. N-1] of the same slide:
 *   1. Detects the dominant board background (light whiteboard or dark blackboard).
 *   2. Marks tiles transiently occluded by a moving teacher/hand/popup (with 1-tile halo dilation).
 *   3. For every tile, selects the LATEST frame where that tile is unobstructed,
 *      stitching together 100% of the printed text + latest handwritten notes with 0% teacher.
 *   4. Smoothly feathers tile transitions; falls back to temporal median on non-board scenes.
 */
export function compositeCleanSlideRgba(
  frames: Uint8ClampedArray[],
  width: number,
  height: number,
): Uint8ClampedArray {
  const n = frames.length;
  if (n === 0) return new Uint8ClampedArray(0);
  if (n === 1) return new Uint8ClampedArray(frames[0]);

  // 1) Estimate dominant board background from interior pixels across all frames
  const bgHist = new Int32Array(32);
  const yStart = Math.floor(height * 0.12);
  const yEnd = Math.max(yStart + 1, Math.floor(height * 0.88));
  let bgTotal = 0;

  for (let f = 0; f < n; f++) {
    const data = frames[f];
    for (let y = yStart; y < yEnd; y += 4) {
      const rowOffset = y * width * 4;
      for (let x = 0; x < width; x += 4) {
        const p = rowOffset + x * 4;
        const luma = (77 * data[p] + 150 * data[p + 1] + 29 * data[p + 2]) >> 8;
        bgHist[luma >> 3]++;
        bgTotal++;
      }
    }
  }

  let bestBin = 0;
  let bestSum = -1;
  for (let b = 0; b < 32; b++) {
    const s = (b > 0 ? bgHist[b - 1] : 0) + bgHist[b] + (b < 31 ? bgHist[b + 1] : 0);
    if (s > bestSum) {
      bestSum = s;
      bestBin = b;
    }
  }

  let weighted = 0;
  for (let b = Math.max(0, bestBin - 1); b <= Math.min(31, bestBin + 1); b++) {
    weighted += bgHist[b] * (b * 8 + 4);
  }
  const bgLuma = bestSum > 0 ? weighted / bestSum : 128;
  const peakFraction = bgTotal > 0 ? bestSum / bgTotal : 0;
  const isLightBoard = bgLuma >= 155;
  const hasBoardBg = peakFraction >= 0.25 && (bgLuma >= 155 || bgLuma <= 95);

  if (!hasBoardBg) {
    return computeTemporalMedianRgba(frames);
  }

  // 2) Compute per-frame, per-tile distance from board background on a 32x18 grid
  const TCOLS = 32;
  const TROWS = 18;
  const NTILES = TCOLS * TROWS;
  const tileDist = new Float32Array(n * NTILES);
  const tileHist = new Int32Array(32);

  for (let f = 0; f < n; f++) {
    const data = frames[f];
    const base = f * NTILES;
    for (let ty = 0; ty < TROWS; ty++) {
      const y0 = Math.floor((ty * height) / TROWS);
      const y1 = Math.max(y0 + 1, Math.floor(((ty + 1) * height) / TROWS));
      for (let tx = 0; tx < TCOLS; tx++) {
        const x0 = Math.floor((tx * width) / TCOLS);
        const x1 = Math.max(x0 + 1, Math.floor(((tx + 1) * width) / TCOLS));

        tileHist.fill(0);
        let cnt = 0;
        for (let y = y0; y < y1; y += 2) {
          const rowOff = y * width * 4;
          for (let x = x0; x < x1; x += 2) {
            const p = rowOff + x * 4;
            const luma = (77 * data[p] + 150 * data[p + 1] + 29 * data[p + 2]) >> 8;
            tileHist[luma >> 3]++;
            cnt++;
          }
        }

        if (isLightBoard) {
          const p80 = percentileFromHist32(tileHist, cnt, 0.8);
          tileDist[base + ty * TCOLS + tx] = Math.max(0, bgLuma - p80);
        } else {
          const p20 = percentileFromHist32(tileHist, cnt, 0.2);
          tileDist[base + ty * TCOLS + tx] = Math.max(0, p20 - bgLuma);
        }
      }
    }
  }

  // 3) Flag transiently occluded tiles (static dark banners/photos stay un-flagged)
  const rawOccluded = new Uint8Array(n * NTILES);
  for (let t = 0; t < NTILES; t++) {
    let minD = Infinity;
    let maxD = -Infinity;
    for (let f = 0; f < n; f++) {
      const d = tileDist[f * NTILES + t];
      if (d < minD) minD = d;
      if (d > maxD) maxD = d;
    }

    if (minD <= 28) {
      const thresh = Math.max(34, minD + 22);
      for (let f = 0; f < n; f++) {
        if (tileDist[f * NTILES + t] >= thresh) {
          rawOccluded[f * NTILES + t] = 1;
        }
      }
    } else if (maxD - minD >= 30) {
      const thresh = minD + 24;
      for (let f = 0; f < n; f++) {
        if (tileDist[f * NTILES + t] >= thresh) {
          rawOccluded[f * NTILES + t] = 1;
        }
      }
    }
  }

  // 4) 2-tier penalty with 1-tile halo dilation to eliminate shoulder/hair/hand edges
  const penalty = new Uint8Array(n * NTILES);
  for (let f = 0; f < n; f++) {
    const base = f * NTILES;
    for (let ty = 0; ty < TROWS; ty++) {
      for (let tx = 0; tx < TCOLS; tx++) {
        const idx = base + ty * TCOLS + tx;
        if (rawOccluded[idx]) {
          penalty[idx] = 2;
          continue;
        }
        let near = 0;
        for (let dy = -1; dy <= 1 && !near; dy++) {
          const ny = ty + dy;
          if (ny < 0 || ny >= TROWS) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = tx + dx;
            if (nx < 0 || nx >= TCOLS) continue;
            if (rawOccluded[base + ny * TCOLS + nx]) {
              near = 1;
              break;
            }
          }
        }
        penalty[idx] = near;
      }
    }
  }

  // 5) Pick LATEST unobstructed frame per tile (keeps final handwriting & answer marks)
  const bestFrame = new Uint8Array(NTILES);
  for (let t = 0; t < NTILES; t++) {
    let minPen = 3;
    for (let f = 0; f < n; f++) {
      const pen = penalty[f * NTILES + t];
      if (pen < minPen) minPen = pen;
    }

    if (minPen < 2) {
      for (let f = n - 1; f >= 0; f--) {
        if (penalty[f * NTILES + t] === minPen) {
          bestFrame[t] = f;
          break;
        }
      }
    } else {
      // Occluded in all frames: choose the frame with minimum foreground deviation
      let chosen = n - 1;
      let bestD = Infinity;
      for (let f = n - 1; f >= 0; f--) {
        const d = tileDist[f * NTILES + t];
        if (d < bestD) {
          bestD = d;
          chosen = f;
        }
      }
      bestFrame[t] = chosen;
    }
  }

  // 6) Composite full-res RGBA with narrow smooth feathering along tile-switch seams
  const out = new Uint8ClampedArray(width * height * 4);
  const invTileW = TCOLS / width;
  const invTileH = TROWS / height;

  for (let y = 0; y < height; y++) {
    const fy = y * invTileH;
    const ty = Math.min(TROWS - 1, Math.floor(fy));
    const v = fy - ty;
    const ny = v < 0.25 && ty > 0 ? ty - 1 : v > 0.75 && ty < TROWS - 1 ? ty + 1 : ty;
    const wy = ny === ty ? 0 : v < 0.25 ? (0.25 - v) * 2 : (v - 0.75) * 2;
    const rowOff = y * width * 4;
    const tRow = ty * TCOLS;
    const nRow = ny * TCOLS;

    for (let x = 0; x < width; x++) {
      const fx = x * invTileW;
      const tx = Math.min(TCOLS - 1, Math.floor(fx));
      const u = fx - tx;
      const nx = u < 0.25 && tx > 0 ? tx - 1 : u > 0.75 && tx < TCOLS - 1 ? tx + 1 : tx;
      const wx = nx === tx ? 0 : u < 0.25 ? (0.25 - u) * 2 : (u - 0.75) * 2;

      const f00 = bestFrame[tRow + tx];
      const f10 = bestFrame[tRow + nx];
      const f01 = bestFrame[nRow + tx];
      const f11 = bestFrame[nRow + nx];
      const p = rowOff + x * 4;

      if (f00 === f10 && f00 === f01 && f00 === f11) {
        const src = frames[f00];
        out[p] = src[p];
        out[p + 1] = src[p + 1];
        out[p + 2] = src[p + 2];
        out[p + 3] = 255;
      } else {
        const w00 = (1 - wx) * (1 - wy);
        const w10 = wx * (1 - wy);
        const w01 = (1 - wx) * wy;
        const w11 = wx * wy;
        const s00 = frames[f00];
        const s10 = frames[f10];
        const s01 = frames[f01];
        const s11 = frames[f11];
        out[p] = Math.round(s00[p] * w00 + s10[p] * w10 + s01[p] * w01 + s11[p] * w11);
        out[p + 1] = Math.round(
          s00[p + 1] * w00 + s10[p + 1] * w10 + s01[p + 1] * w01 + s11[p + 1] * w11,
        );
        out[p + 2] = Math.round(
          s00[p + 2] * w00 + s10[p + 2] * w10 + s01[p + 2] * w01 + s11[p + 2] * w11,
        );
        out[p + 3] = 255;
      }
    }
  }

  return out;
}

export interface OcclusionSelectionResult {
  bestIndex: number;
  medianGray: Uint8Array;
  perFrameScores: number[];
  bestScore: number;
}

/**
 * Selects the single cleanest, least-occluded frame from a slide buffer
 * (with a slight preference for later frames so final annotations are retained).
 */
export function scoreAndSelectCleanestFrame(
  frames: PipelineFrameInput[],
  deviationWeight = 1.0,
): OcclusionSelectionResult {
  if (frames.length === 0) {
    return {
      bestIndex: 0,
      medianGray: new Uint8Array(0),
      perFrameScores: [],
      bestScore: 0,
    };
  }

  const grayList = frames.map((f) => f.gray);
  const medianGray = computeTemporalMedianGray(grayList);
  const pixelCount = medianGray.length || 1;

  const edgeDensities: number[] = [];
  const deviations: number[] = [];
  const occludedRatios: number[] = [];

  for (const frame of frames) {
    const { edgeDensity } = computeSobelMetrics(frame.gray, frame.width, frame.height);
    edgeDensities.push(edgeDensity);

    const hashes = computeBlockDHashes(frame.gray, frame.width, frame.height);
    let occCount = 0;
    for (let i = 0; i < hashes.length; i++) {
      if (hashes[i].occluded) occCount++;
    }
    occludedRatios.push(hashes.length > 0 ? occCount / hashes.length : 0);

    let absDiff = 0;
    for (let i = 0; i < pixelCount; i++) {
      absDiff += Math.abs(frame.gray[i] - medianGray[i]);
    }
    deviations.push(absDiff / (pixelCount * 255));
  }

  const maxEdge = Math.max(...edgeDensities, 0.0001);
  const perFrameScores: number[] = [];
  let bestIndex = 0;
  let bestScore = -Infinity;

  for (let i = 0; i < frames.length; i++) {
    const normEdge = edgeDensities[i] / maxEdge;
    const recencyBonus = frames.length > 1 ? (i / (frames.length - 1)) * 0.12 : 0;
    const score =
      normEdge +
      recencyBonus -
      deviationWeight * deviations[i] -
      1.6 * occludedRatios[i];
    perFrameScores.push(score);
    if (score >= bestScore) {
      bestScore = score;
      bestIndex = i;
    }
  }

  return {
    bestIndex,
    medianGray,
    perFrameScores,
    bestScore,
  };
}