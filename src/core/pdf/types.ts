import { QualityPreset } from "../utils/messages";

export const MAX_SLIDE_WIDTH = 1600;

export const QUALITY_PRESET_MAP: Record<QualityPreset, number> = {
  compact: 0.65,
  balanced: 0.78,
  sharp: 0.9,
};

export interface PdfSlideRecord {
  id: string;
  order: number;
  timestampSec: number;
  width: number;
  height: number;
  jpegBytes: Uint8Array;
}

export interface PdfBuildOptions {
  videoId: string;
  title: string;
  slides: PdfSlideRecord[];
  onProgress?: (current: number, total: number) => void;
}

export interface PdfBuildResult {
  pdfBytes: Uint8Array;
  pageCount: number;
  byteSize: number;
}
