import { CvConfig, CvState, FilterMode, FrameQualityMetrics, RejectReason } from "../cv/types";

export type CaptureMode = "auto" | "scan";

export type QualityPreset = "ultra" | "compact" | "balanced" | "sharp";

export type ThemeMode = "espresso" | "parchment";

export interface UserSettings {
  settingsVersion?: number;
  theme: ThemeMode;
  mode: CaptureMode;
  filter: FilterMode;
  ghostErase: boolean;
  scanStepSec: number;
  qualityPreset: QualityPreset;
  flipThreshold: number;
  blurThreshold: number;
  edgeThreshold: number;
}

export const CURRENT_SETTINGS_VERSION = 3;

export const DEFAULT_USER_SETTINGS: UserSettings = {
  settingsVersion: CURRENT_SETTINGS_VERSION,
  theme: "espresso",
  mode: "auto",
  filter: "original",
  ghostErase: true,
  scanStepSec: 15,
  qualityPreset: "compact",
  flipThreshold: 0.35,
  blurThreshold: 35,
  edgeThreshold: 0.022,
};

export interface VideoMeta {
  videoId: string;
  title: string;
  durationSec: number;
  currentTimeSec: number;
  paused: boolean;
  ready: boolean;
  tabId?: number;
}

export type FrameSource =
  | "auto"
  | "scan-coarse"
  | "scan-probe"
  | "scan-commit"
  | "time-machine";

export interface CapturedFramePayload {
  videoId: string;
  title: string;
  timestampSec: number;
  durationSec: number;
  width: number;
  height: number;
  dataUrl: string;
  bufferDataUrls?: string[];
  grayB64: string;
  grayWidth: 320;
  grayHeight: 180;
  source: FrameSource;
  probeId?: string;
}

export type RuntimeMessage =
  // Side Panel -> Content Script
  | { type: "GET_VIDEO_META" }
  | { type: "AUTO_START" }
  | { type: "AUTO_STOP" }
  | { type: "SCAN_START"; stepSec: number }
  | { type: "SCAN_PAUSE" }
  | { type: "SCAN_RESUME" }
  | { type: "SCAN_CANCEL" }
  | { type: "GRAB_PREV" }
  | {
      type: "SCAN_STEP_ACK";
      probeId: string;
      isBoundary: boolean;
      rejected: boolean;
    }
  // Content Script -> Side Panel / Background
  | { type: "VIDEO_META"; meta: VideoMeta | null }
  | { type: "FRAME_CAPTURED"; frame: CapturedFramePayload }
  | {
      type: "SCAN_PROGRESS";
      currentTimeSec: number;
      durationSec: number;
      status: "scanning" | "paused" | "buffering" | "narrowing";
    }
  | { type: "SCAN_COMPLETE"; durationSec: number; elapsedMs: number }
  | { type: "SCAN_CANCELLED" }
  | { type: "GRAB_PREV_EMPTY" }
  | { type: "SHORTCUT_GRAB_PREV" }
  | { type: "CAPTURE_ERROR"; message: string };

const KNOWN_RUNTIME_TYPES = new Set<RuntimeMessage["type"]>([
  "GET_VIDEO_META",
  "AUTO_START",
  "AUTO_STOP",
  "SCAN_START",
  "SCAN_PAUSE",
  "SCAN_RESUME",
  "SCAN_CANCEL",
  "GRAB_PREV",
  "SCAN_STEP_ACK",
  "VIDEO_META",
  "FRAME_CAPTURED",
  "SCAN_PROGRESS",
  "SCAN_COMPLETE",
  "SCAN_CANCELLED",
  "GRAB_PREV_EMPTY",
  "SHORTCUT_GRAB_PREV",
  "CAPTURE_ERROR",
]);

