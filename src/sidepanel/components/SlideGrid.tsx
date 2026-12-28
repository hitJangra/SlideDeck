import { ChevronLeft, ChevronRight, Clapperboard, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { applyFilterToRgba, FilterMode } from "../../core/cv";
import { formatTimestamp } from "../../core/utils/filename";
import { UiSlide } from "../hooks/useSlideDeck";

interface SlideGridProps {
  hasVideo: boolean;
  slides: UiSlide[];
  filter: FilterMode;
  ghostErase: boolean;
  onDelete: (id: string) => void;
  onMove: (fromIndex: number, toIndex: number) => void;
}

const PREVIEW_MAX_WIDTH = 400;

function SlideCard({
  slide,
  index,
  total,
  filter,
  ghostErase,
  isDragTarget,
  onDelete,
  onMove,
  onDragStart,
  onDragEnter,
  onDrop,
  onDragEnd,
}: {
  slide: UiSlide;
  index: number;
  total: number;
  filter: FilterMode;
  ghostErase: boolean;
  isDragTarget: boolean;
  onDelete: (id: string) => void;
  onMove: (fromIndex: number, toIndex: number) => void;
  onDragStart: (idx: number) => void;
  onDragEnter: (idx: number) => void;
  onDrop: (idx: number) => void;
  onDragEnd: () => void;
}) {
  const [loaded, setLoaded] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const src = ghostErase ? slide.medianThumbUrl : slide.thumbUrl;
  const sourceBlob = ghostErase ? slide.record.medianBlob : slide.record.bestBlob;

  // Live WYSIWYG canvas preview using the exact CV filter pipeline (Paper / Gray)
  useEffect(() => {
    if (filter === "original") return;
    let cancelled = false;
    setLoaded(false);

    void (async () => {
      try {
        const bmp = await createImageBitmap(sourceBlob);
        try {
          if (cancelled) return;
          const canvas = canvasRef.current;
          if (!canvas) return;
          const scale = bmp.width > PREVIEW_MAX_WIDTH ? PREVIEW_MAX_WIDTH / bmp.width : 1;
          const w = Math.max(1, Math.round(bmp.width * scale));
          const h = Math.max(1, Math.round(bmp.height * scale));
          canvas.width = w;
          canvas.height = h;

          const ctx = canvas.getContext("2d", { willReadFrequently: true });
          if (!ctx) return;
          ctx.drawImage(bmp, 0, 0, w, h);
          const img = ctx.getImageData(0, 0, w, h);
          const filtered = applyFilterToRgba(img.data, filter);
          ctx.putImageData(new ImageData(new Uint8ClampedArray(filtered), w, h), 0, 0);
          if (!cancelled) setLoaded(true);
        } finally {
          bmp.close();
        }
      } catch {
        if (!cancelled) setLoaded(true);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [filter, sourceBlob]);

  return (
    <article
      draggable
      onDragStart={() => onDragStart(index)}
      onDragEnter={(e) => {
        e.preventDefault();
        onDragEnter(index);
      }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        onDrop(index);
      }}
      onDragEnd={onDragEnd}
      className="group relative overflow-hidden rounded border transition-colors"
      style={{
        backgroundColor: "var(--sd-surface)",
        borderColor: isDragTarget ? "var(--sd-accent)" : "var(--sd-border)",
      }}
    >
      <div className="relative aspect-video w-full overflow-hidden">
        {!loaded ? <div className="sd-skeleton absolute inset-0" aria-hidden="true" /> : null}
        {filter === "original" ? (
          <img
            src={src}
            alt={formatTimestamp(slide.timestampSec)}
            loading="lazy"
            onLoad={() => setLoaded(true)}
            className={`h-full w-full object-cover transition-opacity duration-200 ${
              loaded ? "opacity-100" : "opacity-0"
            }`}
          />
        ) : (
          <canvas
            ref={canvasRef}
            aria-label={formatTimestamp(slide.timestampSec)}
            className={`h-full w-full object-cover transition-opacity duration-200 ${
              loaded ? "opacity-100" : "opacity-0"
            }`}
          />
        )}

        {/* Corner timestamp pill */}
        <span
          className="sd-mono pointer-events-none absolute bottom-1.5 right-1.5 rounded px-1.5 py-0.5 text-[10px] font-medium"
          style={{
            backgroundColor: "var(--sd-pill-bg)",
            color: "#eae0d5",
          }}
        >
          {formatTimestamp(slide.timestampSec)}
        </span>

        {/* Hover / focus controls: reorder & delete */}
        <div className="absolute right-1.5 top-1.5 flex items-center gap-1 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
          {index > 0 ? (
            <button
              type="button"
              onClick={() => onMove(index, index - 1)}
              title="Move left"
              aria-label="Move left"
              className="flex h-6 w-6 items-center justify-center rounded border"
              style={{
                backgroundColor: "var(--sd-pill-bg)",
                borderColor: "var(--sd-border)",
                color: "#eae0d5",
              }}
            >
              <ChevronLeft size={12} strokeWidth={2} />
            </button>
          ) : null}
          {index < total - 1 ? (
            <button
              type="button"
              onClick={() => onMove(index, index + 1)}
              title="Move right"
              aria-label="Move right"
              className="flex h-6 w-6 items-center justify-center rounded border"
              style={{
                backgroundColor: "var(--sd-pill-bg)",
                borderColor: "var(--sd-border)",
                color: "#eae0d5",
              }}
            >
              <ChevronRight size={12} strokeWidth={2} />
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => onDelete(slide.id)}
            title="Delete slide"
            aria-label="Delete slide"
            className="flex h-6 w-6 items-center justify-center rounded border"
            style={{
              backgroundColor: "var(--sd-danger)",
              borderColor: "var(--sd-danger)",
              color: "#eae0d5",
            }}
          >
            <Trash2 size={11} strokeWidth={2} />
          </button>
        </div>
      </div>
    </article>
  );
}

export function SlideGrid({
  hasVideo,
  slides,
  filter,
  ghostErase,
  onDelete,
  onMove,
}: SlideGridProps) {
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);

  if (!hasVideo && slides.length === 0) {
    return (
      <main className="flex flex-1 flex-col items-center justify-center gap-2.5 px-4 text-center">
        <Clapperboard
          size={24}
          strokeWidth={1.6}
          style={{ color: "var(--sd-muted)" }}
          aria-hidden="true"
        />
        <span className="text-[12px] font-medium" style={{ color: "var(--sd-muted)" }}>
          Open a YouTube lecture
        </span>
      </main>
    );
  }

  if (slides.length === 0) {
    return (
      <main className="flex flex-1 flex-col items-center justify-center gap-2.5 px-4 text-center">
        <Clapperboard
          size={22}
          strokeWidth={1.6}
          style={{ color: "var(--sd-muted)" }}
          aria-hidden="true"
        />
        <span className="text-[12px] font-medium" style={{ color: "var(--sd-muted)" }}>
          No slides yet
        </span>
      </main>
    );
  }

  return (
    <main className="flex-1 overflow-y-auto px-3 py-2.5">
      <div className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2">
        {slides.map((slide, idx) => (
          <SlideCard
            key={slide.id}
            slide={slide}
            index={idx}
            total={slides.length}
            filter={filter}
            ghostErase={ghostErase}
            isDragTarget={dragIndex !== null && overIndex === idx && dragIndex !== idx}
            onDelete={onDelete}
            onMove={onMove}
            onDragStart={(i) => setDragIndex(i)}
            onDragEnter={(i) => setOverIndex(i)}
            onDrop={(i) => {
              if (dragIndex !== null && dragIndex !== i) {
                onMove(dragIndex, i);
              }
              setDragIndex(null);
              setOverIndex(null);
            }}
            onDragEnd={() => {
              setDragIndex(null);
              setOverIndex(null);
            }}
          />
        ))}
      </div>
    </main>
  );
}