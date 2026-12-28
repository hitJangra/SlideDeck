import { CV_HEIGHT, CV_WIDTH, encodeGrayBase64, rgbaToGrayDownscaled } from "../core/cv";
import { extractYouTubeVideoId } from "../core/utils/filename";
import { RingBuffer } from "../core/utils/ringBuffer";
import {
  CapturedFramePayload,
  FrameSource,
  isValidRuntimeMessage,
  RuntimeMessage,
  VideoMeta,
} from "../core/utils/messages";

const AUTO_POLL_MS = 1500;
const RING_POLL_MS = 1000;
const RING_MAX_FRAMES = 15;
const SEEK_TIMEOUT_MS = 6000;
const BINARY_SEARCH_STEPS = 2;
const MAX_CAPTURE_WIDTH = 1600;
const CAPTURE_JPEG_QUALITY = 0.88;
const SCAN_MAX_CACHED_FRAMES = 5;
const SCAN_CACHE_MAX_WIDTH = 1280;
const SCAN_CACHE_JPEG_QUALITY = 0.82;

interface RingEntry {
  timestampSec: number;
  capturedAtMs: number;
  frame: CapturedFramePayload;
}

interface CachedScanBitmap {
  timestampSec: number;
  bitmap: ImageBitmap;
}

// Reused canvases with willReadFrequently to avoid GPU->CPU stall churn
const grayCanvas = document.createElement("canvas");
grayCanvas.width = CV_WIDTH;
grayCanvas.height = CV_HEIGHT;
const grayCtx = grayCanvas.getContext("2d", { willReadFrequently: true });

const fullCanvas = document.createElement("canvas");
const fullCtx = fullCanvas.getContext("2d", { willReadFrequently: true });

const cacheCanvas = document.createElement("canvas");
const cacheCtx = cacheCanvas.getContext("2d", { willReadFrequently: true });

let autoTimer: number | null = null;
let ringTimer: number | null = null;
const ringBuffer = new RingBuffer<RingEntry>(RING_MAX_FRAMES);
let currentVideoId: string | null = extractYouTubeVideoId(location.href);
let lastGrabAtMs = 0;

// Fast-Scan state
let scanAbort: AbortController | null = null;
let scanPaused = false;
let scanResumeResolvers: (() => void)[] = [];
const pendingAcks = new Map<string, (ack: { isBoundary: boolean; rejected: boolean }) => void>();
let probeCounter = 0;

function isAdPlaying(): boolean {
  return Boolean(document.querySelector(".html5-video-player.ad-showing"));
}

function getVideoElement(): HTMLVideoElement | null {
  const player = document.querySelector<HTMLVideoElement>("video.html5-main-video");
  if (player && player.videoWidth > 0 && player.videoHeight > 0) return player;
  const fallback = document.querySelector<HTMLVideoElement>("video");
  if (fallback && fallback.videoWidth > 0 && fallback.videoHeight > 0) return fallback;
  return null;
}

function getVideoMeta(): VideoMeta | null {
  const videoId = extractYouTubeVideoId(location.href);
  if (!videoId) return null;
  const video = getVideoElement();
  return {
    videoId,
    title: document.title,
    durationSec: video && Number.isFinite(video.duration) ? video.duration : 0,
    currentTimeSec: video && Number.isFinite(video.currentTime) ? video.currentTime : 0,
    paused: video ? video.paused : true,
    ready: Boolean(video && video.readyState >= 2),
  };
}

function emitMessage(msg: RuntimeMessage): void {
  try {
    void chrome.runtime.sendMessage(msg).catch(() => {
      // Side panel might be closed
    });
  } catch {
    // Extension context invalidated on reload
  }
}

