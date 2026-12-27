import { formatBytes, formatTimestamp } from "../../core/utils/filename";
import { CaptureRunState } from "../hooks/useSlideDeck";

interface ProgressStripProps {
  captureState: CaptureRunState;
  slideCount: number;
  currentTimeSec: number;
  durationSec: number;
  totalBytes: number;
}

export function ProgressStrip({
  captureState,
  slideCount,
  currentTimeSec,
  durationSec,
  totalBytes,
}: ProgressStripProps) {
  if (captureState === "idle") return null;

  const pct =
    durationSec > 0 ? Math.max(2, Math.min(100, (currentTimeSec / durationSec) * 100)) : 0;

  return (
    <div
      className="shrink-0 border-b px-3 py-1.5"
      style={{
        backgroundColor: "var(--sd-surface)",
        borderColor: "var(--sd-border)",
      }}
    >
      <div className="mb-1 flex items-center justify-between gap-2 text-[11px]">
        <div className="flex min-w-0 items-center gap-1.5">
          <span
            className={`inline-block h-1.5 w-1.5 shrink-0 rounded-full ${
              captureState === "paused" ? "" : "sd-pulse-dot"
            }`}
            style={{ backgroundColor: "var(--sd-dot)" }}
            aria-hidden="true"
          />
          <span className="sd-mono truncate" style={{ color: "var(--sd-text)" }}>
            {slideCount} slides · {formatTimestamp(currentTimeSec)} / {formatTimestamp(durationSec)} ·{" "}
            {formatBytes(totalBytes)}
          </span>
        </div>
      </div>

      <div
        className="h-[3px] w-full overflow-hidden rounded-full"
        style={{ backgroundColor: "var(--sd-hover)" }}
      >
        <div
          className="h-full transition-[width] duration-300 ease-out"
          style={{
            width: `${pct}%`,
            backgroundColor: "var(--sd-accent)",
          }}
        />
      </div>
    </div>
  );
}
