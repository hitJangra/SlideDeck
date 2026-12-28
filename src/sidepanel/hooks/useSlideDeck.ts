import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { QUALITY_PRESET_MAP, QUALITY_WIDTH_MAP } from "../../core/pdf/types";
import {
  deleteSlide,
  getDirectoryHandle,
  getSlidesForVideo,
  loadSettings,
  purgeExpiredExportedSessions,
  purgeVideoSlides,
  putSlide,
  reorderSlides,
  saveDirectoryHandle,
  saveSettings,
  SlideRecord,
  upsertSession,
} from "../../core/storage/db";
import { savePdfAndPurge } from "../../core/storage/exporter";
import { isFileSystemAccessSupported, pickFolderHandle } from "../../core/storage/folder";
import {
  computeMedianFrameBlob,
  dataUrlToBlob,
  prepareSlideJpegBytes,
} from "../../core/storage/imagePrep";
import { toPdfFileName } from "../../core/utils/filename";
import {
  CapturedFramePayload,
  CommittedSlideTransfer,
  CvWorkerRequest,
  CvWorkerResponse,
  DEFAULT_USER_SETTINGS,
  isValidRuntimeMessage,
  PdfSlideInput,
  PdfWorkerRequest,
  PdfWorkerResponse,
  RuntimeMessage,
  UserSettings,
  VideoMeta,
} from "../../core/utils/messages";

export interface UiSlide {
  id: string;
  videoId: string;
  order: number;
  timestampSec: number;
  width: number;
  height: number;
  byteSize: number;
  thumbUrl: string;
  medianThumbUrl: string;
  record: SlideRecord;
}

export interface UndoEntry {
  kind: "delete" | "reorder";
  label: string;
  previousSlides?: UiSlide[];
  deletedSlide?: UiSlide;
}

export type CaptureRunState = "idle" | "auto" | "scanning" | "paused" | "buffering" | "narrowing";
export type ExportState = "idle" | "saving" | "saved" | "error";

let reqSeq = 0;
function nextId(prefix: string): string {
  return `${prefix}_${Date.now()}_${++reqSeq}`;
}