function captureFrame(
  source: FrameSource,
  probeId?: string,
  includeDataUrl = true,
  bufferDataUrls?: string[],
): CapturedFramePayload | null {
  const videoId = extractYouTubeVideoId(location.href);
  const video = getVideoElement();
  if (!videoId || !video || !grayCtx || !fullCtx) return null;
  if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) return null;

  try {
    // 1) Low-res 320x180 grayscale buffer for CV
    grayCtx.drawImage(video, 0, 0, CV_WIDTH, CV_HEIGHT);
    const imgData = grayCtx.getImageData(0, 0, CV_WIDTH, CV_HEIGHT);
    const gray = rgbaToGrayDownscaled(imgData.data, CV_WIDTH, CV_HEIGHT, CV_WIDTH, CV_HEIGHT);
    const grayB64 = encodeGrayBase64(gray);

    // 2) Full-res JPEG snapshot only when needed (skipped on scan-coarse & scan-probe for speed)
    const scale = video.videoWidth > MAX_CAPTURE_WIDTH ? MAX_CAPTURE_WIDTH / video.videoWidth : 1;
    const width = Math.max(1, Math.round(video.videoWidth * scale));
    const height = Math.max(1, Math.round(video.videoHeight * scale));
    let dataUrl = "";

    if (includeDataUrl) {
      if (fullCanvas.width !== width || fullCanvas.height !== height) {
        fullCanvas.width = width;
        fullCanvas.height = height;
      }
      fullCtx.drawImage(video, 0, 0, width, height);
      dataUrl = fullCanvas.toDataURL("image/jpeg", CAPTURE_JPEG_QUALITY);
    }

    return {
      videoId,
      title: document.title,
      timestampSec: video.currentTime,
      durationSec: Number.isFinite(video.duration) ? video.duration : 0,
      width,
      height,
      dataUrl,
      bufferDataUrls,
      grayB64,
      grayWidth: 320,
      grayHeight: 180,
      source,
      probeId,
    };
  } catch {
    return null;
  }
}

async function captureScanBitmap(video: HTMLVideoElement): Promise<CachedScanBitmap | null> {
  if (!cacheCtx || video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
    return null;
  }
  try {
    const scale =
      video.videoWidth > SCAN_CACHE_MAX_WIDTH ? SCAN_CACHE_MAX_WIDTH / video.videoWidth : 1;
    const width = Math.max(1, Math.round(video.videoWidth * scale));
    const height = Math.max(1, Math.round(video.videoHeight * scale));
    if (cacheCanvas.width !== width || cacheCanvas.height !== height) {
      cacheCanvas.width = width;
      cacheCanvas.height = height;
    }
    cacheCtx.drawImage(video, 0, 0, width, height);
    const bitmap = await createImageBitmap(cacheCanvas);
    return { timestampSec: video.currentTime, bitmap };
  } catch {
    return null;
  }
}

function pushCachedBitmap(list: CachedScanBitmap[], entry: CachedScanBitmap): void {
  const existingIdx = list.findIndex((e) => Math.abs(e.timestampSec - entry.timestampSec) < 0.75);
  if (existingIdx !== -1) {
    list[existingIdx].bitmap.close();
    list[existingIdx] = entry;
    return;
  }

  list.push(entry);
  list.sort((a, b) => a.timestampSec - b.timestampSec);

  if (list.length <= SCAN_MAX_CACHED_FRAMES) return;

  // Keep earliest & latest frames; evict interior frame with tightest spacing
  let evictIdx = 1;
  let minSpan = Infinity;
  for (let i = 1; i < list.length - 1; i++) {
    const span = list[i + 1].timestampSec - list[i - 1].timestampSec;
    if (span < minSpan) {
      minSpan = span;
      evictIdx = i;
    }
  }
  list[evictIdx].bitmap.close();
  list.splice(evictIdx, 1);
}

function buildBufferDataUrls(
  cached: CachedScanBitmap[],
  commitDataUrl: string,
  commitTs: number,
): string[] | undefined {
  if (!cacheCtx || cached.length === 0) return undefined;
  const sorted = [...cached].sort((a, b) => a.timestampSec - b.timestampSec);
  const urls: string[] = [];

  for (const item of sorted) {
    if (Math.abs(item.timestampSec - commitTs) <= 0.75) {
      continue;
    }
    if (cacheCanvas.width !== item.bitmap.width || cacheCanvas.height !== item.bitmap.height) {
      cacheCanvas.width = item.bitmap.width;
      cacheCanvas.height = item.bitmap.height;
    }
    cacheCtx.drawImage(item.bitmap, 0, 0);
    urls.push(cacheCanvas.toDataURL("image/jpeg", SCAN_CACHE_JPEG_QUALITY));
  }

  urls.push(commitDataUrl);
  return urls.length >= 2 ? urls : undefined;
}

function closeCachedBitmaps(list: CachedScanBitmap[]): void {
  for (const item of list) {
    item.bitmap.close();
  }
  list.length = 0;
}

function startRingBuffer(): void {
  if (ringTimer !== null) return;
  ringTimer = window.setInterval(() => {
    const video = getVideoElement();
    if (
      document.visibilityState !== "visible" ||
      !video ||
      video.paused ||
      scanAbort ||
      isAdPlaying() ||
      !extractYouTubeVideoId(location.href)
    ) {
      return;
    }
    const frame = captureFrame("time-machine");
    if (!frame) return;
    ringBuffer.push({
      timestampSec: frame.timestampSec,
      capturedAtMs: Date.now(),
      frame,
    });
  }, RING_POLL_MS);
}

