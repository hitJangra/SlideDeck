import { X } from "lucide-react";
import { QualityPreset, UserSettings } from "../../core/utils/messages";

interface SettingsPopoverProps {
  open: boolean;
  settings: UserSettings;
  onChange: (patch: Partial<UserSettings>) => void;
  onClose: () => void;
}

export function SettingsPopover({ open, settings, onChange, onClose }: SettingsPopoverProps) {
  if (!open) return null;

  const presets: { id: QualityPreset; label: string }[] = [
    { id: "ultra", label: "Max" },
    { id: "compact", label: "Med" },
    { id: "balanced", label: "Low" },
    { id: "sharp", label: "Sharp" },
  ];

  return (
    <div
      role="dialog"
      aria-label="Settings"
      className="border-b px-3 py-2.5"
      style={{
        backgroundColor: "var(--sd-surface)",
        borderColor: "var(--sd-border)",
      }}
    >
      <div className="mb-2 flex items-center justify-between">
        <span className="text-[11px] font-semibold" style={{ color: "var(--sd-text)" }}>
          Settings
        </span>
        <button
          type="button"
          onClick={onClose}
          title="Close"
          aria-label="Close"
          className="flex h-5 w-5 items-center justify-center rounded"
          style={{ color: "var(--sd-muted)" }}
        >
          <X size={12} strokeWidth={2} />
        </button>
      </div>

      <div className="grid grid-cols-[72px_1fr] items-center gap-x-2 gap-y-2 text-[11px]">
        {/* Compression preset */}
        <span style={{ color: "var(--sd-muted)" }}>Compress</span>
        <div
          className="flex h-6 rounded border p-0.5"
          style={{
            backgroundColor: "var(--sd-canvas)",
            borderColor: "var(--sd-border)",
          }}
        >
          {presets.map((p) => {
            const active = settings.qualityPreset === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => onChange({ qualityPreset: p.id })}
                className="flex-1 rounded-[2px] text-[10px] font-medium"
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

        {/* Fast-Scan coarse step */}
        <span style={{ color: "var(--sd-muted)" }}>Step</span>
        <div className="flex items-center gap-2">
          <input
            type="range"
            min={5}
            max={60}
            step={5}
            value={settings.scanStepSec}
            onChange={(e) => onChange({ scanStepSec: Number(e.target.value) })}
            className="h-1 flex-1 cursor-pointer"
            style={{ accentColor: "var(--sd-accent)" }}
            aria-label="Scan step seconds"
          />
          <span className="sd-mono w-7 text-right text-[10px]" style={{ color: "var(--sd-text)" }}>
            {settings.scanStepSec}s
          </span>
        </div>

        {/* Flip threshold */}
        <span style={{ color: "var(--sd-muted)" }}>Flip</span>
        <div className="flex items-center gap-2">
          <input
            type="range"
            min={20}
            max={60}
            step={5}
            value={Math.round(settings.flipThreshold * 100)}
            onChange={(e) => onChange({ flipThreshold: Number(e.target.value) / 100 })}
            className="h-1 flex-1 cursor-pointer"
            style={{ accentColor: "var(--sd-accent)" }}
            aria-label="Flip threshold percent"
          />
          <span className="sd-mono w-7 text-right text-[10px]" style={{ color: "var(--sd-text)" }}>
            {Math.round(settings.flipThreshold * 100)}%
          </span>
        </div>
      </div>
    </div>
  );
}