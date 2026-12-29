import { RotateCcw, X, ZoomIn, ZoomOut } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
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
  const dialogRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setZoom(1);
  }, [image?.src]);

  // Synchronously move focus out of ProseMirror into the modal dialog on open and restore on close,
  // preventing zoom/navigation keys from leaking into the underlying editor document.
  useLayoutEffect(() => {
    if (!image) return;
    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialogRef.current?.focus({ preventScroll: true });
    return () => {
      if (previousFocus && previousFocus.isConnected) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, [image]);

  useEffect(() => {
    if (!image) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        onClose();
        return;
      }
      if (event.key === "+" || event.key === "=") {
        event.preventDefault();
        event.stopImmediatePropagation();
        setZoom((z) => Math.min(MAX_ZOOM, Math.round((z + ZOOM_STEP) * 100) / 100));
        return;
      }
      if (event.key === "-") {
        event.preventDefault();
        event.stopImmediatePropagation();
        setZoom((z) => Math.max(MIN_ZOOM, Math.round((z - ZOOM_STEP) * 100) / 100));
        return;
      }
      if (event.key === "0") {
        event.preventDefault();
        event.stopImmediatePropagation();
        setZoom(1);
        return;
      }
      // Allow keyboard activation of focused toolbar buttons inside the lightbox.
      if (
        (event.key === "Enter" || event.key === " ") &&
        event.target instanceof HTMLElement &&
        dialogRef.current?.contains(event.target) &&
        Boolean(event.target.closest("button"))
      ) {
        return;
      }
      // Keep keyboard focus trapped away from the background editor while Lightbox is open.
      if (event.key !== "Tab") {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    };
    window.addEventListener("keydown", handleKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", handleKeyDown, { capture: true });
  }, [image, onClose]);

  useEffect(() => {
    const dialogEl = dialogRef.current;
    if (!image || !dialogEl) return;
    const handleWheel = (event: WheelEvent) => {
      event.preventDefault();
      const delta = event.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP;
      setZoom((z) => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round((z + delta) * 100) / 100)));
    };
    dialogEl.addEventListener("wheel", handleWheel, { passive: false });
    return () => dialogEl.removeEventListener("wheel", handleWheel);
  }, [image]);

  if (!image) {
    return null;
  }

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label={t("image.lightboxAria")}
      data-taut-image-lightbox="true"
      onClick={onClose}
      className="taut-no-print fixed inset-0 z-[70] flex flex-col items-center justify-center bg-black/82 outline-none backdrop-blur-xs"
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
      <div className="flex h-[85vh] w-[92vw] items-center justify-center overflow-auto p-4">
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
