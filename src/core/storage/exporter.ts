import { toPdfFileName } from "../utils/filename";
import { getDirectoryHandle, purgeVideoSlides } from "./db";
import { verifyFolderPermission, writePdfToFolder } from "./folder";

export interface SavePdfOptions {
  videoId: string;
  rawTitle: string;
  pdfBytes: Uint8Array;
  overrideHandle?: FileSystemDirectoryHandle | null;
}

export interface SavePdfResult {
  method: "folder" | "download";
  fileName: string;
  folderName?: string;
  byteSize: number;
  purgedCount: number;
}

function downloadViaChromeDownloads(fileName: string, pdfBytes: Uint8Array): Promise<void> {
  return new Promise((resolve, reject) => {
    if (typeof chrome === "undefined" || !chrome.downloads?.download) {
      reject(new Error("No storage folder granted and chrome.downloads unavailable."));
      return;
    }

    const copy = new Uint8Array(pdfBytes.byteLength);
    copy.set(pdfBytes);
    const blob = new Blob([copy], { type: "application/pdf" });
    const url = URL.createObjectURL(blob);

    chrome.downloads.download(
      {
        url,
        filename: `SlideDeck/${fileName}`,
        saveAs: false,
      },
      (downloadId) => {
        // Defer revoke so Chrome finishes initiating the download stream
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
        const err = chrome.runtime?.lastError;
        if (err) {
          reject(new Error(err.message));
          return;
        }
        if (typeof downloadId !== "number") {
          reject(new Error("chrome.downloads did not return a download id."));
          return;
        }
        resolve();
      },
    );
  });
}

/**
 * Persists the final PDF via File System Access API (override or saved default folder),
 * falling back to chrome.downloads (`SlideDeck/<Clean_Title>.pdf`) if unset or denied.
 * Immediately purges IndexedDB candidate slide blobs once export succeeds.
 */
export async function savePdfAndPurge(options: SavePdfOptions): Promise<SavePdfResult> {
  const fileName = toPdfFileName(options.rawTitle);
  let targetHandle: FileSystemDirectoryHandle | null = options.overrideHandle ?? null;

  if (!targetHandle) {
    try {
      const saved = await getDirectoryHandle();
      targetHandle = saved?.handle ?? null;
    } catch {
      targetHandle = null;
    }
  }

  let method: "folder" | "download" = "download";
  let folderName: string | undefined;

  if (targetHandle) {
    try {
      const allowed = await verifyFolderPermission(targetHandle, true);
      if (allowed) {
        await writePdfToFolder(targetHandle, fileName, options.pdfBytes);
        method = "folder";
        folderName = targetHandle.name;
      }
    } catch {
      // Permission revoked or folder moved — fall back cleanly to chrome.downloads
      method = "download";
      folderName = undefined;
    }
  }

  if (method === "download") {
    await downloadViaChromeDownloads(fileName, options.pdfBytes);
  }

  // Zero-clutter guarantee: purge IndexedDB blobs immediately after successful export
  const purgedCount = await purgeVideoSlides(options.videoId);

  return {
    method,
    fileName,
    folderName,
    byteSize: options.pdfBytes.byteLength,
    purgedCount,
  };
}
