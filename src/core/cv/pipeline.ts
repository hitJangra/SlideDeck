import { compareBlockDHashes, computeBlockDHashes, isDuplicateSlide } from "./dhash";
import { scoreAndSelectCleanestFrame } from "./occlusion";
import { evaluateFrameQuality } from "./quality";
import {
  BlockHash,
  CommittedSlide,
  CvConfig,
  DEFAULT_CV_CONFIG,
  PipelineFrameInput,
  PipelineStepResult,
  TOTAL_BLOCKS,
} from "./types";

let dedupeSeq = 0;

/**
 * Stateful deterministic CV engine:
 *   quality check -> board-aware occluder masking -> motion-masked boundary check
 *   -> slide-wide diverse frame buffer -> stability gate -> dedupe -> committed
 */
export class SlideCvPipeline {
  private config: CvConfig;
  private anchorHashes: BlockHash[] | null = null;
  private pendingAnchorHashes: BlockHash[] | null = null;
  private prevAutoHashes: BlockHash[] | null = null;
  private motionHeat = new Float32Array(TOTAL_BLOCKS);
  private committedHashes: { id: string; hashes: BlockHash[] }[] = [];
  private activeVideoId: string | null = null;
  private buffer: PipelineFrameInput[] = [];

  constructor(config: Partial<CvConfig> = {}) {
    this.config = { ...DEFAULT_CV_CONFIG, ...config };
  }

  updateConfig(partial: Partial<CvConfig>): void {
    this.config = { ...this.config, ...partial };
  }

  getConfig(): CvConfig {
    return { ...this.config };
  }

  getBufferLength(): number {
    return this.buffer.length;
  }

  reset(): void {
    this.anchorHashes = null;
    this.pendingAnchorHashes = null;
    this.prevAutoHashes = null;
    this.motionHeat.fill(0);
    this.committedHashes = [];
    this.activeVideoId = null;
    this.buffer = [];
  }

  clearCommitted(): void {
    this.committedHashes = [];
  }

  isDuplicate(hashes: BlockHash[]): boolean {
    for (let i = 0; i < this.committedHashes.length; i++) {
      if (
        isDuplicateSlide(this.committedHashes[i].hashes, hashes, {
          dedupeThreshold: this.config.dedupeThreshold,
          blockHammingThreshold: this.config.blockHammingThreshold,
          blockMeanThreshold: this.config.blockMeanThreshold,
        })
      ) {
        return true;
      }
    }
    return false;
  }

  registerCommitted(id: string, hashes: BlockHash[]): void {
    this.committedHashes.push({ id, hashes });
  }

  removeCommitted(id: string): void {
    this.committedHashes = this.committedHashes.filter((c) => c.id !== id);
  }

  advanceScanAnchor(): void {
    this.anchorHashes = this.pendingAnchorHashes;
    this.pendingAnchorHashes = null;
    this.prevAutoHashes = null;
    this.motionHeat.fill(0);
    this.buffer = [];
  }

  private buildMotionIgnoreMask(): Uint8Array | undefined {
    let anyMasked = false;
    const mask = new Uint8Array(TOTAL_BLOCKS);
    for (let i = 0; i < TOTAL_BLOCKS; i++) {
      if (this.motionHeat[i] >= 2.0) {
        mask[i] = 1;
        anyMasked = true;
      }
    }
    return anyMasked ? mask : undefined;
  }

  private updateMotionHeat(currHashes: BlockHash[]): void {
    if (!this.prevAutoHashes) {
      this.prevAutoHashes = currHashes;
      return;
    }
    const delta = compareBlockDHashes(this.prevAutoHashes, currHashes, {
      flipThreshold: 1,
      blockHammingThreshold: 10,
      blockMeanThreshold: 14,
      varDeltaThreshold: 14,
      ignoreOccluded: false,
    });
    for (let i = 0; i < TOTAL_BLOCKS; i++) {
      if (delta.changedMask[i] === 1) {
        this.motionHeat[i] = Math.min(6, this.motionHeat[i] + 1);
      } else {
        this.motionHeat[i] = Math.max(0, this.motionHeat[i] - 0.35);
      }
    }
    this.prevAutoHashes = currHashes;
  }

