const ILLEGAL_FILENAME_CHARS = /[\\/:*?"<>|\u0000-\u001F\u007F-\u009F]+/g;
const BIDI_AND_INVISIBLE_CHARS = /[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]+/g;
const WINDOWS_RESERVED_NAMES = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\..*)?$/i;
const MAX_STEM_CODEPOINTS = 96;

/**
 * Cleans a YouTube document.title into a safe OS filename stem:
 * - Strips notification prefixes like "(3) " or "(12) "
 * - Strips trailing " - YouTube"
 * - Removes bidi/RTL override chars, invisible chars, control/null bytes
 * - Eliminates path traversal segments ("..") and illegal OS characters
 * - Guards Windows reserved device names (CON, PRN, AUX, NUL, COM1-9, LPT1-9)
 * - Caps length safely on Unicode code-point boundaries (no split surrogates)
 */
export function cleanYouTubeTitle(rawTitle: string): string {
  let clean = (rawTitle ?? "").normalize("NFKC").trim();
  // Remove bidi / RTL override & zero-width spoofing characters
  clean = clean.replace(BIDI_AND_INVISIBLE_CHARS, "");
  // Remove leading notification counts like "(3) "
  clean = clean.replace(/^\(\d+\)\s+/, "");
  // Remove trailing " - YouTube" (case-insensitive)
  clean = clean.replace(/\s*-\s*YouTube$/i, "");
  // Replace illegal OS filename characters & control chars (including null bytes)
  clean = clean.replace(ILLEGAL_FILENAME_CHARS, " ");
  // Neutralize path traversal dot runs ("..", "...")
  clean = clean.replace(/\.{2,}/g, " ");
  // Collapse whitespace
  clean = clean.replace(/\s+/g, " ").trim();
  // Replace spaces with underscores for crisp portable filenames
  clean = clean.replace(/ /g, "_");
  // Trim leading/trailing dots, dashes, and underscores (unsafe on Windows/POSIX)
  clean = clean.replace(/^[._-]+|[._-]+$/g, "");
  // Enforce conservative max stem length without splitting UTF-16 surrogate pairs
  const codepoints = Array.from(clean);
  if (codepoints.length > MAX_STEM_CODEPOINTS) {
    clean = codepoints
      .slice(0, MAX_STEM_CODEPOINTS)
      .join("")
      .replace(/[._-]+$/g, "");
  }
  if (!clean) return "Lecture_Notes";
  // Guard Windows reserved device names (e.g. CON, NUL.txt, COM1)
  if (WINDOWS_RESERVED_NAMES.test(clean)) {
    clean = `SlideDeck_${clean}`;
  }
  return clean;
}

export function toPdfFileName(rawTitle: string): string {
  return `${cleanYouTubeTitle(rawTitle)}.pdf`;
}

/** Formats seconds into MM:SS or HH:MM:SS (for tabular monospace display & PDF links). */
export function formatTimestamp(seconds: number): string {
  const s = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

/** Formats bytes concisely (e.g. "2.1 MB", "480 KB"). */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Extracts the YouTube video ID from standard watch, live, embed, or short URLs. */
export function extractYouTubeVideoId(url: string): string | null {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./, "");
    if (host === "youtu.be") {
      const id = parsed.pathname.slice(1).split("/")[0];
      return id || null;
    }
    if (host === "youtube.com" || host === "m.youtube.com") {
      const v = parsed.searchParams.get("v");
      if (v) return v;
      const parts = parsed.pathname.split("/").filter(Boolean);
      if (
        (parts[0] === "live" || parts[0] === "embed" || parts[0] === "shorts") &&
        parts[1]
      ) {
        return parts[1];
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function buildYouTubeTimestampUrl(videoId: string, seconds: number): string {
  const t = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  return `https://youtu.be/${encodeURIComponent(videoId)}?t=${t}`;
}