export function isValidRuntimeMessage(value: unknown): value is RuntimeMessage {
  if (!value || typeof value !== "object") return false;
  const obj = value as Record<string, unknown>;
  if (typeof obj.type !== "string" || !KNOWN_RUNTIME_TYPES.has(obj.type as RuntimeMessage["type"])) {
    return false;
  }
  switch (obj.type) {
    case "SCAN_START":
      return typeof obj.stepSec === "number" && Number.isFinite(obj.stepSec);
    case "SCAN_STEP_ACK":
      return (
        typeof obj.probeId === "string" &&
        typeof obj.isBoundary === "boolean" &&
        typeof obj.rejected === "boolean"
      );
    case "FRAME_CAPTURED": {
      const f = obj.frame as Record<string, unknown> | undefined;
      if (!f) return false;
      const isLightweight = f.source === "scan-coarse" || f.source === "scan-probe";
      const validDataUrl =
        typeof f.dataUrl === "string" &&
        (f.dataUrl.startsWith("data:image/") || (isLightweight && f.dataUrl === ""));
      const validBuffer =
        f.bufferDataUrls === undefined ||
        (Array.isArray(f.bufferDataUrls) &&
          f.bufferDataUrls.every((u) => typeof u === "string" && u.startsWith("data:image/")));
      return Boolean(
        typeof f.videoId === "string" &&
          validDataUrl &&
          validBuffer &&
          typeof f.grayB64 === "string" &&
          typeof f.timestampSec === "number",
      );
    }
    case "SCAN_PROGRESS":
      return (
        typeof obj.currentTimeSec === "number" &&
        typeof obj.durationSec === "number" &&
        typeof obj.status === "string"
      );
    default:
      return true;
  }
}

export interface CommittedSlideTransfer {
  dedupeId: string;
  videoId: string;
  timestampSec: number;
  bestFrameDataUrl: string;
  width: number;
  height: number;
  bufferFrameDataUrls: string[];
  metrics: FrameQualityMetrics;
  occlusionScore: number;
}

export type CvWorkerRequest =
  | { id: string; type: "RESET"; config?: Partial<CvConfig> }
  | { id: string; type: "UPDATE_CONFIG"; config: Partial<CvConfig> }
  | {
      id: string;
      type: "PROCESS_FRAME";
      videoId: string;
      timestampSec: number;
      grayB64: string;
      frameDataUrl: string;
      width: number;
      height: number;
      source: FrameSource;
    }
  | { id: string; type: "ADVANCE_SCAN_ANCHOR" }
  | {
      id: string;
      type: "REGISTER_SLIDE";
      dedupeId: string;
      grayB64: string;
      advanceAnchor: boolean;
      checkDuplicate: boolean;
    }
  | { id: string; type: "REMOVE_COMMITTED"; dedupeId: string }
  | { id: string; type: "CLEAR_COMMITTED" }
  | { id: string; type: "FLUSH_BUFFER" }
  | {
      id: string;
      type: "PICK_CLEANEST";
      frames: {
        timestampSec: number;
        grayB64: string;
        frameDataUrl: string;
        width: number;
        height: number;
      }[];
    };

export type CvWorkerResponse =
  | {
      id: string;
      type: "FRAME_RESULT";
      state: CvState;
      isBoundary: boolean;
      rejected: boolean;
      rejectReason?: RejectReason;
      blockDiffRatio: number;
      metrics: FrameQualityMetrics;
      bufferLength: number;
      committed?: CommittedSlideTransfer;
    }
  | {
      id: string;
      type: "FLUSH_RESULT";
      committed: CommittedSlideTransfer | null;
    }
  | {
      id: string;
      type: "REGISTER_RESULT";
      accepted: boolean;
      duplicate: boolean;
    }
  | {
      id: string;
      type: "CLEANEST_RESULT";
      index: number;
      timestampSec: number;
      occlusionScore: number;
      metrics: FrameQualityMetrics;
    }
  | { id: string; type: "ACK" }
  | { id: string; type: "ERROR"; message: string };

export interface PdfSlideInput {
  id: string;
  order: number;
  timestampSec: number;
  width: number;
  height: number;
  jpegBytes: ArrayBuffer;
}

export type PdfWorkerRequest = {
  id: string;
  type: "BUILD_PDF";
  videoId: string;
  title: string;
  slides: PdfSlideInput[];
};

export type PdfWorkerResponse =
  | { id: string; type: "PROGRESS"; current: number; total: number }
  | {
      id: string;
      type: "DONE";
      pdfBytes: ArrayBuffer;
      pageCount: number;
      byteSize: number;
    }
  | { id: string; type: "ERROR"; message: string };