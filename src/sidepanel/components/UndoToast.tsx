import { Undo2 } from "lucide-react";
import { UndoEntry } from "../hooks/useSlideDeck";

interface UndoToastProps {
  entry: UndoEntry | null;
  onUndo: () => void;
}

export function UndoToast({ entry, onUndo }: UndoToastProps) {
  if (!entry) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="mx-3 mb-2 flex shrink-0 items-center justify-between rounded border px-2.5 py-1.5 text-[11px]"
      style={{
        backgroundColor: "var(--sd-surface)",
        borderColor: "var(--sd-border)",
        color: "var(--sd-text)",
      }}
    >
      <span>{entry.label}</span>
      <button
        type="button"
        onClick={onUndo}
        className="flex items-center gap-1 font-semibold"
        style={{ color: "var(--sd-accent)" }}
      >
        <Undo2 size={12} strokeWidth={2} aria-hidden="true" />
        <span>Undo</span>
      </button>
    </div>
  );
}