function grabPreviousCleanFrame(): void {
  const nowMs = Date.now();
  if (nowMs - lastGrabAtMs < 500) return;
  lastGrabAtMs = nowMs;

  if (ringBuffer.length === 0) {
    const immediate = captureFrame("time-machine");
    if (!immediate) {
      emitMessage({ type: "GRAB_PREV_EMPTY" });
      return;
    }
    emitMessage({ type: "FRAME_CAPTURED", frame: immediate });
    return;
  }

  const windowFrames = ringBuffer.filter((e) => {
    const ageSec = (nowMs - e.capturedAtMs) / 1000;
    return ageSec >= 3 && ageSec <= 10;
  });

  const pool = windowFrames.length > 0 ? windowFrames : ringBuffer.toArray();
  const chosen = pool[Math.floor(pool.length / 2)];
  emitMessage({
    type: "FRAME_CAPTURED",
    frame: { ...chosen.frame, source: "time-machine" },
  });
}

function startAutoMode(): void {
  cancelScan();
  stopAutoMode();
  const initialVideo = getVideoElement();
  if (initialVideo && !initialVideo.paused && !isAdPlaying()) {
    const initial = captureFrame("auto");
    if (initial) emitMessage({ type: "FRAME_CAPTURED", frame: initial });
  }

  autoTimer = window.setInterval(() => {
    const video = getVideoElement();
    if (!video || video.readyState < 2 || video.paused || isAdPlaying()) return;
    const frame = captureFrame("auto");
    if (frame) {
      emitMessage({ type: "FRAME_CAPTURED", frame });
    }
  }, AUTO_POLL_MS);
}

function stopAutoMode(): void {
  if (autoTimer !== null) {
    window.clearInterval(autoTimer);
    autoTimer = null;
  }
}

function waitWhilePaused(signal: AbortSignal): Promise<void> {
  if (!scanPaused || signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const onAbort = () => {
      resolve();
    };
    signal.addEventListener("abort", onAbort, { once: true });
    scanResumeResolvers.push(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    });
  });
}

function sleepAbortable(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const id = window.setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        window.clearTimeout(id);
        resolve();
      },
      { once: true },
    );
  });
}

function seekWithTimeout(
  video: HTMLVideoElement,
  targetSec: number,
  signal: AbortSignal,
): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  const clamped = Math.max(0, Math.min(video.duration || targetSec, targetSec));
  if (Math.abs(video.currentTime - clamped) < 0.08 && video.readyState >= 2) {
    return Promise.resolve(true);
  }

  return new Promise((resolve) => {
    let done = false;
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      video.removeEventListener("seeked", onSeeked);
      signal.removeEventListener("abort", onAbort);
      resolve(ok);
    };
    const onSeeked = () => finish(true);
    const onAbort = () => finish(false);
    const timer = window.setTimeout(() => finish(false), SEEK_TIMEOUT_MS);

    video.addEventListener("seeked", onSeeked, { once: true });
    signal.addEventListener("abort", onAbort, { once: true });
    video.currentTime = clamped;
  });
}

function waitForAck(
  probeId: string,
  signal: AbortSignal,
  timeoutMs = 5000,
): Promise<{ isBoundary: boolean; rejected: boolean }> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val: { isBoundary: boolean; rejected: boolean }) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      pendingAcks.delete(probeId);
      signal.removeEventListener("abort", onAbort);
      resolve(val);
    };
    const onAbort = () => finish({ isBoundary: false, rejected: false });
    const timer = window.setTimeout(() => finish({ isBoundary: false, rejected: false }), timeoutMs);
    pendingAcks.set(probeId, finish);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

