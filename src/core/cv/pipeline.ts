import { compareBlockDHashes, computeBlockDHashes } from "./dhash";
import { scoreAndSelectCleanestFrame } from "./occlusion";
import { evaluateFrameQuality } from "./quality";
import {
  BlockHash,
  CommittedSlide,
  CvConfig,
  DEFAULT_CV_CONFIG,
  PipelineFrameInput,
  PipelineStepResult,
} from "./types";

/**
 * Stateful deterministic CV engine implementing the SlideDeck state machine:
 *   idle -> sampling -> quality_check -> (rejected | additive_writing | page_flip)
 *        -> candidate_buffer -> occlusion_scoring -> committed
 */
export class SlideCvPipeline {
  private config: CvConfig;
  private anchorHashes: BlockHash[] | null = null;
  private pendingAnchorHashes: BlockHash[] | null = null;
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
    this.activeVideoId = null;
    this.buffer = [];
  }

  /**
   * Advances the scan anchor to the boundary frame recorded during the last coarse scan step
   * and clears the rolling buffer. Called after committing the previous slide during Fast-Scan.
   */
  advanceScanAnchor(): void {
    this.anchorHashes = this.pendingAnchorHashes;
    this.pendingAnchorHashes = null;
    this.buffer = [];
  }

  /**
   * Evaluates a single frame against the quality filter and current anchor hashes.
   */
  processFrame(frame: PipelineFrameInput): PipelineStepResult {
    // Reset cleanly if switching to a different lecture video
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

    // Seed buffer with first clean frame.
    // For coarse Fast-Scan steps, only seed when anchorHashes is null so a freshly
    // advanced anchor (with an intentionally empty buffer) is never overwritten.
    if (!this.anchorHashes || (frame.source !== "scan-coarse" && this.buffer.length === 0)) {
      this.anchorHashes = currHashes;
      this.pendingAnchorHashes = null;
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

    const boundary = compareBlockDHashes(this.anchorHashes, currHashes, {
      flipThreshold: this.config.flipThreshold,
      blockHammingThreshold: this.config.blockHammingThreshold,
      blockMeanThreshold: this.config.blockMeanThreshold,
    });

    if (!boundary.isBoundary) {
      // Additive writing / minor motion on the same slide: keep waiting & update rolling buffer
      this.pushToBuffer(frame);
      // Gently advance anchor on latest clean frame only for small edits?
      // Keeping the initial slide anchor guarantees cumulative additive strokes vs full clear are compared properly.
      // Wait: if someone gradually fills an entire blackboard over 3 minutes, keeping anchor fixed prevents
      // losing the slide until clear, and if it crosses 35% it commits the filled state cleanly!
      return {
        state: "additive_writing",
        isBoundary: false,
        rejected: false,
        blockDiffRatio: boundary.blockDiffRatio,
        metrics,
        bufferLength: this.buffer.length,
      };
    }

    // Fast-Scan coarse boundary: stash candidate anchor without mutating anchorHashes or buffer,
    // so subsequent binary-search scan-probe frames compare against the old slide's anchor.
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

    // Page flip detected: commit the rolling buffer of the completed slide
    const committed = this.commitCurrentBuffer();

    // Seed new slide buffer with the flip frame
    this.anchorHashes = currHashes;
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

  /**
   * Flushes the remaining rolling buffer (e.g. on Stop, video end, or forced commit).
   */
  flush(): CommittedSlide | null {
    if (this.buffer.length === 0) return null;
    const committed = this.commitCurrentBuffer();
    this.anchorHashes = null;
    this.buffer = [];
    return committed;
  }

  private pushToBuffer(frame: PipelineFrameInput): void {
    // If the user rewound the video significantly, reset buffer instead of mixing past & future frames
    if (
      this.buffer.length > 0 &&
      frame.timestampSec < this.buffer[this.buffer.length - 1].timestampSec - 2
    ) {
      this.buffer = [frame];
      return;
    }
    this.buffer.push(frame);
    // Keep frames within the trailing bufferWindowSec window
    const latestTs = frame.timestampSec;
    const pruned = this.buffer.filter(
      (f) => latestTs - f.timestampSec <= this.config.bufferWindowSec,
    );
    // Ensure we always retain at least the newest frame, capped at maxBufferFrames
    const bounded = pruned.length > 0 ? pruned : [frame];
    if (bounded.length > this.config.maxBufferFrames) {
      this.buffer = bounded.slice(bounded.length - this.config.maxBufferFrames);
    } else {
      this.buffer = bounded;
    }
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
