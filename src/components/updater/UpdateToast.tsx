import { ArrowRight, ArrowUpCircle, X } from "lucide-react";
import { useI18n } from "@/i18n/useI18n";
import { remindLaterUpdate, skipCurrentAvailableUpdate } from "@/services/updater-actions";
import { useSettingsStore } from "@/stores/settingsStore";
import { shouldShowUpdateToast, useUpdaterStore } from "@/stores/updaterStore";

/**
 * Non-blocking bottom-right floating card shown when a background update check discovers
 * a newer stable release. Never steals editor focus or interrupts writing.
 */
export function UpdateToast() {
  const status = useUpdaterStore((s) => s.status);
  const currentVersion = useUpdaterStore((s) => s.currentVersion);
  const availableVersion = useUpdaterStore((s) => s.availableVersion);
  const modalOpen = useUpdaterStore((s) => s.modalOpen);
  const dismissedVersion = useUpdaterStore((s) => s.dismissedVersion);
  const toastDismissedVersion = useUpdaterStore((s) => s.toastDismissedVersion);
  const openModal = useUpdaterStore((s) => s.openModal);
  const skippedUpdateVersion = useSettingsStore((s) => s.skippedUpdateVersion);

  const { t } = useI18n();

  if (
    !shouldShowUpdateToast({
      status,
      availableVersion,
      modalOpen,
      dismissedVersion,
      toastDismissedVersion,
      skippedUpdateVersion,
    }) ||
    !availableVersion
  ) {
    return null;
  }

  return (
    <aside
      role="status"
      aria-live="polite"
      aria-label={t("settings.updateAvailableTitle", { version: availableVersion })}
      data-testid="update-toast"
      className="taut-no-print taut-animate-toast fixed right-4 bottom-9 z-40 w-[328px] max-w-[calc(100vw-2rem)] rounded-xl border p-3.5"
      style={{
        backgroundColor: "var(--taut-bg)",
        borderColor: "var(--taut-border)",
        color: "var(--taut-text)",
        boxShadow: "var(--taut-shadow-modal)",
      }}
    >
      <div className="flex items-start gap-2.5">
        <div
          className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg"
          style={{
            backgroundColor: "color-mix(in srgb, var(--taut-accent) 12%, transparent)",
            color: "var(--taut-accent)",
          }}
        >
          <ArrowUpCircle className="h-4 w-4" />
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <p className="truncate text-[13px] font-semibold leading-snug">
              {t("settings.updateAvailableTitle", { version: availableVersion })}
            </p>
            <button
              type="button"
              data-testid="update-toast-close"
              aria-label={t("updater.dismissToast")}
              onClick={remindLaterUpdate}
              className="-mt-0.5 -mr-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-md transition-colors taut-hover"
              style={{ color: "var(--taut-text-muted)" }}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div
            className="mt-0.5 inline-flex items-center gap-1.5 text-[11px]"
            style={{ color: "var(--taut-text-muted)" }}
          >
            <span>v{currentVersion}</span>
            <ArrowRight className="h-2.5 w-2.5 opacity-60" />
            <span className="font-medium" style={{ color: "var(--taut-accent)" }}>
              v{availableVersion}
            </span>
          </div>

          <p className="mt-1.5 text-xs leading-relaxed" style={{ color: "var(--taut-text-muted)" }}>
            {t("updater.toastDesc")}
          </p>
        </div>
      </div>

      <div className="mt-3 flex items-center justify-between gap-2 pt-0.5">
        <button
          type="button"
          data-testid="update-toast-skip"
          onClick={() => void skipCurrentAvailableUpdate()}
          style={{ color: "var(--taut-text-muted)" }}
          className="rounded-md px-2 py-1 text-xs font-medium transition-colors taut-hover"
        >
          {t("updater.skipShort")}
        </button>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            data-testid="update-toast-later"
            onClick={remindLaterUpdate}
            style={{
              borderColor: "var(--taut-border)",
              backgroundColor: "var(--taut-bg-subtle)",
              color: "var(--taut-text)",
            }}
            className="rounded-md border px-2.5 py-1 text-xs font-medium transition-colors taut-hover"
          >
            {t("updater.remindLater")}
          </button>
          <button
            type="button"
            data-testid="update-toast-view"
            onClick={openModal}
            style={{
              backgroundColor: "var(--taut-accent)",
              color: "var(--taut-accent-fg, #ffffff)",
            }}
            className="rounded-md px-2.5 py-1 text-xs font-medium transition-opacity hover:opacity-90"
          >
            {t("updater.viewDetails")}
          </button>
        </div>
      </div>
    </aside>
  );
}