async function runBinarySearchScan(stepSec: number): Promise<void> {
  stopAutoMode();
  cancelScan();

  const video = getVideoElement();
  if (!video || !Number.isFinite(video.duration) || video.duration <= 0) {
    emitMessage({ type: "CAPTURE_ERROR", message: "No lecture video" });
    return;
  }

  const controller = new AbortController();
  const { signal } = controller;
  scanAbort = controller;
  scanPaused = false;

  const startedAt = Date.now();
  const wasPaused = video.paused;
  const originalTime = video.currentTime;
  const duration = video.duration;
  const scanEnd = Math.max(0, duration - 1.5);
  const safeStep = Math.max(5, Math.min(120, Math.round(stepSec || 15)));

  const slideBitmaps: CachedScanBitmap[] = [];

  video.pause();

  try {
    let tPrev = 0;
    const anchorOk = await seekWithTimeout(video, tPrev, signal);
    if (signal.aborted) return;
    if (anchorOk) {
      const initProbeId = `p_${++probeCounter}`;
      const anchor = captureFrame("scan-coarse", initProbeId, false);
      if (anchor) {
        emitMessage({ type: "FRAME_CAPTURED", frame: anchor });
        const initAck = await waitForAck(initProbeId, signal);
        if (!signal.aborted && !initAck.rejected) {
          const bmp = await captureScanBitmap(video);
          if (bmp) pushCachedBitmap(slideBitmaps, bmp);
        }
      }
    }

    let tCurr = Math.min(safeStep, scanEnd);
    while (tCurr <= scanEnd && !signal.aborted) {
      await waitWhilePaused(signal);
      if (signal.aborted) break;

      emitMessage({
        type: "SCAN_PROGRESS",
        currentTimeSec: tCurr,
        durationSec: duration,
        status: "scanning",
      });

      let seeked = await seekWithTimeout(video, tCurr, signal);
      let retries = 0;
      while (!seeked && retries < 2 && !signal.aborted) {
        retries++;
        emitMessage({
          type: "SCAN_PROGRESS",
          currentTimeSec: tCurr,
          durationSec: duration,
          status: "buffering",
        });
        await sleepAbortable(1000, signal);
        seeked = await seekWithTimeout(video, tCurr, signal);
      }

      if (!seeked) {
        tPrev = tCurr;
        if (tCurr >= scanEnd) break;
        tCurr = Math.min(tCurr + safeStep, scanEnd);
        continue;
      }

      let probeId = `p_${++probeCounter}`;
      let frame = captureFrame("scan-coarse", probeId, false);
      let ack = { isBoundary: false, rejected: true };

      if (frame) {
        emitMessage({ type: "FRAME_CAPTURED", frame });
        ack = await waitForAck(probeId, signal);
        if (signal.aborted) break;

        // If coarse seek landed on a brief scroll/blur/close-up, retry +2s once so MCQs aren't missed
        if (ack.rejected && tCurr + 2 < scanEnd) {
          const retryOk = await seekWithTimeout(video, tCurr + 2, signal);
          if (retryOk && !signal.aborted) {
            probeId = `p_${++probeCounter}`;
            frame = captureFrame("scan-coarse", probeId, false);
            if (frame) {
              emitMessage({ type: "FRAME_CAPTURED", frame });
              ack = await waitForAck(probeId, signal);
              if (signal.aborted) break;
            }
          }
        }
      }

      if (!ack.rejected && !ack.isBoundary) {
        // Same slide, clean view: cache lightweight bitmap in RAM for zero-extra-seek teacher removal
        const bmp = await captureScanBitmap(video);
        if (bmp) pushCachedBitmap(slideBitmaps, bmp);
      } else if (ack.isBoundary) {
        // Save the newly flipped slide's first bitmap before seeking back to commit the old slide
        const nextSlideBitmap = await captureScanBitmap(video);
        try {
          let commitTs = tPrev;
          if (tCurr - tPrev > 2) {
            let lo = tPrev;
            let hi = tCurr;
            emitMessage({
              type: "SCAN_PROGRESS",
              currentTimeSec: lo,
              durationSec: duration,
              status: "narrowing",
            });

            for (let i = 0; i < BINARY_SEARCH_STEPS; i++) {
              await waitWhilePaused(signal);
              if (signal.aborted) break;
              const mid = (lo + hi) / 2;
              const ok = await seekWithTimeout(video, mid, signal);
              if (!ok || signal.aborted) continue;

              const bsId = `bs_${++probeCounter}`;
              const midFrame = captureFrame("scan-probe", bsId, false);
              if (!midFrame) continue;
              emitMessage({ type: "FRAME_CAPTURED", frame: midFrame });
              const midAck = await waitForAck(bsId, signal);
              if (midAck.isBoundary || midAck.rejected) {
                hi = mid;
              } else {
                lo = mid;
                const midBmp = await captureScanBitmap(video);
                if (midBmp) pushCachedBitmap(slideBitmaps, midBmp);
              }
            }
            commitTs = lo;
          }

          if (!signal.aborted) {
            const commitOk = await seekWithTimeout(video, commitTs, signal);
            if (commitOk && !signal.aborted) {
              const rawCommit = captureFrame("scan-commit", undefined, true);
              if (rawCommit) {
                const bufferDataUrls = buildBufferDataUrls(
                  slideBitmaps,
                  rawCommit.dataUrl,
                  rawCommit.timestampSec,
                );
                emitMessage({
                  type: "FRAME_CAPTURED",
                  frame: { ...rawCommit, bufferDataUrls },
                });
              }
            }
          }
        } finally {
          // Reset cache for the new slide and seed it with the already-captured flip frame
          closeCachedBitmaps(slideBitmaps);
          if (nextSlideBitmap) {
            if (signal.aborted) {
              nextSlideBitmap.bitmap.close();
            } else {
              pushCachedBitmap(slideBitmaps, nextSlideBitmap);
            }
          }
        }
      }

      tPrev = tCurr;
      if (tCurr >= scanEnd) break;
      tCurr = Math.min(tCurr + safeStep, scanEnd);
    }

    if (signal.aborted) {
      emitMessage({ type: "SCAN_CANCELLED" });
    } else {
      const finalOk = await seekWithTimeout(video, scanEnd, signal);
      if (finalOk && !signal.aborted) {
        const rawFinal = captureFrame("scan-commit", undefined, true);
        if (rawFinal) {
          const bufferDataUrls = buildBufferDataUrls(
            slideBitmaps,
            rawFinal.dataUrl,
            rawFinal.timestampSec,
          );
          emitMessage({
            type: "FRAME_CAPTURED",
            frame: { ...rawFinal, bufferDataUrls },
          });
        }
      }
      emitMessage({
        type: "SCAN_COMPLETE",
        durationSec: duration,
        elapsedMs: Date.now() - startedAt,
      });
    }
  } finally {
    closeCachedBitmaps(slideBitmaps);
    scanAbort = null;
    scanPaused = false;
    pendingAcks.clear();
    if (video && Number.isFinite(originalTime)) {
      video.currentTime = originalTime;
      if (!wasPaused) {
        void video.play().catch(() => {});
      }
    }
  }
}

