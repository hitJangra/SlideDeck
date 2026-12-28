import {
  BLOCK_COLS,
  BLOCK_ROWS,
  BlockHash,
  BoardBackgroundInfo,
  BoundaryResult,
  TOTAL_BLOCKS,
} from "./types";

function popcount32(x: number): number {
  let v = x >>> 0;
  v = v - ((v >>> 1) & 0x55555555);
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  return (((v + (v >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

/**
 * Estimates whether the frame has a dominant uniform board background
 * (white/cream smartboard or dark blackboard) using a 32-bin interior histogram.
 */
export function estimateBoardBackground(
  gray: Uint8Array,
  width: number,
  height: number,
): BoardBackgroundInfo {
  const hist = new Int32Array(32);
  const yStart = Math.floor(height * 0.12);
  const yEnd = Math.max(yStart + 1, Math.floor(height * 0.88));
  let total = 0;

  for (let y = yStart; y < yEnd; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      hist[gray[row + x] >> 3]++;
      total++;
    }
  }

  if (total === 0) {
    return { bgLuma: 128, hasBoardBg: false, isLightBoard: false, peakFraction: 0 };
  }

  let bestBin = 0;
  let bestSum = -1;
  for (let b = 0; b < 32; b++) {
    const s = (b > 0 ? hist[b - 1] : 0) + hist[b] + (b < 31 ? hist[b + 1] : 0);
    if (s > bestSum) {
      bestSum = s;
      bestBin = b;
    }
  }

  let weighted = 0;
  for (let b = Math.max(0, bestBin - 1); b <= Math.min(31, bestBin + 1); b++) {
    weighted += hist[b] * (b * 8 + 4);
  }
  const bgLuma = bestSum > 0 ? weighted / bestSum : 128;
  const peakFraction = bestSum / total;
  const isLightBoard = bgLuma >= 155;
  const hasBoardBg = peakFraction >= 0.25 && (bgLuma >= 155 || bgLuma <= 95);

  return { bgLuma, hasBoardBg, isLightBoard, peakFraction };
}

function percentileFromHist32(hist: Int32Array, count: number, frac: number): number {
  if (count <= 0) return 0;
  const target = count * frac;
  let acc = 0;
  for (let b = 0; b < 32; b++) {
    acc += hist[b];
    if (acc >= target) {
      return b * 8 + 4;
    }
  }
  return 252;
}

/**
 * Computes an 8x6 grid of area-averaged 64-bit block dHashes (48 blocks total)
 * and flags solid foreground occluder blocks (teacher, hands, tool popups)
 * using upper/lower luminance percentiles against the dominant board background.
 */
export function computeBlockDHashes(
  gray: Uint8Array,
  width: number,
  height: number,
  cols = BLOCK_COLS,
  rows = BLOCK_ROWS,
): BlockHash[] {
  const hashes: BlockHash[] = [];
  const blockW = width / cols;
  const blockH = height / rows;
  const bg = estimateBoardBackground(gray, width, height);
  const blockHist = new Int32Array(32);

  for (let br = 0; br < rows; br++) {
    const y0 = Math.floor(br * blockH);
    const y1 = Math.max(y0 + 1, Math.min(height, Math.floor((br + 1) * blockH)));
    const bh = y1 - y0;

    for (let bc = 0; bc < cols; bc++) {
      const x0 = Math.floor(bc * blockW);
      const x1 = Math.max(x0 + 1, Math.min(width, Math.floor((bc + 1) * blockW)));
      const bw = x1 - x0;

      blockHist.fill(0);
      let sum = 0;
      let sumSq = 0;
      let count = 0;
      for (let y = y0; y < y1; y++) {
        const row = y * width;
        for (let x = x0; x < x1; x++) {
          const val = gray[row + x];
          sum += val;
          sumSq += val * val;
          blockHist[val >> 3]++;
          count++;
        }
      }
      const mean = count > 0 ? sum / count : 0;
      const variance = count > 0 ? Math.max(0, sumSq / count - mean * mean) : 0;

      // On light boards, text blocks still keep bright white space (high p80),
      // while a teacher's body/jacket/face drops p80 far below bgLuma.
      // Mirror logic applies on dark blackboards via p20.
      let occluded = false;
      if (bg.hasBoardBg && count > 0) {
        if (bg.isLightBoard) {
          const p80 = percentileFromHist32(blockHist, count, 0.8);
          occluded = bg.bgLuma - p80 >= 34;
        } else {
          const p20 = percentileFromHist32(blockHist, count, 0.2);
          occluded = p20 - bg.bgLuma >= 34;
        }
      }

      // Area-averaged 9x8 grid inside the block for noise-immune 64-bit horizontal dHash
      let hi = 0;
      let lo = 0;
      let bitIndex = 0;

      for (let gy = 0; gy < 8; gy++) {
        const cy0 = y0 + Math.floor((gy * bh) / 8);
        const cy1 = Math.min(y1, Math.max(cy0 + 1, y0 + Math.floor(((gy + 1) * bh) / 8)));

        let prevCell = 0;
        for (let gx = 0; gx < 9; gx++) {
          const cx0 = x0 + Math.floor((gx * bw) / 9);
          const cx1 = Math.min(x1, Math.max(cx0 + 1, x0 + Math.floor(((gx + 1) * bw) / 9)));

          let cSum = 0;
          let cCount = 0;
          for (let y = cy0; y < cy1; y++) {
            const row = y * width;
            for (let x = cx0; x < cx1; x++) {
              cSum += gray[row + x];
              cCount++;
            }
          }
          const cellMean = cCount > 0 ? cSum / cCount : 0;

          if (gx > 0) {
            if (prevCell > cellMean) {
              if (bitIndex < 32) {
                hi = (hi | (1 << bitIndex)) >>> 0;
              } else {
                lo = (lo | (1 << (bitIndex - 32))) >>> 0;
              }
            }
            bitIndex++;
          }
          prevCell = cellMean;
        }
      }

      hashes.push({ hi, lo, mean, variance, occluded });
    }
  }

  return hashes;
}

/**
 * Compares two 8x6 block dHash arrays on mutually visible (non-occluded) board blocks.
 * Eliminates false flips when a teacher walks across the same slide while keeping
 * full sensitivity to real question/slide changes.
 */
export function compareBlockDHashes(
  prev: BlockHash[],
  curr: BlockHash[],
  options: {
    flipThreshold?: number;
    blockHammingThreshold?: number;
    blockMeanThreshold?: number;
    varDeltaThreshold?: number;
    ignoreMask?: Uint8Array;
    ignoreOccluded?: boolean;
  } = {},
): BoundaryResult {
  const flipThreshold = options.flipThreshold ?? 0.35;
  const blockHammingThreshold = options.blockHammingThreshold ?? 14;
  const blockMeanThreshold = options.blockMeanThreshold ?? 24;
  const varDeltaThreshold = options.varDeltaThreshold ?? 20;
  const ignoreOccluded = options.ignoreOccluded ?? true;

  const totalBlocks = Math.min(prev.length, curr.length) || TOTAL_BLOCKS;
  const changedMask = new Uint8Array(totalBlocks);

  let rawChanged = 0;
  let activeBlocks = 0;
  let activeChanged = 0;
  let occludedBlocks = 0;
  let hammingSum = 0;
  let deltaSum = 0;

  for (let i = 0; i < totalBlocks; i++) {
    const a = prev[i];
    const b = curr[i];
    const hamming = popcount32(a.hi ^ b.hi) + popcount32(a.lo ^ b.lo);
    const meanDelta = Math.abs(a.mean - b.mean);
    const varDelta = Math.abs(Math.sqrt(a.variance) - Math.sqrt(b.variance));

    const bothFlat = a.variance < 20 && b.variance < 20;
    const blockChanged = bothFlat
      ? meanDelta >= blockMeanThreshold
      : hamming >= blockHammingThreshold ||
        meanDelta >= blockMeanThreshold ||
        varDelta >= varDeltaThreshold;

    if (blockChanged) {
      changedMask[i] = 1;
      rawChanged++;
    }

    const isOcc = ignoreOccluded && Boolean(a.occluded || b.occluded);
    if (isOcc) occludedBlocks++;

    const ignored = isOcc || Boolean(options.ignoreMask && options.ignoreMask[i] === 1);
    if (!ignored) {
      activeBlocks++;
      hammingSum += hamming;
      deltaSum += meanDelta;
      if (blockChanged) activeChanged++;
    }
  }

  // If teacher temporarily fills almost the entire frame (< 10 visible board blocks),
  // suppress false boundary triggers rather than saving a close-up blocker frame.
  if (ignoreOccluded && occludedBlocks > 0 && activeBlocks < 10) {
    return {
      isBoundary: false,
      blockDiffRatio: 0,
      changedBlocks: 0,
      totalBlocks: activeBlocks,
      meanHamming: 0,
      meanDelta: 0,
      changedMask,
    };
  }

  const useActive =
    (ignoreOccluded && occludedBlocks > 0) ||
    (Boolean(options.ignoreMask) && activeBlocks >= 10);
  const denom = useActive ? activeBlocks : totalBlocks;
  const changedBlocks = useActive ? activeChanged : rawChanged;
  const blockDiffRatio = denom > 0 ? changedBlocks / denom : 0;

  return {
    isBoundary: blockDiffRatio > flipThreshold,
    blockDiffRatio,
    changedBlocks,
    totalBlocks: denom,
    meanHamming: denom > 0 ? hammingSum / denom : 0,
    meanDelta: denom > 0 ? deltaSum / denom : 0,
    changedMask,
  };
}

/**
 * Checks whether a candidate slide duplicates an existing committed slide
 * on mutually visible board blocks, while preserving genuine additive bullet reveals.
 */
export function isDuplicateSlide(
  existing: BlockHash[],
  candidate: BlockHash[],
  options: {
    dedupeThreshold?: number;
    blockHammingThreshold?: number;
    blockMeanThreshold?: number;
  } = {},
): boolean {
  const dedupeThreshold = options.dedupeThreshold ?? 0.22;
  const res = compareBlockDHashes(existing, candidate, {
    flipThreshold: dedupeThreshold,
    blockHammingThreshold: options.blockHammingThreshold ?? 14,
    blockMeanThreshold: options.blockMeanThreshold ?? 24,
    ignoreOccluded: true,
  });

  if (res.blockDiffRatio > dedupeThreshold) {
    return false;
  }

  // Only count new text in UN-OCCLUDED blocks so a teacher stepping onto blank board
  // never tricks the deduper into thinking new bullets appeared.
  const len = Math.min(existing.length, candidate.length);
  let newContentBlocks = 0;
  for (let i = 0; i < len; i++) {
    if (existing[i].occluded || candidate[i].occluded) continue;
    if (existing[i].variance < 25 && candidate[i].variance >= 120) {
      newContentBlocks++;
    }
  }
  return newContentBlocks < 4;
}