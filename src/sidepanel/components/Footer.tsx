import { Check, FileDown, Folder, Ghost, Loader2, Trash2 } from "lucide-react";
import { FilterMode } from "../../core/cv/types";
import { QualityPreset } from "../../core/utils/messages";
import { ExportState } from "../hooks/useSlideDeck";

interface FooterProps {
  filter: FilterMode;
  ghostErase: boolean;
  qualityPreset: QualityPreset;
  slideCount: number;
  exportState: ExportState;
  exportNote: string | null;
  hasOverrideFolder: boolean;
  onFilterChange: (filter: FilterMode) => void;
  onToggleGhost: () => void;
  onQualityChange: (preset: QualityPreset) => void;
  onPickOverrideFolder: () => void;
  onClearSlides: () => void;
  onSavePdf: () => void;
}

export function Footer({
  filter,
  ghostErase,
  qualityPreset,
  slideCount,
  exportState,
  exportNote,
  hasOverrideFolder,
  onFilterChange,
  onToggleGhost,
  onQualityChange,
  onPickOverrideFolder,
  onClearSlides,
  onSavePdf,
}: FooterProps) {
  const filters: { id: FilterMode; label: string }[] = [
    { id: "original", label: "Original" },
    { id: "paper", label: "Paper" },
    { id: "gray", label: "Gray" },
  ];

  const compressionPresets: { id: QualityPreset; label: string; tip: string }[] = [
    { id: "ultra", label: "Max", tip: "Extreme compression (960px, smallest PDF)" },
    { id: "compact", label: "Med", tip: "Compact PDF (1200px, recommended)" },
    { id: "balanced", label: "Low", tip: "Balanced PDF (1440px)" },
    { id: "sharp", label: "Sharp", tip: "High detail (1600px)" },
  ];

  const canSave = slideCount > 0 && exportState !== "saving";

  return (
    <footer
      className="shrink-0 border-t px-3 py-2"
      style={{
        backgroundColor: "var(--sd-surface)",
        borderColor: "var(--sd-border)",
      }}
    >
      {/* Row 1: Filter selector + Ghost toggle */}
      <div className="mb-1.5 flex items-center gap-1.5">
        <div
          role="group"
          aria-label="Filter"
          className="flex h-7 flex-1 rounded border p-0.5"
          style={{
            backgroundColor: "var(--sd-canvas)",
            borderColor: "var(--sd-border)",
          }}
        >
          {filters.map((f) => {
            const active = filter === f.id;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => onFilterChange(f.id)}
                className="flex-1 rounded-[2px] text-[11px] font-medium transition-colors"
                style={{
                  backgroundColor: active ? "var(--sd-hover)" : "transparent",
                  color: active ? "var(--sd-text)" : "var(--sd-muted)",
                }}
              >
                {f.label}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={onToggleGhost}
          aria-pressed={ghostErase}
          title="Ghost erase"
          className="flex h-7 shrink-0 items-center gap-1 rounded border px-2 text-[11px] font-medium transition-colors"
          style={{
            backgroundColor: ghostErase ? "var(--sd-hover)" : "var(--sd-canvas)",
            borderColor: ghostErase ? "var(--sd-accent)" : "var(--sd-border)",
            color: ghostErase ? "var(--sd-accent)" : "var(--sd-muted)",
          }}
        >
          <Ghost size={12} strokeWidth={1.9} aria-hidden="true" />
          <span>Ghost</span>
        </button>
      </div>

      {/* Row 2: PDF Compression selector */}
      <div className="mb-1.5 flex items-center gap-1.5">
        <span
          className="shrink-0 text-[10px] font-medium"
          style={{ color: "var(--sd-muted)" }}
        >
          Compress
        </span>
        <div
          role="group"
          aria-label="PDF Compression"
          className="flex h-6 flex-1 rounded border p-0.5"
          style={{
            backgroundColor: "var(--sd-canvas)",
            borderColor: "var(--sd-border)",
          }}
        >
          {compressionPresets.map((p) => {
            const active = qualityPreset === p.id;
            return (
              <button
                key={p.id}
                type="button"
                title={p.tip}
                onClick={() => onQualityChange(p.id)}
                className="flex-1 rounded-[2px] text-[10px] font-medium transition-colors"
                style={{
                  backgroundColor: active ? "var(--sd-hover)" : "transparent",
                  color: active ? "var(--sd-text)" : "var(--sd-muted)",
                }}
              >
                {p.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Row 3: Folder override + Clear deck + Save PDF */}
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={onPickOverrideFolder}
          title="Choose folder"
          className="flex h-8 shrink-0 items-center gap-1.5 rounded border px-2.5 text-[11px] font-medium transition-colors"
          style={{
            backgroundColor: "var(--sd-canvas)",
            borderColor: hasOverrideFolder ? "var(--sd-accent)" : "var(--sd-border)",
            color: hasOverrideFolder ? "var(--sd-accent)" : "var(--sd-text)",
          }}
        >
          <Folder size={12} strokeWidth={1.8} aria-hidden="true" />
          <span>Folder</span>
        </button>

        {slideCount > 0 ? (
          <button
            type="button"
            onClick={onClearSlides}
            disabled={exportState === "saving"}
            title="Clear all slides"
            aria-label="Clear all slides"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded border transition-colors disabled:opacity-50"
            style={{
              backgroundColor: "var(--sd-canvas)",
              borderColor: "var(--sd-border)",
              color: "var(--sd-muted)",
            }}
          >
            <Trash2 size={12} strokeWidth={1.9} aria-hidden="true" />
          </button>
        ) : null}

        <button
          type="button"
          disabled={!canSave}
          onClick={onSavePdf}
          title={exportNote ? `Saved (${exportNote})` : "Save PDF"}
          className="flex h-8 flex-1 items-center justify-center gap-1.5 rounded px-3 text-[12px] font-semibold transition-colors disabled:opacity-60"
          style={{
            backgroundColor:
              exportState === "error" ? "var(--sd-danger)" : "var(--sd-accent)",
            color: "var(--sd-accent-text)",
          }}
          onMouseEnter={(e) => {
            if (canSave && exportState !== "error") {
              e.currentTarget.style.backgroundColor = "var(--sd-accent-hover)";
            }
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.backgroundColor =
              exportState === "error" ? "var(--sd-danger)" : "var(--sd-accent)";
          }}
        >
          {exportState === "saving" ? (
            <>
              <Loader2 size={13} className="animate-spin" aria-hidden="true" />
              <span>Saving</span>
            </>
          ) : exportState === "saved" ? (
            <>
              <Check size={13} strokeWidth={2.4} aria-hidden="true" />
              <span>{exportNote ? `Saved · ${exportNote}` : "Saved"}</span>
            </>
          ) : (
            <>
              <FileDown size={13} strokeWidth={2} aria-hidden="true" />
              <span>Save PDF</span>
            </>
          )}
        </button>
      </div>
    </footer>
  );
}