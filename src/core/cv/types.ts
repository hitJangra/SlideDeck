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
  flipThreshold: number; // fraction of un-occluded blocks changed to trigger page flip (default 0.35)
  blockHammingThreshold: number; // per-block 64-bit dHash distance threshold (default 14)
  blockMeanThreshold: number; // per-block mean luminance shift threshold (default 24)
  darkMeanThreshold: number; // reject nearly black transitions (default 14)
  blurThreshold: number; // minimum Laplacian variance (default 35)
  edgeThreshold: number; // minimum Sobel edge density (default 0.022)
  maxBufferFrames: number; // slide-wide diverse candidate frames per slide (default 7)
  bufferWindowSec: number; // rolling window length in seconds (default 90)
  occlusionDeviationWeight: number; // lambda penalty for deviation from temporal median (default 1.0)
  minStableFrames: number; // minimum consecutive clean frames before Auto commits (default 2)
  dedupeThreshold: number; // max blockDiffRatio to treat two slides as duplicates (default 0.22)
}

export const DEFAULT_CV_CONFIG: CvConfig = {
  flipThreshold: 0.35,
  blockHammingThreshold: 14,
  blockMeanThreshold: 24,
  darkMeanThreshold: 14,
  blurThreshold: 35,
  edgeThreshold: 0.022,
  maxBufferFrames: 7,
  bufferWindowSec: 90,
  occlusionDeviationWeight: 1.0,
  minStableFrames: 2,
  dedupeThreshold: 0.22,
};

export interface BoardBackgroundInfo {
  bgLuma: number;
  hasBoardBg: boolean;
  isLightBoard: boolean;
  peakFraction: number;
}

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
  occluded?: boolean;
}

export interface BoundaryResult {
  isBoundary: boolean;
  blockDiffRatio: number;
  changedBlocks: number;
  totalBlocks: number;
  meanHamming: number;
  meanDelta: number;
  changedMask: Uint8Array;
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
  dedupeId: string;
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