  processFrame(frame: PipelineFrameInput): PipelineStepResult {
    if (this.activeVideoId && this.activeVideoId !== frame.videoId) {
      this.reset();
    }
    this.activeVideoId = frame.videoId;

    const metrics = evaluateFrameQuality(
      frame.gray,
      frame.width,
      frame.height,
      this.config,
    );

    if (!metrics.accepted) {
      return {
        state: "rejected",
        isBoundary: false,
        rejected: true,
        rejectReason: metrics.rejectReason,
        blockDiffRatio: 0,
        metrics,
        bufferLength: this.buffer.length,
      };
    }

    const currHashes = computeBlockDHashes(frame.gray, frame.width, frame.height);

    // Reject extreme foreground occlusion (e.g. teacher blocking >62% of the board close-up)
    let occCount = 0;
    for (let i = 0; i < currHashes.length; i++) {
      if (currHashes[i].occluded) occCount++;
    }
    if (currHashes.length > 0 && occCount / currHashes.length > 0.62) {
      return {
        state: "rejected",
        isBoundary: false,
        rejected: true,
        rejectReason: "chatter",
        blockDiffRatio: 0,
        metrics: { ...metrics, accepted: false, rejectReason: "chatter" },
        bufferLength: this.buffer.length,
      };
    }

    // Read-only binary-search probe: never mutate anchors or buffer, never commit
    if (frame.source === "scan-probe") {
      if (!this.anchorHashes) {
        return {
          state: "sampling",
          isBoundary: false,
          rejected: false,
          blockDiffRatio: 0,
          metrics,
          bufferLength: this.buffer.length,
        };
      }
      const probeBoundary = compareBlockDHashes(this.anchorHashes, currHashes, {
        flipThreshold: this.config.flipThreshold,
        blockHammingThreshold: this.config.blockHammingThreshold,
        blockMeanThreshold: this.config.blockMeanThreshold,
        ignoreOccluded: true,
      });
      return {
        state: probeBoundary.isBoundary ? "page_flip" : "additive_writing",
        isBoundary: probeBoundary.isBoundary,
        rejected: false,
        blockDiffRatio: probeBoundary.blockDiffRatio,
        metrics,
        bufferLength: this.buffer.length,
      };
    }

    // Seed buffer with first clean frame
    if (!this.anchorHashes || (frame.source !== "scan-coarse" && this.buffer.length === 0)) {
      this.anchorHashes = currHashes;
      this.pendingAnchorHashes = null;
      this.prevAutoHashes = frame.source === "auto" ? currHashes : null;
      this.motionHeat.fill(0);
      this.buffer = [frame];
      return {
        state: "sampling",
        isBoundary: false,
        rejected: false,
        blockDiffRatio: 0,
        metrics,
        bufferLength: this.buffer.length,
      };
    }

    const isAuto = !frame.source || frame.source === "auto";
    const ignoreMask = isAuto ? this.buildMotionIgnoreMask() : undefined;

    const boundary = compareBlockDHashes(this.anchorHashes, currHashes, {
      flipThreshold: this.config.flipThreshold,
      blockHammingThreshold: this.config.blockHammingThreshold,
      blockMeanThreshold: this.config.blockMeanThreshold,
      ignoreMask,
      ignoreOccluded: true,
    });

    if (!boundary.isBoundary) {
      if (isAuto) {
        this.updateMotionHeat(currHashes);
      }
      this.pushToBuffer(frame);
      return {
        state: "additive_writing",
        isBoundary: false,
        rejected: false,
        blockDiffRatio: boundary.blockDiffRatio,
        metrics,
        bufferLength: this.buffer.length,
      };
    }

    // Fast-Scan coarse boundary: stash candidate anchor without mutating anchorHashes or buffer
    if (frame.source === "scan-coarse") {
      this.pendingAnchorHashes = currHashes;
      return {
        state: "page_flip",
        isBoundary: true,
        rejected: false,
        blockDiffRatio: boundary.blockDiffRatio,
        metrics,
        bufferLength: this.buffer.length,
      };
    }

    // Auto page flip detected: require stability gate so 1-frame dissolves/scrolls are skipped
    let committed: CommittedSlide | undefined;
    if (this.buffer.length >= this.config.minStableFrames) {
      const candidate = this.commitCurrentBuffer();
      const bestHashes = computeBlockDHashes(
        candidate.bestFrame.gray,
        candidate.bestFrame.width,
        candidate.bestFrame.height,
      );
      if (!this.isDuplicate(bestHashes)) {
        this.registerCommitted(candidate.dedupeId, bestHashes);
        committed = candidate;
      }
    }

    this.anchorHashes = currHashes;
    this.prevAutoHashes = currHashes;
    for (let i = 0; i < TOTAL_BLOCKS; i++) {
      this.motionHeat[i] *= 0.5;
    }
    this.buffer = [frame];

    return {
      state: "page_flip",
      isBoundary: true,
      rejected: false,
      blockDiffRatio: boundary.blockDiffRatio,
      metrics,
      bufferLength: this.buffer.length,
      committed,
    };
  }

