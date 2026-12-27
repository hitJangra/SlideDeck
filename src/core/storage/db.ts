import { DEFAULT_USER_SETTINGS, UserSettings } from "../utils/messages";

const DB_NAME = "slidedeck-db";
const DB_VERSION = 1;

export const STORE_SESSIONS = "sessions";
export const STORE_SLIDES = "slides";
export const STORE_HANDLES = "handles";
export const STORE_SETTINGS = "settings";

export interface SessionRecord {
  videoId: string;
  title: string;
  cleanFileName: string;
  durationSec: number;
  currentTimeSec: number;
  createdAt: number;
  updatedAt: number;
}

export interface SlideRecord {
  id: string;
  videoId: string;
  order: number;
  timestampSec: number;
  createdAt: number;
  bestBlob: Blob;
  medianBlob: Blob;
  width: number;
  height: number;
  sharpness: number;
  edgeDensity: number;
  occlusionScore: number;
  byteSize: number;
}

export interface DirectoryHandleRecord {
  key: "default_folder";
  handle: FileSystemDirectoryHandle;
  name: string;
  updatedAt: number;
}

function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB request failed"));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction failed"));
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
  });
}

let dbPromise: Promise<IDBDatabase> | null = null;

export function openSlideDeckDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = () => {
      const db = req.result;

      if (!db.objectStoreNames.contains(STORE_SESSIONS)) {
        const sessions = db.createObjectStore(STORE_SESSIONS, { keyPath: "videoId" });
        sessions.createIndex("updatedAt", "updatedAt", { unique: false });
      }

      if (!db.objectStoreNames.contains(STORE_SLIDES)) {
        const slides = db.createObjectStore(STORE_SLIDES, { keyPath: "id" });
        slides.createIndex("by_video", "videoId", { unique: false });
        slides.createIndex("by_order", ["videoId", "order"], { unique: false });
      }

      if (!db.objectStoreNames.contains(STORE_HANDLES)) {
        db.createObjectStore(STORE_HANDLES, { keyPath: "key" });
      }

      if (!db.objectStoreNames.contains(STORE_SETTINGS)) {
        db.createObjectStore(STORE_SETTINGS, { keyPath: "key" });
      }
    };

    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => {
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error ?? new Error("Failed to open IndexedDB"));
    };
  });

  return dbPromise;
}

/** Resets cached DB connection (useful in tests when resetting fake-indexeddb). */
export function resetDbConnection(): void {
  dbPromise = null;
}

export async function upsertSession(session: SessionRecord): Promise<void> {
  const db = await openSlideDeckDb();
  const tx = db.transaction(STORE_SESSIONS, "readwrite");
  tx.objectStore(STORE_SESSIONS).put(session);
  await txDone(tx);
}

export async function getSession(videoId: string): Promise<SessionRecord | undefined> {
  const db = await openSlideDeckDb();
  const tx = db.transaction(STORE_SESSIONS, "readonly");
  return reqToPromise(tx.objectStore(STORE_SESSIONS).get(videoId));
}

export async function putSlide(slide: SlideRecord): Promise<void> {
  const db = await openSlideDeckDb();
  const tx = db.transaction(STORE_SLIDES, "readwrite");
  tx.objectStore(STORE_SLIDES).put(slide);
  await txDone(tx);
}

export async function getSlidesForVideo(videoId: string): Promise<SlideRecord[]> {
  const db = await openSlideDeckDb();
  const tx = db.transaction(STORE_SLIDES, "readonly");
  const idx = tx.objectStore(STORE_SLIDES).index("by_video");
  const slides = (await reqToPromise(idx.getAll(videoId))) as SlideRecord[];
  return slides.sort((a, b) => a.order - b.order);
}

export async function deleteSlide(id: string): Promise<void> {
  const db = await openSlideDeckDb();
  const tx = db.transaction(STORE_SLIDES, "readwrite");
  tx.objectStore(STORE_SLIDES).delete(id);
  await txDone(tx);
}

export async function reorderSlides(videoId: string, orderedIds: string[]): Promise<SlideRecord[]> {
  const db = await openSlideDeckDb();
  const tx = db.transaction(STORE_SLIDES, "readwrite");
  const store = tx.objectStore(STORE_SLIDES);
  const idx = store.index("by_video");
  const all = (await reqToPromise(idx.getAll(videoId))) as SlideRecord[];
  const byId = new Map(all.map((s) => [s.id, s]));

  const updated: SlideRecord[] = [];
  orderedIds.forEach((id, newOrder) => {
    const rec = byId.get(id);
    if (rec) {
      const next = { ...rec, order: newOrder };
      store.put(next);
      updated.push(next);
    }
  });

  await txDone(tx);
  return updated;
}

/**
 * Purges all candidate slide blobs for a videoId from IndexedDB.
 * Called immediately after PDF export completes so zero clutter remains.
 */
export async function purgeVideoSlides(videoId: string): Promise<number> {
  const db = await openSlideDeckDb();
  const tx = db.transaction(STORE_SLIDES, "readwrite");
  const store = tx.objectStore(STORE_SLIDES);
  const idx = store.index("by_video");
  const keys = await reqToPromise(idx.getAllKeys(videoId));
  for (const key of keys) {
    store.delete(key);
  }
  await txDone(tx);
  return keys.length;
}

export async function saveDirectoryHandle(
  handle: FileSystemDirectoryHandle,
): Promise<DirectoryHandleRecord> {
  const record: DirectoryHandleRecord = {
    key: "default_folder",
    handle,
    name: handle.name,
    updatedAt: Date.now(),
  };
  const db = await openSlideDeckDb();
  const tx = db.transaction(STORE_HANDLES, "readwrite");
  tx.objectStore(STORE_HANDLES).put(record);
  await txDone(tx);
  return record;
}

export async function getDirectoryHandle(): Promise<DirectoryHandleRecord | undefined> {
  const db = await openSlideDeckDb();
  const tx = db.transaction(STORE_HANDLES, "readonly");
  return reqToPromise(tx.objectStore(STORE_HANDLES).get("default_folder"));
}

export async function clearDirectoryHandle(): Promise<void> {
  const db = await openSlideDeckDb();
  const tx = db.transaction(STORE_HANDLES, "readwrite");
  tx.objectStore(STORE_HANDLES).delete("default_folder");
  await txDone(tx);
}

export async function loadSettings(): Promise<UserSettings> {
  const db = await openSlideDeckDb();
  const tx = db.transaction(STORE_SETTINGS, "readonly");
  const record = (await reqToPromise(tx.objectStore(STORE_SETTINGS).get("prefs"))) as
    | { key: "prefs"; value: Partial<UserSettings> }
    | undefined;
  return { ...DEFAULT_USER_SETTINGS, ...(record?.value ?? {}) };
}

export async function saveSettings(settings: UserSettings): Promise<void> {
  const db = await openSlideDeckDb();
  const tx = db.transaction(STORE_SETTINGS, "readwrite");
  tx.objectStore(STORE_SETTINGS).put({ key: "prefs", value: settings });
  await txDone(tx);
}
