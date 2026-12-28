import { QualityPreset } from "../utils/messages";

export const MAX_SLIDE_WIDTH = 1600;

export const QUALITY_PRESET_MAP: Record<QualityPreset, number> = {
  ultra: 0.48,
  compact: 0.64,
  balanced: 0.76,
  sharp: 0.88,
};

export const QUALITY_WIDTH_MAP: Record<QualityPreset, number> = {
  ultra: 960,
  compact: 1200,
  balanced: 1440,
  sharp: 1600,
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