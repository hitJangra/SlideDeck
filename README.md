<p align="center">
  <img src="docs/logo-full.jpg" alt="SlideDeck" width="320" />
</p>

# SlideDeck

100% local-first, zero-login Chrome Extension (Manifest V3) that turns YouTube lectures into clean, compressed, unobstructed PDF slide notes.

## Load in Chrome

1. Install and build:
   ```bash
   npm install
   npm run build
   ```
2. Open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and select `dist/`.
3. Open a YouTube lecture and click the **SlideDeck** toolbar icon to open the Side Panel.

## Capture Modes

- **Auto:** Passively samples the active YouTube `<video>` every 1.5s while watching and commits completed slides right before each page flip.
- **Scan:** Polite binary-search fast-scan (default 25s coarse step, 6s seek timeout with `AbortController`, 4-step binary search narrowing, Pause/Resume/Cancel).
- **Grab Prev (`Alt+Shift+Z`):** Pulls the cleanest frame from the rolling 15-second in-memory buffer with zero rewinding.

## Filters & Export

- **Filters:** `Original`, `Paper` (hue-preserving dark-board inversion to `#F7F4EE`), and `Gray` (high-contrast grayscale).
- **Ghost:** Uses the pixel-wise temporal median across the rolling candidate buffer to erase moving occlusions.
- **Save PDF:** Compresses slides (`Compact` 0.65 / `Balanced` 0.78 / `Sharp` 0.90, max `1600px` wide), embeds clickable YouTube timestamp links (`https://youtu.be/<videoId>?t=<seconds>`), writes directly to your saved folder via the File System Access API (or falls back to `chrome.downloads` under `SlideDeck/<Clean_Title>.pdf`), and immediately purges IndexedDB candidate blobs.

## Scripts

- `npm run typecheck` — Strict TypeScript check
- `npm run test` — Vitest unit & integration tests (CV engine, PDF builder, IndexedDB auto-purge)
- `npm run build` — Production MV3 bundle into `dist/`

## Privacy & Architecture

- Zero external servers, zero logins, zero AI API keys, zero video/audio downloads.
- Minimal permissions: `sidePanel`, `storage`, `downloads`, `activeTab` + `https://www.youtube.com/*`.
- Architecture diagrams and typed message contracts live in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
