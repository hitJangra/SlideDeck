import { useState } from "react";
import { ControlBar } from "./components/ControlBar";
import { Footer } from "./components/Footer";
import { Header } from "./components/Header";
import { ProgressStrip } from "./components/ProgressStrip";
import { SettingsPopover } from "./components/SettingsPopover";
import { SlideGrid } from "./components/SlideGrid";
import { UndoToast } from "./components/UndoToast";
import { useSlideDeck } from "./hooks/useSlideDeck";

export function App() {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const deck = useSlideDeck();

  const hasVideo = Boolean(deck.meta?.videoId);

  return (
    <div
      className="flex h-full min-w-[300px] flex-col"
      style={{
        backgroundColor: "var(--sd-canvas)",
        color: "var(--sd-text)",
      }}
    >
      <Header
        theme={deck.settings.theme}
        folderName={deck.folderName}
        hasOverrideFolder={deck.hasOverrideFolder}
        settingsOpen={settingsOpen}
        onPickFolder={() => void deck.pickDefaultFolder()}
        onToggleTheme={() =>
          deck.updateSettings({
            theme: deck.settings.theme === "espresso" ? "parchment" : "espresso",
          })
        }
        onToggleSettings={() => setSettingsOpen((prev) => !prev)}
      />

      <SettingsPopover
        open={settingsOpen}
        settings={deck.settings}
        onChange={deck.updateSettings}
        onClose={() => setSettingsOpen(false)}
      />

      <ControlBar
        mode={deck.settings.mode}
        captureState={deck.captureState}
        hasVideo={hasVideo}
        onModeChange={(mode) => deck.updateSettings({ mode })}
        onStartStop={() => void deck.toggleStartStop()}
        onPauseResume={() => void deck.togglePauseScan()}
        onGrabPrev={() => void deck.grabPrev()}
      />

      <ProgressStrip
        captureState={deck.captureState}
        slideCount={deck.slides.length}
        currentTimeSec={deck.scanTimeSec || deck.meta?.currentTimeSec || 0}
        durationSec={deck.meta?.durationSec ?? 0}
        totalBytes={deck.totalBytes}
      />

      <SlideGrid
        hasVideo={hasVideo}
        slides={deck.slides}
        filter={deck.settings.filter}
        ghostErase={deck.settings.ghostErase}
        onDelete={deck.removeSlide}
        onMove={deck.moveSlideOrder}
      />

      <UndoToast entry={deck.undoEntry} onUndo={deck.performUndo} />

      <Footer
        filter={deck.settings.filter}
        ghostErase={deck.settings.ghostErase}
        qualityPreset={deck.settings.qualityPreset}
        slideCount={deck.slides.length}
        exportState={deck.exportState}
        exportNote={deck.exportNote}
        hasOverrideFolder={deck.hasOverrideFolder}
        onFilterChange={(filter) => deck.updateSettings({ filter })}
        onToggleGhost={() => deck.updateSettings({ ghostErase: !deck.settings.ghostErase })}
        onQualityChange={(qualityPreset) => deck.updateSettings({ qualityPreset })}
        onPickOverrideFolder={() => void deck.pickOverrideFolder()}
        onClearSlides={() => void deck.clearSlides()}
        onSavePdf={() => void deck.exportPdf()}
      />
    </div>
  );
}