function cancelScan(): void {
  if (scanAbort) {
    scanAbort.abort();
    scanAbort = null;
  }
  scanPaused = false;
  while (scanResumeResolvers.length > 0) {
    scanResumeResolvers.shift()?.();
  }
  pendingAcks.clear();
}

function handleNavigationChange(): void {
  const nextId = extractYouTubeVideoId(location.href);
  if (nextId !== currentVideoId) {
    currentVideoId = nextId;
    stopAutoMode();
    cancelScan();
    ringBuffer.clear();
  }
  emitMessage({ type: "VIDEO_META", meta: getVideoMeta() });
}

chrome.runtime.onMessage.addListener((msg: unknown, sender, sendResponse) => {
  if (sender.id && chrome.runtime?.id && sender.id !== chrome.runtime.id) {
    return false;
  }
  if (!isValidRuntimeMessage(msg)) {
    return false;
  }
  switch (msg.type) {
    case "GET_VIDEO_META":
      sendResponse({ type: "VIDEO_META", meta: getVideoMeta() });
      return false;
    case "AUTO_START":
      startAutoMode();
      sendResponse({ ok: true });
      return false;
    case "AUTO_STOP":
      stopAutoMode();
      sendResponse({ ok: true });
      return false;
    case "SCAN_START":
      void runBinarySearchScan(msg.stepSec);
      sendResponse({ ok: true });
      return false;
    case "SCAN_PAUSE":
      scanPaused = true;
      emitMessage({
        type: "SCAN_PROGRESS",
        currentTimeSec: getVideoElement()?.currentTime ?? 0,
        durationSec: getVideoElement()?.duration ?? 0,
        status: "paused",
      });
      sendResponse({ ok: true });
      return false;
    case "SCAN_RESUME":
      scanPaused = false;
      while (scanResumeResolvers.length > 0) {
        scanResumeResolvers.shift()?.();
      }
      sendResponse({ ok: true });
      return false;
    case "SCAN_CANCEL":
      cancelScan();
      sendResponse({ ok: true });
      return false;
    case "GRAB_PREV":
      grabPreviousCleanFrame();
      sendResponse({ ok: true });
      return false;
    case "SCAN_STEP_ACK": {
      const resolver = pendingAcks.get(msg.probeId);
      if (resolver) {
        resolver({ isBoundary: msg.isBoundary, rejected: msg.rejected });
      }
      sendResponse({ ok: true });
      return false;
    }
    default:
      return false;
  }
});

// Direct keyboard shortcut inside YouTube tab for instant Time-Machine grab
window.addEventListener("keydown", (event) => {
  if (event.altKey && event.shiftKey && event.code === "KeyZ") {
    event.preventDefault();
    grabPreviousCleanFrame();
  }
});

// YouTube SPA navigation hooks
window.addEventListener("yt-navigate-finish", handleNavigationChange);
window.addEventListener("popstate", handleNavigationChange);

startRingBuffer();