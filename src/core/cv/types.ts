export const CV_WIDTH = 320;
export const CV_HEIGHT = 180;
export const BLOCK_COLS = 8;
export const BLOCK_ROWS = 6;
export const TOTAL_BLOCKS = BLOCK_COLS * BLOCK_ROWS;

export type FilterMode = "original" | "paper" | "gray";

export type CvState =
  | "idle"
  | "sampling"
  | "additive_writing"
  | "page_flip"
  | "rejected"
  | "committed";

export type RejectReason = "too_dark" | "blurry" | "low_text" | "chatter";

export interface CvConfig {
  flipThreshold: number; // fraction of blocks changed to trigger page flip (default 0.35)
  blockHammingThreshold: number; // per-block 64-bit dHash distance threshold (default 10)
  blockMeanThreshold: number; // per-block mean luminance shift threshold (default 18)
  darkMeanThreshold: number; // reject nearly black transitions (default 14)
  blurThreshold: number; // minimum Laplacian variance (default 35)
  edgeThreshold: number; // minimum Sobel edge density (default 0.022)
  maxBufferFrames: number; // rolling candidate frames per slide (default 7)
  bufferWindowSec: number; // rolling window length in seconds (default 15)
  occlusionDeviationWeight: number; // λ penalty for deviation from temporal median (default 1.0)
}

export const DEFAULT_CV_CONFIG: CvConfig = {
  flipThreshold: 0.35,
  blockHammingThreshold: 10,
  blockMeanThreshold: 18,
  darkMeanThreshold: 14,
  blurThreshold: 35,
  edgeThreshold: 0.022,
  maxBufferFrames: 7,
  bufferWindowSec: 15,
  occlusionDeviationWeight: 1.0,
};

export interface FrameQualityMetrics {
  meanLuminance: number;
  laplacianVariance: number;
  edgeDensity: number;
  sharpEdgeRatio: number;
  accepted: boolean;
  rejectReason?: RejectReason;
}

export interface BlockHash {
  hi: number;
  lo: number;
  mean: number;
  variance: number;
}

export interface BoundaryResult {
  isBoundary: boolean;
  blockDiffRatio: number;
  changedBlocks: number;
  totalBlocks: number;
  meanHamming: number;
  meanDelta: number;
}

export interface PipelineFrameInput {
  videoId: string;
  timestampSec: number;
  gray: Uint8Array;
  width: number;
  height: number;
  frameDataUrl?: string;
  rgba?: Uint8ClampedArray;
  source?: "auto" | "scan-coarse" | "scan-probe" | "scan-commit" | "time-machine";
}

export interface CommittedSlide {
  videoId: string;
  timestampSec: number;
  bestFrameIndex: number;
  bestFrame: PipelineFrameInput;
  medianGray: Uint8Array;
  bufferFrames: PipelineFrameInput[];
  metrics: FrameQualityMetrics;
  occlusionScore: number;
  perFrameScores: number[];
}

export interface PipelineStepResult {
  state: CvState;
  isBoundary: boolean;
  rejected: boolean;
  rejectReason?: RejectReason;
  blockDiffRatio: number;
  metrics: FrameQualityMetrics;
  bufferLength: number;
  committed?: CommittedSlide;
}
