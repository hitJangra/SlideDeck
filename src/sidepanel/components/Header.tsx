import { FolderOpen, Moon, Settings2, Sun } from "lucide-react";
import { ThemeMode } from "../../core/utils/messages";

interface HeaderProps {
  theme: ThemeMode;
  folderName: string | null;
  hasOverrideFolder: boolean;
  settingsOpen: boolean;
  onPickFolder: () => void;
  onToggleTheme: () => void;
  onToggleSettings: () => void;
}

export function Header({
  theme,
  folderName,
  hasOverrideFolder,
  settingsOpen,
  onPickFolder,
  onToggleTheme,
  onToggleSettings,
}: HeaderProps) {
  return (
    <header
      className="flex h-11 shrink-0 items-center justify-between gap-2 border-b px-3"
      style={{
        backgroundColor: "var(--sd-surface)",
        borderColor: "var(--sd-border)",
      }}
    >
      <div className="flex min-w-0 items-center gap-2">
        <img
          src="/icons/logo-mark.png"
          alt=""
          width={20}
          height={20}
          className="h-5 w-5 shrink-0 rounded-[4px] border object-cover"
          style={{ borderColor: "var(--sd-border)" }}
          aria-hidden="true"
        />
        <span
          className="text-[13px] font-semibold tracking-[-0.01em]"
          style={{ color: "var(--sd-text)" }}
        >
          SlideDeck
        </span>
      </div>

      <div className="flex min-w-0 items-center gap-1">
        <button
          type="button"
          onClick={onPickFolder}
          title={hasOverrideFolder ? "Override folder" : "Default folder"}
          className="flex h-7 max-w-[116px] items-center gap-1.5 rounded border px-2 text-[11px] font-medium transition-colors"
          style={{
            backgroundColor: "var(--sd-canvas)",
            borderColor: hasOverrideFolder ? "var(--sd-accent)" : "var(--sd-border)",
            color: folderName ? "var(--sd-text)" : "var(--sd-muted)",
          }}
        >
          <FolderOpen size={12} strokeWidth={1.8} className="shrink-0" aria-hidden="true" />
          <span className="truncate">{folderName ?? "Folder"}</span>
        </button>

        <button
          type="button"
          onClick={onToggleTheme}
          title={theme === "espresso" ? "Warm parchment" : "Warm espresso"}
          aria-label="Toggle theme"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded border transition-colors"
          style={{
            backgroundColor: "transparent",
            borderColor: "transparent",
            color: "var(--sd-muted)",
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.backgroundColor = "var(--sd-hover)";
            e.currentTarget.style.color = "var(--sd-text)";
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.backgroundColor = "transparent";
            e.currentTarget.style.color = "var(--sd-muted)";
          }}
        >
          {theme === "espresso" ? <Sun size={14} strokeWidth={1.8} /> : <Moon size={14} strokeWidth={1.8} />}
        </button>

        <button
          type="button"
          onClick={onToggleSettings}
          title="Settings"
          aria-label="Settings"
          aria-expanded={settingsOpen}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded border transition-colors"
          style={{
            backgroundColor: settingsOpen ? "var(--sd-hover)" : "transparent",
            borderColor: settingsOpen ? "var(--sd-border)" : "transparent",
            color: settingsOpen ? "var(--sd-text)" : "var(--sd-muted)",
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.backgroundColor = "var(--sd-hover)";
            e.currentTarget.style.color = "var(--sd-text)";
          }}
          onMouseLeave={(e) => {
            if (!settingsOpen) {
              e.currentTarget.style.backgroundColor = "transparent";
              e.currentTarget.style.color = "var(--sd-muted)";
            }
          }}
        >
          <Settings2 size={14} strokeWidth={1.8} />
        </button>
      </div>
    </header>
  );
}
