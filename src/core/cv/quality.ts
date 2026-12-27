import { CvConfig, DEFAULT_CV_CONFIG, FrameQualityMetrics, RejectReason } from "./types";

export function computeMeanLuminance(gray: Uint8Array): number {
  if (gray.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < gray.length; i++) {
    sum += gray[i];
  }
  return sum / gray.length;
}

/**
 * Computes the variance of the 3x3 discrete Laplacian kernel:
 *   0   1   0
 *   1  -4   1
 *   0   1   0
 * High values indicate crisp text/strokes; low values indicate motion/focus blur.
 */
export function computeLaplacianVariance(
  gray: Uint8Array,
  width: number,
  height: number,
): number {
  if (width < 3 || height < 3) return 0;

  let sum = 0;
  let sumSq = 0;
  let count = 0;

  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    const rowUp = (y - 1) * width;
    const rowDn = (y + 1) * width;
    for (let x = 1; x < width - 1; x++) {
      const lap =
        gray[rowUp + x] +
        gray[rowDn + x] +
        gray[row + x - 1] +
        gray[row + x + 1] -
        4 * gray[row + x];
      sum += lap;
      sumSq += lap * lap;
      count++;
    }
  }

  if (count === 0) return 0;
  const mean = sum / count;
  return Math.max(0, sumSq / count - mean * mean);
}

/**
 * Computes Sobel edge density (fraction of interior pixels with |Gx|+|Gy| > threshold)
 * plus sharp-edge ratio (very strong edges relative to total edges) to separate
 * crisp lecture slides/chalkboards from soft low-text face-cam frames.
 */
export function computeSobelMetrics(
  gray: Uint8Array,
  width: number,
  height: number,
  edgeMagnitudeThreshold = 48,
): { edgeDensity: number; sharpEdgeRatio: number } {
  if (width < 3 || height < 3) {
    return { edgeDensity: 0, sharpEdgeRatio: 0 };
  }

  let edges = 0;
  let sharpEdges = 0;
  let total = 0;

  for (let y = 1; y < height - 1; y++) {
    const r0 = (y - 1) * width;
    const r1 = y * width;
    const r2 = (y + 1) * width;

    for (let x = 1; x < width - 1; x++) {
      const tl = gray[r0 + x - 1];
      const tc = gray[r0 + x];
      const tr = gray[r0 + x + 1];
      const ml = gray[r1 + x - 1];
      const mr = gray[r1 + x + 1];
      const bl = gray[r2 + x - 1];
      const bc = gray[r2 + x];
      const br = gray[r2 + x + 1];

      const gx = -tl + tr - 2 * ml + 2 * mr - bl + br;
      const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
      const mag = Math.abs(gx) + Math.abs(gy);

      if (mag > edgeMagnitudeThreshold) {
        edges++;
        if (mag > 120) {
          sharpEdges++;
        }
      }
      total++;
    }
  }

  return {
    edgeDensity: total > 0 ? edges / total : 0,
    sharpEdgeRatio: edges > 0 ? sharpEdges / edges : 0,
  };
}

/**
 * Evaluates frame suitability: drops dark fade transitions, motion blur,
 * blank/low-text frames, and soft low-contrast face-cam chatter.
 */
export function evaluateFrameQuality(
  gray: Uint8Array,
  width: number,
  height: number,
  config: Partial<CvConfig> = {},
): FrameQualityMetrics {
  const cfg = { ...DEFAULT_CV_CONFIG, ...config };
  const meanLuminance = computeMeanLuminance(gray);
  const laplacianVariance = computeLaplacianVariance(gray, width, height);
  const { edgeDensity, sharpEdgeRatio } = computeSobelMetrics(gray, width, height);

  let rejectReason: RejectReason | undefined;

  if (
    meanLuminance < cfg.darkMeanThreshold &&
    edgeDensity < cfg.edgeThreshold
  ) {
    rejectReason = "too_dark";
  } else if (meanLuminance < 8) {
    rejectReason = "too_dark";
  } else if (edgeDensity < cfg.edgeThreshold) {
    rejectReason = "low_text";
  } else if (laplacianVariance < cfg.blurThreshold) {
    rejectReason = "blurry";
  } else if (sharpEdgeRatio < 0.22 && edgeDensity < 0.06) {
    // Low sharp-edge ratio with moderate soft gradients is typical of talking-head chatter
    rejectReason = "chatter";
  }

  return {
    meanLuminance,
    laplacianVariance,
    edgeDensity,
    sharpEdgeRatio,
    accepted: !rejectReason,
    rejectReason,
  };
}
