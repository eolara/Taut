import { Copy, Minus, Square, X } from "lucide-react";
import { useI18n } from "@/i18n/useI18n";

export interface WindowControlsProps {
  isMac: boolean;
  isMaximized: boolean;
  onMinimize: () => void;
  onToggleMaximize: () => void;
  onClose: () => void;
}

export function WindowControls({
  isMac,
  isMaximized,
  onMinimize,
  onToggleMaximize,
  onClose,
}: WindowControlsProps) {
  const { t } = useI18n();

  if (isMac) {
    return null;
  }

  return (
    <div className="flex h-full shrink-0 items-center">
      <button
        type="button"
        aria-label={t("titlebar.minimize")}
        onClick={onMinimize}
        className="taut-hover flex h-full w-10 items-center justify-center opacity-75 transition-colors hover:opacity-100"
      >
        <Minus className="h-3.5 w-3.5" strokeWidth={1.5} />
      </button>
      <button
        type="button"
        aria-label={isMaximized ? t("titlebar.restore") : t("titlebar.maximize")}
        onClick={onToggleMaximize}
        className="taut-hover flex h-full w-10 items-center justify-center opacity-75 transition-colors hover:opacity-100"
      >
        {isMaximized ? (
          <Copy className="h-3 w-3" strokeWidth={1.5} />
        ) : (
          <Square className="h-3 w-3" strokeWidth={1.5} />
        )}
      </button>
      <button
        type="button"
        aria-label={t("titlebar.close")}
        onClick={onClose}
        className="flex h-full w-10 items-center justify-center opacity-80 transition-colors hover:bg-red-500 hover:text-white hover:opacity-100"
      >
        <X className="h-3.5 w-3.5" strokeWidth={1.5} />
      </button>
    </div>
  );
}
