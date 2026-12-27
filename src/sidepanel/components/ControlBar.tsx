import { History, Pause, Play, Radio, ScanLine, Square } from "lucide-react";
import { CaptureMode } from "../../core/utils/messages";
import { CaptureRunState } from "../hooks/useSlideDeck";

interface ControlBarProps {
  mode: CaptureMode;
  captureState: CaptureRunState;
  hasVideo: boolean;
  onModeChange: (mode: CaptureMode) => void;
  onStartStop: () => void;
  onPauseResume: () => void;
  onGrabPrev: () => void;
}

export function ControlBar({
  mode,
  captureState,
  hasVideo,
  onModeChange,
  onStartStop,
  onPauseResume,
  onGrabPrev,
}: ControlBarProps) {
  const isRunning = captureState !== "idle";
  const isScanning =
    captureState === "scanning" ||
    captureState === "paused" ||
    captureState === "buffering" ||
    captureState === "narrowing";

  return (
    <section
      className="flex shrink-0 items-center gap-1.5 border-b px-3 py-2"
      style={{
        backgroundColor: "var(--sd-canvas)",
        borderColor: "var(--sd-border)",
      }}
    >
      {/* Segmented mode toggle: Auto | Scan */}
      <div
        role="group"
        aria-label="Capture mode"
        className="flex h-8 shrink-0 rounded border p-0.5"
        style={{
          backgroundColor: "var(--sd-surface)",
          borderColor: "var(--sd-border)",
        }}
      >
        {(["auto", "scan"] as const).map((item) => {
          const active = mode === item;
          return (
            <button
              key={item}
              type="button"
              disabled={isRunning}
              onClick={() => onModeChange(item)}
              className="flex h-full items-center gap-1 rounded-[3px] px-2 text-[11px] font-medium transition-colors disabled:opacity-50"
              style={{
                backgroundColor: active ? "var(--sd-hover)" : "transparent",
                color: active ? "var(--sd-text)" : "var(--sd-muted)",
              }}
              title={item === "auto" ? "Auto capture" : "Fast scan"}
            >
              {item === "auto" ? (
                <Radio size={11} strokeWidth={1.9} aria-hidden="true" />
              ) : (
                <ScanLine size={11} strokeWidth={1.9} aria-hidden="true" />
              )}
              <span>{item === "auto" ? "Auto" : "Scan"}</span>
            </button>
          );
        })}
      </div>

      {/* Primary Start / Stop */}
      <button
        type="button"
        disabled={!hasVideo}
        onClick={onStartStop}
        className="flex h-8 min-w-0 flex-1 items-center justify-center gap-1.5 rounded px-2.5 text-[12px] font-semibold transition-colors disabled:opacity-60"
        style={{
          backgroundColor: isRunning ? "var(--sd-danger)" : "var(--sd-accent)",
          color: "var(--sd-accent-text)",
        }}
        onMouseEnter={(e) => {
          if (!hasVideo) return;
          if (!isRunning) {
            e.currentTarget.style.backgroundColor = "var(--sd-accent-hover)";
          }
        }}
        onMouseLeave={(e) => {
          e.currentTarget.style.backgroundColor = isRunning ? "var(--sd-danger)" : "var(--sd-accent)";
        }}
        title={isRunning ? "Stop capture" : "Start capture"}
      >
        {isRunning ? (
          <>
            <Square size={11} fill="currentColor" strokeWidth={0} aria-hidden="true" />
            <span>Stop</span>
          </>
        ) : (
          <>
            <Play size={11} fill="currentColor" strokeWidth={0} aria-hidden="true" />
            <span>Start</span>
          </>
        )}
      </button>

      {/* Pause / Resume appears inline only during Scan */}
      {isScanning ? (
        <button
          type="button"
          onClick={onPauseResume}
          title={captureState === "paused" ? "Resume scan" : "Pause scan"}
          aria-label={captureState === "paused" ? "Resume" : "Pause"}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded border transition-colors"
          style={{
            backgroundColor: "var(--sd-surface)",
            borderColor: "var(--sd-border)",
            color: "var(--sd-text)",
          }}
        >
          {captureState === "paused" ? (
            <Play size={12} strokeWidth={2} />
          ) : (
            <Pause size={12} strokeWidth={2} />
          )}
        </button>
      ) : null}

      {/* Time Machine: Grab Prev */}
      <button
        type="button"
        disabled={!hasVideo}
        onClick={onGrabPrev}
        title="Grab previous frame"
        className="flex h-8 shrink-0 items-center gap-1 rounded border px-2 text-[11px] font-medium transition-colors disabled:opacity-45"
        style={{
          backgroundColor: "var(--sd-surface)",
          borderColor: "var(--sd-border)",
          color: "var(--sd-text)",
        }}
        onMouseEnter={(e) => {
          if (hasVideo) e.currentTarget.style.backgroundColor = "var(--sd-hover)";
        }}
        onMouseLeave={(e) => {
          e.currentTarget.style.backgroundColor = "var(--sd-surface)";
        }}
      >
        <History size={12} strokeWidth={1.8} aria-hidden="true" />
        <span>Grab Prev</span>
      </button>
    </section>
  );
}
