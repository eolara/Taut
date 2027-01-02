import { AlertTriangle, RotateCcw } from "lucide-react";
import { useEffect, useState } from "react";
import {
  captureShortcutFromKeyboardEvent,
  findShortcutConflict,
  formatShortcut,
  formatShortcutTemplate,
  getDefaultShortcutTemplate,
  isShortcutCustomizable,
  SHORTCUT_GROUPS,
  SHORTCUT_LABEL_KEYS,
  type ShortcutId,
} from "@/constants/shortcuts";
import { useI18n } from "@/i18n/useI18n";
import { useEditorStore } from "@/stores/editorStore";
import { useSettingsStore } from "@/stores/settingsStore";

interface PendingConflict {
  targetId: ShortcutId;
  candidate: string;
  conflictId: ShortcutId;
}

const MODIFIER_KEYS = new Set(["Control", "Shift", "Alt", "Meta"]);

export function ShortcutsTab() {
  const platform = useEditorStore((s) => s.platform);
  const shortcutOverrides = useSettingsStore((s) => s.shortcutOverrides);
  const setShortcutOverride = useSettingsStore((s) => s.setShortcutOverride);
  const resetShortcutOverride = useSettingsStore((s) => s.resetShortcutOverride);
  const resetAllShortcuts = useSettingsStore((s) => s.resetAllShortcuts);
  const { t } = useI18n();
  const isMac = platform === "macos";

  const [recordingId, setRecordingId] = useState<ShortcutId | null>(null);
  const [invalidTargetId, setInvalidTargetId] = useState<ShortcutId | null>(null);
  const [conflict, setConflict] = useState<PendingConflict | null>(null);

  const customCount = Object.keys(shortcutOverrides).length;

  useEffect(() => {
    if (!recordingId && !conflict) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing) return;

      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        setRecordingId(null);
        setInvalidTargetId(null);
        setConflict(null);
        return;
      }

      if (!recordingId) return;

      // Absorb every keypress while recording so Tab / Enter / Space / Ctrl+... never
      // activates dialog buttons or background handlers.
      event.preventDefault();
      event.stopImmediatePropagation();

      if (MODIFIER_KEYS.has(event.key)) {
        return;
      }

      const captured = captureShortcutFromKeyboardEvent(event);
      if (!captured) {
        setInvalidTargetId(recordingId);
        return;
      }

      setInvalidTargetId(null);
      const conflictId = findShortcutConflict(recordingId, captured, isMac, shortcutOverrides);
      if (conflictId) {
        setConflict({ targetId: recordingId, candidate: captured, conflictId });
        setRecordingId(null);
        return;
      }

      void setShortcutOverride(recordingId, captured, { isMac });
      setRecordingId(null);
      setConflict(null);
    };

    window.addEventListener("keydown", handleKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", handleKeyDown, { capture: true });
  }, [conflict, isMac, recordingId, setShortcutOverride, shortcutOverrides]);

  const handleToggleRecord = (id: ShortcutId) => {
    setInvalidTargetId(null);
    setConflict(null);
    setRecordingId((prev) => (prev === id ? null : id));
  };

  const handleConfirmReplace = () => {
    if (!conflict || !isShortcutCustomizable(conflict.conflictId)) return;
    void setShortcutOverride(conflict.targetId, conflict.candidate, {
      isMac,
      replaceConflictId: conflict.conflictId,
    });
    setConflict(null);
    setRecordingId(null);
    setInvalidTargetId(null);
  };

  const handleResetItem = (id: ShortcutId) => {
    setInvalidTargetId(null);
    if (recordingId === id) setRecordingId(null);
    const defaultTemplate = getDefaultShortcutTemplate(id, isMac);
    const conflictId = findShortcutConflict(id, defaultTemplate, isMac, shortcutOverrides);
    if (conflictId) {
      setConflict({ targetId: id, candidate: defaultTemplate, conflictId });
      return;
    }
    if (conflict?.targetId === id) setConflict(null);
    void resetShortcutOverride(id);
  };

  const handleResetAll = () => {
    setRecordingId(null);
    setInvalidTargetId(null);
    setConflict(null);
    void resetAllShortcuts();
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11px]" style={{ color: "var(--taut-text-muted)" }}>
          {t("shortcuts.hint")}
        </p>
        <button
          type="button"
          data-testid="shortcuts-reset-all"
          disabled={customCount === 0}
          onClick={handleResetAll}
          className="taut-hover flex shrink-0 items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45"
          style={{ borderColor: "var(--taut-border)", color: "var(--taut-text)" }}
        >
          <RotateCcw className="h-3 w-3" />
          <span>{t("shortcuts.resetAll")}</span>
        </button>
      </div>

      {SHORTCUT_GROUPS.map((group) => (
        <div key={group.titleKey} className="space-y-1.5">
          <div className="text-xs font-semibold" style={{ color: "var(--taut-text-muted)" }}>
            {t(group.titleKey)}
          </div>
          <div className="divide-y rounded-md border" style={{ borderColor: "var(--taut-border)" }}>
            {group.items.map((item) => {
              const id = item.shortcutId;
              const customizable = isShortcutCustomizable(id);
              const isRecording = recordingId === id;
              const isOverridden = id in shortcutOverrides;
              const formatted = formatShortcut(id, isMac, shortcutOverrides);
              const rowConflict = conflict?.targetId === id ? conflict : null;
              const showInvalid = isRecording && invalidTargetId === id;

              return (
                <div key={item.labelKey} className="px-3 py-1.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 truncate">
                      <span className="truncate">{t(item.labelKey)}</span>
                      {isOverridden && (
                        <span
                          title={t("shortcuts.customized")}
                          className="h-1.5 w-1.5 shrink-0 rounded-full"
                          style={{ backgroundColor: "var(--taut-accent)" }}
                        />
                      )}
                    </span>

                    <div className="flex shrink-0 items-center gap-1">
                      {customizable && isOverridden && (
                        <button
                          type="button"
                          data-shortcut-reset={id}
                          aria-label={t("shortcuts.resetItem")}
                          title={t("shortcuts.resetItem")}
                          onClick={() => handleResetItem(id)}
                          style={{ color: "var(--taut-text-muted)" }}
                          className="taut-hover flex h-6 w-6 items-center justify-center rounded transition-colors"
                        >
                          <RotateCcw className="h-3 w-3" />
                        </button>
                      )}

                      {customizable ? (
                        <button
                          type="button"
                          data-shortcut-id={id}
                          aria-pressed={isRecording}
                          onClick={() => handleToggleRecord(id)}
                          className="min-w-[74px] rounded border px-2 py-0.5 text-center font-mono text-[11px] transition-colors"
                          style={
                            isRecording
                              ? {
                                  borderColor: "var(--taut-accent)",
                                  backgroundColor: "rgba(37, 99, 235, 0.1)",
                                  color: "var(--taut-accent)",
                                }
                              : isOverridden
                                ? {
                                    borderColor: "var(--taut-accent)",
                                    backgroundColor: "var(--taut-bg-subtle)",
                                    color: formatted
                                      ? "var(--taut-text)"
                                      : "var(--taut-text-muted)",
                                  }
                                : {
                                    backgroundColor: "var(--taut-bg-subtle)",
                                    borderColor: "var(--taut-border)",
                                    color: "var(--taut-text-muted)",
                                  }
                          }
                        >
                          {isRecording ? (
                            t("shortcuts.recording")
                          ) : formatted ? (
                            formatted
                          ) : (
                            <span className="font-sans italic opacity-75">
                              {t("shortcuts.unset")}
                            </span>
                          )}
                        </button>
                      ) : (
                        <kbd
                          title={t("shortcuts.systemReserved")}
                          className="min-w-[74px] rounded border px-2 py-0.5 text-center font-mono text-[11px] opacity-60"
                          style={{
                            backgroundColor: "var(--taut-bg-subtle)",
                            borderColor: "var(--taut-border)",
                            color: "var(--taut-text-muted)",
                          }}
                        >
                          {formatted}
                        </kbd>
                      )}
                    </div>
                  </div>

                  {showInvalid && (
                    <div
                      role="status"
                      className="mt-1.5 text-[11px]"
                      style={{ color: "var(--taut-text-muted)" }}
                    >
                      {t("shortcuts.invalidCombo")}
                    </div>
                  )}

                  {rowConflict && (
                    <div
                      role="alert"
                      data-testid="shortcut-conflict-banner"
                      style={{ color: "var(--taut-text)" }}
                      className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-[11px]"
                    >
                      <span className="flex items-center gap-1.5">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                        <span>
                          {isShortcutCustomizable(rowConflict.conflictId)
                            ? t("shortcuts.conflictPrompt", {
                                shortcut: formatShortcutTemplate(rowConflict.candidate, isMac),
                                action: t(SHORTCUT_LABEL_KEYS[rowConflict.conflictId]),
                              })
                            : t("shortcuts.conflictSystem", {
                                shortcut: formatShortcutTemplate(rowConflict.candidate, isMac),
                                action: t(SHORTCUT_LABEL_KEYS[rowConflict.conflictId]),
                              })}
                        </span>
                      </span>

                      <div className="flex items-center gap-1.5">
                        {isShortcutCustomizable(rowConflict.conflictId) && (
                          <button
                            type="button"
                            data-testid="shortcut-conflict-replace"
                            onClick={handleConfirmReplace}
                            className="taut-btn-warn rounded border px-2 py-0.5 font-medium transition-colors"
                          >
                            {t("shortcuts.replace")}
                          </button>
                        )}
                        <button
                          type="button"
                          data-testid="shortcut-conflict-cancel"
                          onClick={() => setConflict(null)}
                          style={{ borderColor: "var(--taut-border)" }}
                          className="taut-hover rounded border px-2 py-0.5 font-medium transition-colors"
                        >
                          {t("shortcuts.cancel")}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
