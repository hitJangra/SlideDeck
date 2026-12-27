import {
  BLOCK_COLS,
  BLOCK_ROWS,
  BlockHash,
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
 * Computes an 8x6 grid of block-wise 64-bit dHashes (48 blocks total)
 * over a grayscale frame (typically 320x180).
 * Each block also stores its mean intensity and variance to suppress noise
 * in flat background regions while catching solid-fill board clears.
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

  for (let br = 0; br < rows; br++) {
    const y0 = Math.floor(br * blockH);
    const y1 = Math.max(y0 + 1, Math.min(height, Math.floor((br + 1) * blockH)));
    const bh = y1 - y0;

    for (let bc = 0; bc < cols; bc++) {
      const x0 = Math.floor(bc * blockW);
      const x1 = Math.max(x0 + 1, Math.min(width, Math.floor((bc + 1) * blockW)));
      const bw = x1 - x0;

      // Compute block mean & variance
      let sum = 0;
      let sumSq = 0;
      let count = 0;
      for (let y = y0; y < y1; y++) {
        const row = y * width;
        for (let x = x0; x < x1; x++) {
          const val = gray[row + x];
          sum += val;
          sumSq += val * val;
          count++;
        }
      }
      const mean = count > 0 ? sum / count : 0;
      const variance = count > 0 ? Math.max(0, sumSq / count - mean * mean) : 0;

      // Sample 9x8 grid inside the block for 64-bit horizontal dHash
      let hi = 0;
      let lo = 0;
      let bitIndex = 0;

      for (let gy = 0; gy < 8; gy++) {
        const sy = y0 + Math.min(bh - 1, Math.floor(((gy + 0.5) * bh) / 8));
        const row = sy * width;

        let prev = 0;
        for (let gx = 0; gx < 9; gx++) {
          const sx = x0 + Math.min(bw - 1, Math.floor(((gx + 0.5) * bw) / 9));
          const val = gray[row + sx];
          if (gx > 0) {
            if (prev > val) {
              if (bitIndex < 32) {
                hi = (hi | (1 << bitIndex)) >>> 0;
              } else {
                lo = (lo | (1 << (bitIndex - 32))) >>> 0;
              }
            }
            bitIndex++;
          }
          prev = val;
        }
      }

      hashes.push({ hi, lo, mean, variance });
    }
  }

  return hashes;
}

/**
 * Compares two 8x6 block dHash arrays and determines whether the global change
 * represents an additive update (same slide) or a page flip / board clear.
 */
export function compareBlockDHashes(
  prev: BlockHash[],
  curr: BlockHash[],
  options: {
    flipThreshold?: number;
    blockHammingThreshold?: number;
    blockMeanThreshold?: number;
  } = {},
): BoundaryResult {
  const flipThreshold = options.flipThreshold ?? 0.35;
  const blockHammingThreshold = options.blockHammingThreshold ?? 10;
  const blockMeanThreshold = options.blockMeanThreshold ?? 18;

  const totalBlocks = Math.min(prev.length, curr.length) || TOTAL_BLOCKS;
  let changedBlocks = 0;
  let hammingSum = 0;
  let deltaSum = 0;

  for (let i = 0; i < totalBlocks; i++) {
    const a = prev[i];
    const b = curr[i];
    const hamming = popcount32(a.hi ^ b.hi) + popcount32(a.lo ^ b.lo);
    const meanDelta = Math.abs(a.mean - b.mean);
    const varDelta = Math.abs(Math.sqrt(a.variance) - Math.sqrt(b.variance));

    hammingSum += hamming;
    deltaSum += meanDelta;

    const bothFlat = a.variance < 16 && b.variance < 16;
    const blockChanged = bothFlat
      ? meanDelta >= blockMeanThreshold
      : hamming >= blockHammingThreshold ||
        meanDelta >= blockMeanThreshold ||
        varDelta >= 14;

    if (blockChanged) {
      changedBlocks++;
    }
  }

  const blockDiffRatio = totalBlocks > 0 ? changedBlocks / totalBlocks : 0;

  return {
    isBoundary: blockDiffRatio > flipThreshold,
    blockDiffRatio,
    changedBlocks,
    totalBlocks,
    meanHamming: totalBlocks > 0 ? hammingSum / totalBlocks : 0,
    meanDelta: totalBlocks > 0 ? deltaSum / totalBlocks : 0,
  };
}