function formatByteSize(bytes: number): string {
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function useSlideDeck() {
  const [settings, setSettings] = useState<UserSettings>(DEFAULT_USER_SETTINGS);
  const [meta, setMeta] = useState<VideoMeta | null>(null);
  const [slides, setSlides] = useState<UiSlide[]>([]);
  const [captureState, setCaptureState] = useState<CaptureRunState>("idle");
  const [scanTimeSec, setScanTimeSec] = useState<number>(0);
  const [folderName, setFolderName] = useState<string | null>(null);
  const [overrideHandle, setOverrideHandle] = useState<FileSystemDirectoryHandle | null>(null);
  const [exportState, setExportState] = useState<ExportState>("idle");
  const [exportNote, setExportNote] = useState<string | null>(null);
  const [undoEntry, setUndoEntry] = useState<UndoEntry | null>(null);

  const cvWorkerRef = useRef<Worker | null>(null);
  const pdfWorkerRef = useRef<Worker | null>(null);
  type CvResolver = (resp: CvWorkerResponse) => void;
  const pendingCvRef = useRef(new Map<string, CvResolver>());
  const slidesRef = useRef<UiSlide[]>([]);
  const metaRef = useRef<VideoMeta | null>(null);
  const settingsRef = useRef<UserSettings>(DEFAULT_USER_SETTINGS);
  const undoTimerRef = useRef<number | null>(null);
  const undoEntryRef = useRef<UndoEntry | null>(null);
  const objectUrlsRef = useRef<Set<string>>(new Set());

  slidesRef.current = slides;
  metaRef.current = meta;
  settingsRef.current = settings;

  const trackUrl = useCallback((blob: Blob): string => {
    const url = URL.createObjectURL(blob);
    objectUrlsRef.current.add(url);
    return url;
  }, []);

  const revokeSlideUrls = useCallback((slide: UiSlide) => {
    if (objectUrlsRef.current.has(slide.thumbUrl)) {
      URL.revokeObjectURL(slide.thumbUrl);
      objectUrlsRef.current.delete(slide.thumbUrl);
    }
    if (objectUrlsRef.current.has(slide.medianThumbUrl)) {
      URL.revokeObjectURL(slide.medianThumbUrl);
      objectUrlsRef.current.delete(slide.medianThumbUrl);
    }
  }, []);

  const recordToUi = useCallback(
    (record: SlideRecord): UiSlide => ({
      id: record.id,
      videoId: record.videoId,
      order: record.order,
      timestampSec: record.timestampSec,
      width: record.width,
      height: record.height,
      byteSize: record.byteSize,
      thumbUrl: trackUrl(record.bestBlob),
      medianThumbUrl: trackUrl(record.medianBlob),
      record,
    }),
    [trackUrl],
  );

  // Sync theme attribute to <html>
  useEffect(() => {
    document.documentElement.setAttribute("data-theme", settings.theme);
  }, [settings.theme]);

  // Persist & apply settings
  const updateSettings = useCallback((patch: Partial<UserSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      void saveSettings(next);
      if (cvWorkerRef.current) {
        const msg: CvWorkerRequest = {
          id: nextId("cfg"),
          type: "UPDATE_CONFIG",
          config: {
            flipThreshold: next.flipThreshold,
            blurThreshold: next.blurThreshold,
            edgeThreshold: next.edgeThreshold,
          },
        };
        cvWorkerRef.current.postMessage(msg);
      }
      return next;
    });
  }, []);

  const callCvWorker = useCallback((req: CvWorkerRequest): Promise<CvWorkerResponse> => {
    return new Promise((resolve, reject) => {
      const worker = cvWorkerRef.current;
      if (!worker) {
        reject(new Error("CV worker unavailable"));
        return;
      }
      pendingCvRef.current.set(req.id, resolve);
      worker.postMessage(req);
    });
  }, []);

  /**
   * Inserts a newly persisted slide in chronological order when rewinding,
   * switching modes, or using Grab Prev, while preserving manual drag reorders.
   */
  const insertSlideChronologically = useCallback(
    async (record: SlideRecord) => {
      await putSlide(record);
      const uiSlide = recordToUi(record);

      let needsReindex = false;
      let orderedIds: string[] = [];

      setSlides((prev) => {
        const last = prev[prev.length - 1];
        if (!last || uiSlide.timestampSec >= last.timestampSec) {
          return [...prev, uiSlide];
        }
        needsReindex = true;
        const insertAt = prev.findIndex((s) => s.timestampSec > uiSlide.timestampSec);
        const next = [...prev];
        if (insertAt === -1) {
          next.push(uiSlide);
        } else {
          next.splice(insertAt, 0, uiSlide);
        }
        const reindexed = next.map((s, idx) => ({
          ...s,
          order: idx,
          record: { ...s.record, order: idx },
        }));
        orderedIds = reindexed.map((s) => s.id);
        return reindexed;
      });

      if (needsReindex && orderedIds.length > 0) {
        void reorderSlides(record.videoId, orderedIds);
      }
    },
    [recordToUi],
  );

  const commitSlideTransfer = useCallback(
    async (transfer: CommittedSlideTransfer) => {
      const bestBlob = dataUrlToBlob(transfer.bestFrameDataUrl);
      const medianBlob =
        transfer.bufferFrameDataUrls.length >= 2
          ? await computeMedianFrameBlob(transfer.bufferFrameDataUrls).catch(() => bestBlob)
          : bestBlob;

      const order = slidesRef.current.length;
      const record: SlideRecord = {
        id: transfer.dedupeId || nextId("slide"),
        videoId: transfer.videoId,
        order,
        timestampSec: transfer.timestampSec,
        createdAt: Date.now(),
        bestBlob,
        medianBlob,
        width: transfer.width,
        height: transfer.height,
        sharpness: transfer.metrics.laplacianVariance,
        edgeDensity: transfer.metrics.edgeDensity,
        occlusionScore: transfer.occlusionScore,
        byteSize: bestBlob.size,
      };

      await insertSlideChronologically(record);
    },
    [insertSlideChronologically],
  );

  const sendToActiveTab = useCallback(async (message: RuntimeMessage) => {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab?.id || !tab.url?.startsWith("https://www.youtube.com/")) return;
      await chrome.tabs.sendMessage(tab.id, message);
    } catch {
      // Tab not ready
    }
  }, []);

  const handleCapturedFrame = useCallback(
    async (frame: CapturedFramePayload) => {
      setScanTimeSec(frame.timestampSec);

      void upsertSession({
        videoId: frame.videoId,
        title: frame.title,
        cleanFileName: toPdfFileName(frame.title),
        durationSec: frame.durationSec,
        currentTimeSec: frame.timestampSec,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });

      if (frame.source === "time-machine" || frame.source === "scan-commit") {
        const slideId = nextId("slide");

        if (cvWorkerRef.current) {
          const regResp = await callCvWorker({
            id: nextId("reg"),
            type: "REGISTER_SLIDE",
            dedupeId: slideId,
            grayB64: frame.grayB64,
            advanceAnchor: frame.source === "scan-commit",
            checkDuplicate: true,
          });
          if (regResp.type === "REGISTER_RESULT" && regResp.duplicate) {
            return;
          }
        }

        const bestBlob = dataUrlToBlob(frame.dataUrl);
        const medianBlob =
          frame.bufferDataUrls && frame.bufferDataUrls.length >= 2
            ? await computeMedianFrameBlob(frame.bufferDataUrls).catch(() => bestBlob)
            : bestBlob;

        const record: SlideRecord = {
          id: slideId,
          videoId: frame.videoId,
          order: slidesRef.current.length,
          timestampSec: frame.timestampSec,
          createdAt: Date.now(),
          bestBlob,
          medianBlob,
          width: frame.width,
          height: frame.height,
          sharpness: 100,
          edgeDensity: 0.05,
          occlusionScore: 1,
          byteSize: medianBlob.size,
        };
        await insertSlideChronologically(record);
        return;
      }

      const resp = await callCvWorker({
        id: nextId("cv"),
        type: "PROCESS_FRAME",
        videoId: frame.videoId,
        timestampSec: frame.timestampSec,
        grayB64: frame.grayB64,
        frameDataUrl: frame.dataUrl,
        width: frame.width,
        height: frame.height,
        source: frame.source,
      });

      if (resp.type === "FRAME_RESULT") {
        if (frame.probeId) {
          void sendToActiveTab({
            type: "SCAN_STEP_ACK",
            probeId: frame.probeId,
            isBoundary: resp.isBoundary,
            rejected: resp.rejected,
          });
        }
        if (resp.committed && frame.source === "auto") {
          await commitSlideTransfer(resp.committed);
        }
      }
    },
    [callCvWorker, commitSlideTransfer, insertSlideChronologically, sendToActiveTab],
  );

  // Hydrate settings, purge expired (>24h) exported sessions, init workers & meta
  useEffect(() => {
    const cvWorker = new Worker(new URL("../../workers/cv.worker.ts", import.meta.url), {
      type: "module",
    });
    cvWorker.onmessage = (ev: MessageEvent<CvWorkerResponse>) => {
      const resp = ev.data;
      const resolver = pendingCvRef.current.get(resp.id);
      if (resolver) {
        pendingCvRef.current.delete(resp.id);
        resolver(resp);
      }
    };
    cvWorkerRef.current = cvWorker;

    const pdfWorker = new Worker(new URL("../../workers/pdf.worker.ts", import.meta.url), {
      type: "module",
    });
    pdfWorkerRef.current = pdfWorker;

    void (async () => {
      try {
        await purgeExpiredExportedSessions();
      } catch {
        // Non-fatal cleanup
      }
      try {
        const saved = await loadSettings();
        setSettings(saved);
        cvWorker.postMessage({
          id: nextId("cfg"),
          type: "RESET",
          config: {
            flipThreshold: saved.flipThreshold,
            blurThreshold: saved.blurThreshold,
            edgeThreshold: saved.edgeThreshold,
          },
        } satisfies CvWorkerRequest);
      } catch {
        // Use defaults
      }
      try {
        const handleRec = await getDirectoryHandle();
        if (handleRec) setFolderName(handleRec.name);
      } catch {
        // No folder saved
      }
    })();

    const refreshMeta = () => {
      if (typeof chrome === "undefined" || !chrome.runtime?.sendMessage) return;
      chrome.runtime.sendMessage({ type: "GET_VIDEO_META" } satisfies RuntimeMessage, (resp) => {
        const err = chrome.runtime.lastError;
        if (err || !resp) return;
        if (resp.type === "VIDEO_META") {
          setMeta(resp.meta);
          if (resp.meta?.videoId) {
            void getSlidesForVideo(resp.meta.videoId).then((recs) => {
              setSlides((prev) => {
                prev.forEach(revokeSlideUrls);
                return recs.map(recordToUi);
              });
            });
          } else {
            setSlides((prev) => {
              prev.forEach(revokeSlideUrls);
              return [];
            });
          }
        }
      });
    };

    refreshMeta();

    const onRuntimeMessage = (msg: unknown, sender: chrome.runtime.MessageSender) => {
      if (sender?.id && chrome.runtime?.id && sender.id !== chrome.runtime.id) {
        return;
      }
      if (!isValidRuntimeMessage(msg)) {
        return;
      }
      switch (msg.type) {
        case "VIDEO_META": {
          const prevId = metaRef.current?.videoId;
          setMeta(msg.meta);
          if (msg.meta?.videoId !== prevId) {
            setCaptureState("idle");
            setOverrideHandle(null);
            cvWorkerRef.current?.postMessage({
              id: nextId("rst"),
              type: "RESET",
            } satisfies CvWorkerRequest);
            if (msg.meta?.videoId) {
              void getSlidesForVideo(msg.meta.videoId).then((recs) => {
                setSlides((prev) => {
                  prev.forEach(revokeSlideUrls);
                  return recs.map(recordToUi);
                });
              });
            } else {
              setSlides((prev) => {
                prev.forEach(revokeSlideUrls);
                return [];
              });
            }
          }
          break;
        }
        case "FRAME_CAPTURED":
          void handleCapturedFrame(msg.frame);
          break;
        case "SCAN_PROGRESS":
          setScanTimeSec(msg.currentTimeSec);
          setCaptureState(msg.status);
          break;
        case "SCAN_COMPLETE":
        case "SCAN_CANCELLED":
          setCaptureState("idle");
          break;
        default:
          break;
      }
    };

    if (typeof chrome !== "undefined" && chrome.runtime?.onMessage) {
      chrome.runtime.onMessage.addListener(onRuntimeMessage);
    }

    const onTabActivated = () => refreshMeta();
    const onTabUpdated = (_tabId: number, info: chrome.tabs.TabChangeInfo) => {
      if (info.status === "complete") refreshMeta();
    };
    if (typeof chrome !== "undefined" && chrome.tabs) {
      chrome.tabs.onActivated?.addListener(onTabActivated);
      chrome.tabs.onUpdated?.addListener(onTabUpdated);
    }

    return () => {
      cvWorker.terminate();
      pdfWorker.terminate();
      if (typeof chrome !== "undefined" && chrome.runtime?.onMessage) {
        chrome.runtime.onMessage.removeListener(onRuntimeMessage);
      }
      if (typeof chrome !== "undefined" && chrome.tabs) {
        chrome.tabs.onActivated?.removeListener(onTabActivated);
        chrome.tabs.onUpdated?.removeListener(onTabUpdated);
      }
      if (undoTimerRef.current !== null) {
        window.clearTimeout(undoTimerRef.current);
        undoTimerRef.current = null;
      }
      objectUrlsRef.current.forEach((u) => URL.revokeObjectURL(u));
      objectUrlsRef.current.clear();
    };
  }, [handleCapturedFrame, recordToUi, revokeSlideUrls]);

  // Actions
  const toggleStartStop = useCallback(async () => {
    if (captureState === "auto") {
      await sendToActiveTab({ type: "AUTO_STOP" });
      const flushed = await callCvWorker({ id: nextId("fl"), type: "FLUSH_BUFFER" });
      if (flushed.type === "FLUSH_RESULT" && flushed.committed) {
        await commitSlideTransfer(flushed.committed);
      }
      setCaptureState("idle");
      return;
    }

    if (
      captureState === "scanning" ||
      captureState === "paused" ||
      captureState === "buffering" ||
      captureState === "narrowing"
    ) {
      await sendToActiveTab({ type: "SCAN_CANCEL" });
      setCaptureState("idle");
      return;
    }

    if (settingsRef.current.mode === "auto") {
      setCaptureState("auto");
      await sendToActiveTab({ type: "AUTO_START" });
    } else {
      setCaptureState("scanning");
      await sendToActiveTab({ type: "SCAN_START", stepSec: settingsRef.current.scanStepSec });
    }
  }, [callCvWorker, captureState, commitSlideTransfer, sendToActiveTab]);

  const togglePauseScan = useCallback(async () => {
    if (captureState === "paused") {
      setCaptureState("scanning");
      await sendToActiveTab({ type: "SCAN_RESUME" });
    } else if (
      captureState === "scanning" ||
      captureState === "buffering" ||
      captureState === "narrowing"
    ) {
      setCaptureState("paused");
      await sendToActiveTab({ type: "SCAN_PAUSE" });
    }
  }, [captureState, sendToActiveTab]);

  const grabPrev = useCallback(async () => {
    await sendToActiveTab({ type: "GRAB_PREV" });
  }, [sendToActiveTab]);

  const showUndo = useCallback(
    (entry: UndoEntry) => {
      if (undoTimerRef.current !== null) window.clearTimeout(undoTimerRef.current);
      if (undoEntryRef.current?.deletedSlide) {
        revokeSlideUrls(undoEntryRef.current.deletedSlide);
      }
      undoEntryRef.current = entry;
      setUndoEntry(entry);
      undoTimerRef.current = window.setTimeout(() => {
        if (undoEntryRef.current?.deletedSlide) {
          revokeSlideUrls(undoEntryRef.current.deletedSlide);
        }
        undoEntryRef.current = null;
        setUndoEntry(null);
        undoTimerRef.current = null;
      }, 5000);
    },
    [revokeSlideUrls],
  );

  const removeSlide = useCallback(
    (id: string) => {
      const target = slidesRef.current.find((s) => s.id === id);
      if (!target) return;
      setSlides((prev) => prev.filter((s) => s.id !== id));
      void deleteSlide(id);
      cvWorkerRef.current?.postMessage({
        id: nextId("rm"),
        type: "REMOVE_COMMITTED",
        dedupeId: id,
      } satisfies CvWorkerRequest);
      showUndo({ kind: "delete", label: "Removed", deletedSlide: target });
    },
    [showUndo],
  );

  const clearSlides = useCallback(async () => {
    const activeMeta = metaRef.current;
    const current = slidesRef.current;
    current.forEach(revokeSlideUrls);
    setSlides([]);
    cvWorkerRef.current?.postMessage({
      id: nextId("clr"),
      type: "CLEAR_COMMITTED",
    } satisfies CvWorkerRequest);
    if (activeMeta?.videoId) {
      await purgeVideoSlides(activeMeta.videoId);
    }
  }, [revokeSlideUrls]);

  const moveSlideOrder = useCallback(
    (fromIndex: number, toIndex: number) => {
      const current = slidesRef.current;
      if (toIndex < 0 || toIndex >= current.length || fromIndex === toIndex) return;
      const videoId = metaRef.current?.videoId;
      if (!videoId) return;

      const previousSlides = [...current];
      const next = [...current];
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      const reindexed = next.map((s, idx) => ({
        ...s,
        order: idx,
        record: { ...s.record, order: idx },
      }));
      setSlides(reindexed);
      void reorderSlides(
        videoId,
        reindexed.map((s) => s.id),
      );
      showUndo({ kind: "reorder", label: "Reordered", previousSlides });
    },
    [showUndo],
  );

  const performUndo = useCallback(() => {
    if (!undoEntry) return;
    if (undoTimerRef.current !== null) {
      window.clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }

    if (undoEntry.kind === "delete" && undoEntry.deletedSlide) {
      const restored = undoEntry.deletedSlide;
      setSlides((prev) => {
        const next = [...prev, restored].sort((a, b) => a.order - b.order);
        return next;
      });
      void putSlide(restored.record);
    } else if (undoEntry.kind === "reorder" && undoEntry.previousSlides) {
      const prev = undoEntry.previousSlides;
      setSlides(prev);
      const videoId = metaRef.current?.videoId;
      if (videoId) {
        void reorderSlides(
          videoId,
          prev.map((s) => s.id),
        );
      }
    }
    undoEntryRef.current = null;
    setUndoEntry(null);
  }, [undoEntry]);

  const pickDefaultFolder = useCallback(async () => {
    if (!isFileSystemAccessSupported()) return;
    try {
      const handle = await pickFolderHandle();
      await saveDirectoryHandle(handle);
      setFolderName(handle.name);
      setOverrideHandle(null);
    } catch {
      // User cancelled picker
    }
  }, []);

  const pickOverrideFolder = useCallback(async () => {
    if (!isFileSystemAccessSupported()) return;
    try {
      const handle = await pickFolderHandle();
      setOverrideHandle(handle);
    } catch {
      // User cancelled picker
    }
  }, []);

  const exportPdf = useCallback(async () => {
    const activeMeta = metaRef.current;
    const currentSlides = slidesRef.current;
    const pdfWorker = pdfWorkerRef.current;
    if (!activeMeta || currentSlides.length === 0 || !pdfWorker) return;

    setExportState("saving");
    setExportNote(null);

    try {
      const preset = settingsRef.current.qualityPreset;
      const quality = QUALITY_PRESET_MAP[preset];
      const maxWidth = QUALITY_WIDTH_MAP[preset];
      const prepared: PdfSlideInput[] = [];

      for (let idx = 0; idx < currentSlides.length; idx++) {
        const slide = currentSlides[idx];
        const sourceBlob = settingsRef.current.ghostErase
          ? slide.record.medianBlob
          : slide.record.bestBlob;
        const res = await prepareSlideJpegBytes(
          sourceBlob,
          settingsRef.current.filter,
          quality,
          maxWidth,
        );
        const buf = new ArrayBuffer(res.jpegBytes.byteLength);
        new Uint8Array(buf).set(res.jpegBytes);
        prepared.push({
          id: slide.id,
          order: idx,
          timestampSec: slide.timestampSec,
          width: res.width,
          height: res.height,
          jpegBytes: buf,
        });
        await new Promise<void>((r) => setTimeout(r, 0));
      }

      const reqId = nextId("pdf");
      const pdfBytes = await new Promise<Uint8Array>((resolve, reject) => {
        const onMsg = (ev: MessageEvent<PdfWorkerResponse>) => {
          const resp = ev.data;
          if (resp.id !== reqId) return;
          if (resp.type === "DONE") {
            pdfWorker.removeEventListener("message", onMsg);
            resolve(new Uint8Array(resp.pdfBytes));
          } else if (resp.type === "ERROR") {
            pdfWorker.removeEventListener("message", onMsg);
            reject(new Error(resp.message));
          }
        };
        pdfWorker.addEventListener("message", onMsg);
        const transfers = prepared.map((p) => p.jpegBytes);
        pdfWorker.postMessage(
          {
            id: reqId,
            type: "BUILD_PDF",
            videoId: activeMeta.videoId,
            title: activeMeta.title,
            slides: prepared,
          } satisfies PdfWorkerRequest,
          transfers,
        );
      });

      const saved = await savePdfAndPurge({
        videoId: activeMeta.videoId,
        rawTitle: activeMeta.title,
        pdfBytes,
        overrideHandle,
        keepSlides: true,
      });

      // Keep slides loaded so user can tweak Paper/Gray/Ghost or compression and re-export;
      // IndexedDB auto-purges exported sessions after 24 hours.
      setExportState("saved");
      setExportNote(formatByteSize(saved.byteSize));

      window.setTimeout(() => {
        setExportState("idle");
        setExportNote(null);
      }, 3200);
    } catch {
      setExportState("error");
      window.setTimeout(() => setExportState("idle"), 2800);
    }
  }, [overrideHandle]);

  const totalBytes = useMemo(
    () => slides.reduce((acc, s) => acc + s.byteSize, 0),
    [slides],
  );

  return {
    settings,
    updateSettings,
    meta,
    slides,
    totalBytes,
    captureState,
    scanTimeSec,
    folderName: overrideHandle?.name ?? folderName,
    hasOverrideFolder: Boolean(overrideHandle),
    exportState,
    exportNote,
    undoEntry,
    toggleStartStop,
    togglePauseScan,
    grabPrev,
    removeSlide,
    clearSlides,
    moveSlideOrder,
    performUndo,
    pickDefaultFolder,
    pickOverrideFolder,
    exportPdf,
  };
}