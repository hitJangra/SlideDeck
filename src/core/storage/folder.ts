export interface DirectoryPickerWindow extends Window {
  showDirectoryPicker?: (options?: {
    id?: string;
    mode?: "read" | "readwrite";
    startIn?: "desktop" | "documents" | "downloads";
  }) => Promise<FileSystemDirectoryHandle>;
}

interface PermissionCapableHandle extends FileSystemDirectoryHandle {
  queryPermission?: (desc?: { mode?: "read" | "readwrite" }) => Promise<PermissionState>;
  requestPermission?: (desc?: { mode?: "read" | "readwrite" }) => Promise<PermissionState>;
}

export function isFileSystemAccessSupported(): boolean {
  return typeof window !== "undefined" && typeof (window as DirectoryPickerWindow).showDirectoryPicker === "function";
}

export async function pickFolderHandle(): Promise<FileSystemDirectoryHandle> {
  const w = window as DirectoryPickerWindow;
  if (typeof w.showDirectoryPicker !== "function") {
    throw new Error("Folder picker unavailable in this browser context.");
  }
  return w.showDirectoryPicker({ id: "slidedeck-export", mode: "readwrite" });
}

export async function verifyFolderPermission(
  handle: FileSystemDirectoryHandle,
  requestIfNeeded = true,
): Promise<boolean> {
  const capable = handle as PermissionCapableHandle;
  if (typeof capable.queryPermission !== "function") {
    return true;
  }
  const current = await capable.queryPermission({ mode: "readwrite" });
  if (current === "granted") return true;
  if (!requestIfNeeded || typeof capable.requestPermission !== "function") {
    return false;
  }
  const requested = await capable.requestPermission({ mode: "readwrite" });
  return requested === "granted";
}

export async function writePdfToFolder(
  handle: FileSystemDirectoryHandle,
  fileName: string,
  pdfBytes: Uint8Array,
): Promise<void> {
  const fileHandle = await handle.getFileHandle(fileName, { create: true });
  const writable = await fileHandle.createWritable();
  try {
    const copy = new Uint8Array(pdfBytes.byteLength);
    copy.set(pdfBytes);
    await writable.write(copy);
    await writable.close();
  } catch (err) {
    try {
      await writable.abort();
    } catch {
      // ignore abort error
    }
    throw err;
  }
}
