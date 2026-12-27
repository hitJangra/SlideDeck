import { computeSobelMetrics } from "./quality";
import { PipelineFrameInput } from "./types";

/**
 * Fast insertion sort for small N (<= 15 frames) to compute exact median without allocations.
 */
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

/**
 * Computes the pixel-wise temporal median of a rolling grayscale frame buffer.
 * Any moving occlusion (walking teacher, hand, pointer) present in < 50% of
 * frames is mathematically erased.
 */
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

/**
 * Computes the pixel-wise temporal median of RGBA frames (Ghost-Erase output).
 */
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

export interface OcclusionSelectionResult {
  bestIndex: number;
  medianGray: Uint8Array;
  perFrameScores: number[];
  bestScore: number;
}

/**
 * Scores every frame in the rolling buffer against the temporal median.
 * Prefers frames with:
 *   1. Higher Sobel edge/ink density (more visible text/strokes, less flat blocker)
 *   2. Lower mean absolute deviation from the temporal median (fewer transient occluders)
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

  for (const frame of frames) {
    const { edgeDensity } = computeSobelMetrics(frame.gray, frame.width, frame.height);
    edgeDensities.push(edgeDensity);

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
    const score = normEdge - deviationWeight * deviations[i];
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
