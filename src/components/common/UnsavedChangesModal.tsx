import { FilePenLine, FileText } from "lucide-react";
import { useEffect, useId, useRef } from "react";
import { useDialogStore } from "@/stores/dialogStore";

/**
 * Refined, theme-adaptive in-app confirmation modal for unsaved document changes.
 * Replaces jarring legacy Win32 message boxes across all 6 built-in themes and web preview.
 */
export function UnsavedChangesModal() {
  const active = useDialogStore((s) => s.activeUnsaved);
  const resolveChoice = useDialogStore((s) => s.resolveActiveUnsavedConfirm);

  const titleId = useId();
  const descId = useId();
  const discardRef = useRef<HTMLButtonElement | null>(null);
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const saveRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!active) return;

    // Focus the safe primary "Save" action cleanly on mount.
    const focusTimer = window.setTimeout(() => {
      saveRef.current?.focus();
    }, 0);

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        resolveChoice("cancel");
        return;
      }

      if (
        event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !event.shiftKey &&
        event.key.toLowerCase() === "d"
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
        resolveChoice("discard");
        return;
      }

      if (event.key === "Tab") {
        const order = [discardRef.current, cancelRef.current, saveRef.current].filter(
          (el): el is HTMLButtonElement => Boolean(el),
        );
        if (order.length === 0) return;
        const currentIdx = order.indexOf(document.activeElement as HTMLButtonElement);
        event.preventDefault();
        const delta = event.shiftKey ? -1 : 1;
        const nextIdx =
          currentIdx === -1 ? order.length - 1 : (currentIdx + delta + order.length) % order.length;
        order[nextIdx].focus();
      }
    };

    window.addEventListener("keydown", handleKeyDown, { capture: true });
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener("keydown", handleKeyDown, { capture: true });
    };
  }, [active, resolveChoice]);

  if (!active) {
    return null;
  }

  const showProgress = active.progress && active.progress.total > 1;

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={descId}
      data-testid="unsaved-changes-modal"
      onClick={() => resolveChoice("cancel")}
      className="taut-no-print fixed inset-0 z-[70] flex items-center justify-center bg-black/28 backdrop-blur-[2px]"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="taut-animate-modal relative flex w-[404px] max-w-[92vw] flex-col overflow-hidden rounded-2xl border"
        style={{
          backgroundColor: "var(--taut-bg)",
          borderColor: "var(--taut-border)",
          color: "var(--taut-text)",
          boxShadow: "var(--taut-shadow-modal)",
        }}
      >
        <div className="px-6 pt-6 pb-5">
          <div className="flex items-start gap-3.5">
            <div
              className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl"
              style={{
                backgroundColor: "color-mix(in srgb, var(--taut-accent) 12%, transparent)",
                color: "var(--taut-accent)",
              }}
            >
              <FilePenLine className="h-[18px] w-[18px]" />
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <h2 id={titleId} className="text-[15px] font-semibold leading-snug tracking-tight">
                  {active.title}
                </h2>
                {showProgress && active.progress && (
                  <span
                    data-testid="unsaved-dialog-progress"
                    className="shrink-0 rounded-full border px-2 py-0.5 font-mono text-[11px] tabular-nums"
                    style={{
                      borderColor: "var(--taut-border)",
                      backgroundColor: "var(--taut-bg-subtle)",
                      color: "var(--taut-text-muted)",
                    }}
                  >
                    {active.progress.current} / {active.progress.total}
                  </span>
                )}
              </div>

              {active.fileName && (
                <div
                  data-testid="unsaved-dialog-filename"
                  title={active.fileName}
                  className="mt-2.5 inline-flex max-w-full items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-medium"
                  style={{
                    borderColor: "var(--taut-border)",
                    backgroundColor: "var(--taut-bg-subtle)",
                    color: "var(--taut-text)",
                  }}
                >
                  <FileText className="h-3.5 w-3.5 shrink-0 opacity-65" />
                  <span className="truncate font-mono text-[12px]">{active.fileName}</span>
                </div>
              )}

              <p
                id={descId}
                className="mt-2.5 text-[13px] leading-relaxed"
                style={{ color: "var(--taut-text-muted)" }}
              >
                {active.detail ?? active.message}
              </p>
            </div>
          </div>
        </div>

        <div
          className="flex items-center justify-between gap-3 border-t px-6 py-3.5"
          style={{
            borderColor: "var(--taut-border)",
            backgroundColor: "var(--taut-bg-subtle)",
          }}
        >
          <button
            ref={discardRef}
            type="button"
            data-testid="unsaved-dialog-discard"
            onClick={() => resolveChoice("discard")}
            className="taut-btn-danger-soft cursor-pointer rounded-lg border px-3.5 py-1.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-500"
          >
            {active.discardLabel}
          </button>

          <div className="flex items-center gap-2">
            <button
              ref={cancelRef}
              type="button"
              data-testid="unsaved-dialog-cancel"
              onClick={() => resolveChoice("cancel")}
              style={{
                borderColor: "var(--taut-border)",
                backgroundColor: "var(--taut-bg)",
                color: "var(--taut-text)",
              }}
              className="cursor-pointer rounded-lg border px-3.5 py-1.5 text-xs font-medium transition-colors taut-hover focus-visible:outline-2 focus-visible:outline-offset-2"
            >
              {active.cancelLabel}
            </button>

            <button
              ref={saveRef}
              type="button"
              data-testid="unsaved-dialog-save"
              onClick={() => resolveChoice("save")}
              style={{
                backgroundColor: "var(--taut-accent)",
                color: "var(--taut-accent-fg, #ffffff)",
                outlineColor: "var(--taut-accent)",
              }}
              className="cursor-pointer rounded-lg px-4 py-1.5 text-xs font-medium transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2"
            >
              {active.saveLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
