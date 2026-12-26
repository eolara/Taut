import { RotateCcw, X, ZoomIn, ZoomOut } from "lucide-react";
import { useEffect, useState } from "react";
import { useI18n } from "@/i18n/useI18n";

export interface LightboxImageTarget {
  src: string;
  alt: string;
}

export interface ImageLightboxModalProps {
  image: LightboxImageTarget | null;
  onClose: () => void;
}

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 4;
const ZOOM_STEP = 0.25;

/**
 * Fullscreen lightbox for inspecting document images at full resolution with zoom controls.
 */
export function ImageLightboxModal({ image, onClose }: ImageLightboxModalProps) {
  const { t } = useI18n();
  const [zoom, setZoom] = useState(1);

  useEffect(() => {
    setZoom(1);
  }, [image?.src]);

  useEffect(() => {
    if (!image) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        onClose();
      } else if (event.key === "+" || event.key === "=") {
        event.preventDefault();
        setZoom((z) => Math.min(MAX_ZOOM, Math.round((z + ZOOM_STEP) * 100) / 100));
      } else if (event.key === "-") {
        event.preventDefault();
        setZoom((z) => Math.max(MIN_ZOOM, Math.round((z - ZOOM_STEP) * 100) / 100));
      } else if (event.key === "0") {
        event.preventDefault();
        setZoom(1);
      }
    };
    window.addEventListener("keydown", handleKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", handleKeyDown, { capture: true });
  }, [image, onClose]);

  if (!image) {
    return null;
  }

  const handleWheel = (event: React.WheelEvent) => {
    event.preventDefault();
    const delta = event.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP;
    setZoom((z) => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round((z + delta) * 100) / 100)));
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("image.lightboxAria")}
      data-taut-image-lightbox="true"
      onClick={onClose}
      onWheel={handleWheel}
      className="taut-no-print fixed inset-0 z-[70] flex flex-col items-center justify-center bg-black/82 backdrop-blur-xs"
    >
      {/* Top control bar */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="fixed top-4 right-4 z-10 flex items-center gap-1 rounded-lg border border-white/15 bg-black/60 px-2 py-1 text-xs text-white/90 shadow-lg backdrop-blur-md"
      >
        <button
          type="button"
          aria-label={t("image.zoomOut")}
          title={t("image.zoomOut")}
          onClick={() =>
            setZoom((z) => Math.max(MIN_ZOOM, Math.round((z - ZOOM_STEP) * 100) / 100))
          }
          className="flex h-7 w-7 items-center justify-center rounded hover:bg-white/15"
        >
          <ZoomOut className="h-3.5 w-3.5" />
        </button>

        <span className="min-w-11 text-center font-mono text-[11px]">
          {Math.round(zoom * 100)}%
        </span>

        <button
          type="button"
          aria-label={t("image.zoomIn")}
          title={t("image.zoomIn")}
          onClick={() =>
            setZoom((z) => Math.min(MAX_ZOOM, Math.round((z + ZOOM_STEP) * 100) / 100))
          }
          className="flex h-7 w-7 items-center justify-center rounded hover:bg-white/15"
        >
          <ZoomIn className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          aria-label={t("image.zoomReset")}
          title={t("image.zoomReset")}
          onClick={() => setZoom(1)}
          className="flex h-7 w-7 items-center justify-center rounded hover:bg-white/15"
        >
          <RotateCcw className="h-3.5 w-3.5" />
        </button>

        <div className="mx-1 h-4 w-px bg-white/20" />

        <button
          type="button"
          aria-label={t("settings.close")}
          title={t("settings.close")}
          onClick={onClose}
          className="flex h-7 w-7 items-center justify-center rounded hover:bg-white/15"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Image viewport */}
      <div className="flex max-h-[85vh] max-w-[92vw] items-center justify-center overflow-auto p-4">
        <img
          src={image.src}
          alt={image.alt}
          onClick={(e) => e.stopPropagation()}
          style={{
            transform: `scale(${zoom})`,
            transformOrigin: "center center",
          }}
          className="max-h-[80vh] max-w-[88vw] rounded-md object-contain shadow-2xl transition-transform duration-100"
        />
      </div>

      {image.alt && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="mt-2 max-w-[80vw] truncate rounded-full bg-black/60 px-3 py-1 text-xs text-white/85"
        >
          {image.alt}
        </div>
      )}
    </div>
  );
}