  flush(): CommittedSlide | null {
    if (this.buffer.length === 0) return null;
    const candidate = this.commitCurrentBuffer();
    const bestHashes = computeBlockDHashes(
      candidate.bestFrame.gray,
      candidate.bestFrame.width,
      candidate.bestFrame.height,
    );
    this.anchorHashes = null;
    this.prevAutoHashes = null;
    this.motionHeat.fill(0);
    this.buffer = [];

    if (this.isDuplicate(bestHashes)) {
      return null;
    }
    this.registerCommitted(candidate.dedupeId, bestHashes);
    return candidate;
  }

  /**
   * Maintains a slide-wide diverse buffer (earliest + evenly spaced + latest frames)
   * so teacher removal sees the teacher in multiple positions across the entire slide.
   */
  private pushToBuffer(frame: PipelineFrameInput): void {
    if (
      this.buffer.length > 0 &&
      frame.timestampSec < this.buffer[this.buffer.length - 1].timestampSec - 2
    ) {
      this.buffer = [frame];
      this.motionHeat.fill(0);
      return;
    }
    this.buffer.push(frame);
    if (this.buffer.length <= this.config.maxBufferFrames) {
      return;
    }
    // Always preserve index 0 (early clean view) and last index (latest annotations);
    // evict the interior frame with the smallest time span to its neighbors.
    let evictIdx = 1;
    let minSpan = Infinity;
    for (let i = 1; i < this.buffer.length - 1; i++) {
      const span = this.buffer[i + 1].timestampSec - this.buffer[i - 1].timestampSec;
      if (span < minSpan) {
        minSpan = span;
        evictIdx = i;
      }
    }
    this.buffer.splice(evictIdx, 1);
  }

  private commitCurrentBuffer(): CommittedSlide {
    const frames = [...this.buffer];
    const selection = scoreAndSelectCleanestFrame(
      frames,
      this.config.occlusionDeviationWeight,
    );
    const bestFrame = frames[selection.bestIndex];
    const metrics = evaluateFrameQuality(
      bestFrame.gray,
      bestFrame.width,
      bestFrame.height,
      this.config,
    );

    return {
      dedupeId: `dk_${Date.now()}_${++dedupeSeq}`,
      videoId: bestFrame.videoId,
      timestampSec: bestFrame.timestampSec,
      bestFrameIndex: selection.bestIndex,
      bestFrame,
      medianGray: selection.medianGray,
      bufferFrames: frames,
      metrics,
      occlusionScore: selection.bestScore,
      perFrameScores: selection.perFrameScores,
    };
  }
}