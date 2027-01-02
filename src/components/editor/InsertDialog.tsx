import { X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useI18n } from "@/i18n/useI18n";
import type { EditorCommandPayload } from "./editor-commands";

export type InsertDialogKind = "table" | "link" | "image";

export interface InsertDialogProps {
  kind: InsertDialogKind | null;
  initialText?: string;
  onCancel: () => void;
  onConfirm: (kind: InsertDialogKind, payload: EditorCommandPayload) => void;
}

export function InsertDialog({ kind, initialText = "", onCancel, onConfirm }: InsertDialogProps) {
  const { t } = useI18n();
  const [rows, setRows] = useState(3);
  const [cols, setCols] = useState(3);
  const [hoverGrid, setHoverGrid] = useState<{ r: number; c: number } | null>(null);
  const [linkText, setLinkText] = useState("");
  const [linkUrl, setLinkUrl] = useState("https://");
  const [imageSrc, setImageSrc] = useState("");
  const [imageAlt, setImageAlt] = useState("");
  const firstInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!kind) return;
    if (kind === "table") {
      setRows(3);
      setCols(3);
      setHoverGrid(null);
    } else if (kind === "link") {
      setLinkText(initialText);
      setLinkUrl("https://");
    } else if (kind === "image") {
      setImageSrc("");
      setImageAlt(initialText);
    }
  }, [initialText, kind]);

  useLayoutEffect(() => {
    if (!kind) return;
    firstInputRef.current?.focus();
    firstInputRef.current?.select();
  }, [kind]);

  useLayoutEffect(() => {
    if (!kind) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        onCancel();
      }
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", onKeyDown, { capture: true });
  }, [kind, onCancel]);

  if (!kind) {
    return null;
  }

  const title =
    kind === "table"
      ? t("insert.tableTitle")
      : kind === "link"
        ? t("insert.linkTitle")
        : t("insert.imageTitle");

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (kind === "table") {
      onConfirm("table", {
        rows: Math.max(2, Math.min(20, Number(rows) || 3)),
        cols: Math.max(1, Math.min(12, Number(cols) || 3)),
      });
    } else if (kind === "link") {
      if (!linkUrl.trim()) return;
      onConfirm("link", { href: linkUrl.trim(), text: linkText.trim() });
    } else if (kind === "image") {
      if (!imageSrc.trim()) return;
      onConfirm("image", { src: imageSrc.trim(), alt: imageAlt.trim() });
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onCancel}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/25 backdrop-blur-[1px]"
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="taut-animate-modal w-[380px] max-w-[92vw] overflow-hidden rounded-xl border"
        style={{
          backgroundColor: "var(--taut-bg)",
          borderColor: "var(--taut-border)",
          color: "var(--taut-text)",
          boxShadow: "var(--taut-shadow-modal)",
        }}
      >
        <div
          className="flex h-10 items-center justify-between border-b px-4"
          style={{ borderColor: "var(--taut-border)" }}
        >
          <span className="text-xs font-semibold">{title}</span>
          <button
            type="button"
            aria-label={t("settings.close")}
            onClick={onCancel}
            className="flex h-6 w-6 items-center justify-center rounded taut-hover"
            style={{ color: "var(--taut-text-muted)" }}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="space-y-3 p-4 text-xs">
          {kind === "table" && (
            <div className="space-y-3">
              {/* Typora-style interactive visual table size picker (up to 6x8 via hover, larger via inputs below) */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span style={{ color: "var(--taut-text-muted)" }}>
                    {t("insert.tableGridHint")}
                  </span>
                  <span className="font-mono font-medium" style={{ color: "var(--taut-accent)" }}>
                    {hoverGrid
                      ? `${Math.max(2, hoverGrid.r)} × ${hoverGrid.c}`
                      : `${rows} × ${cols}`}
                  </span>
                </div>
                <div
                  data-testid="table-size-grid"
                  onMouseLeave={() => setHoverGrid(null)}
                  className="grid grid-cols-8 gap-1 rounded-lg border p-2"
                  style={{
                    backgroundColor: "var(--taut-bg-subtle)",
                    borderColor: "var(--taut-border)",
                  }}
                >
                  {Array.from({ length: 6 }, (_, rIdx) =>
                    Array.from({ length: 8 }, (__, cIdx) => {
                      const r = rIdx + 1;
                      const c = cIdx + 1;
                      const activeR = hoverGrid ? Math.max(2, hoverGrid.r) : rows;
                      const activeC = hoverGrid ? hoverGrid.c : cols;
                      const selected = r <= activeR && c <= activeC;
                      return (
                        <button
                          key={`${r}-${c}`}
                          type="button"
                          data-grid-cell={`${r}x${c}`}
                          aria-label={`${Math.max(2, r)} × ${c}`}
                          onMouseEnter={() => setHoverGrid({ r, c })}
                          onFocus={() => setHoverGrid({ r, c })}
                          onClick={() =>
                            onConfirm("table", {
                              rows: Math.max(2, r),
                              cols: c,
                            })
                          }
                          style={{
                            borderColor: selected ? "var(--taut-accent)" : "var(--taut-border)",
                            backgroundColor: selected
                              ? "color-mix(in srgb, var(--taut-accent) 22%, transparent)"
                              : "var(--taut-bg)",
                          }}
                          className="h-5 w-full rounded-[3px] border transition-colors"
                        />
                      );
                    }),
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="block opacity-75">{t("insert.rows")}</span>
                  <input
                    ref={firstInputRef}
                    type="number"
                    min={2}
                    max={20}
                    value={rows}
                    onChange={(e) => setRows(Number(e.target.value))}
                    style={{
                      backgroundColor: "var(--taut-bg)",
                      borderColor: "var(--taut-border)",
                      color: "var(--taut-text)",
                    }}
                    className="h-8 w-full rounded-md border px-2.5 outline-none"
                  />
                </label>
                <label className="space-y-1">
                  <span className="block opacity-75">{t("insert.cols")}</span>
                  <input
                    type="number"
                    min={1}
                    max={12}
                    value={cols}
                    onChange={(e) => setCols(Number(e.target.value))}
                    style={{
                      backgroundColor: "var(--taut-bg)",
                      borderColor: "var(--taut-border)",
                      color: "var(--taut-text)",
                    }}
                    className="h-8 w-full rounded-md border px-2.5 outline-none"
                  />
                </label>
              </div>
            </div>
          )}

          {kind === "link" && (
            <>
              <label className="block space-y-1">
                <span className="block opacity-75">{t("insert.linkText")}</span>
                <input
                  type="text"
                  value={linkText}
                  onChange={(e) => setLinkText(e.target.value)}
                  placeholder="Taut"
                  style={{
                    backgroundColor: "var(--taut-bg)",
                    borderColor: "var(--taut-border)",
                    color: "var(--taut-text)",
                  }}
                  className="h-8 w-full rounded-md border px-2.5 outline-none"
                />
              </label>
              <label className="block space-y-1">
                <span className="block opacity-75">{t("insert.linkUrl")}</span>
                <input
                  ref={firstInputRef}
                  type="text"
                  required
                  value={linkUrl}
                  onChange={(e) => setLinkUrl(e.target.value)}
                  placeholder="https://example.com"
                  style={{
                    backgroundColor: "var(--taut-bg)",
                    borderColor: "var(--taut-border)",
                    color: "var(--taut-text)",
                  }}
                  className="h-8 w-full rounded-md border px-2.5 font-mono outline-none"
                />
              </label>
            </>
          )}

          {kind === "image" && (
            <>
              <label className="block space-y-1">
                <span className="block opacity-75">{t("insert.imageSrc")}</span>
                <input
                  ref={firstInputRef}
                  type="text"
                  required
                  value={imageSrc}
                  onChange={(e) => setImageSrc(e.target.value)}
                  placeholder="./assets/demo.png"
                  style={{
                    backgroundColor: "var(--taut-bg)",
                    borderColor: "var(--taut-border)",
                    color: "var(--taut-text)",
                  }}
                  className="h-8 w-full rounded-md border px-2.5 font-mono outline-none"
                />
              </label>
              <label className="block space-y-1">
                <span className="block opacity-75">{t("insert.imageAlt")}</span>
                <input
                  type="text"
                  value={imageAlt}
                  onChange={(e) => setImageAlt(e.target.value)}
                  placeholder="Diagram"
                  style={{
                    backgroundColor: "var(--taut-bg)",
                    borderColor: "var(--taut-border)",
                    color: "var(--taut-text)",
                  }}
                  className="h-8 w-full rounded-md border px-2.5 outline-none"
                />
              </label>
            </>
          )}
        </div>

        <div
          className="flex items-center justify-end gap-2 border-t px-4 py-2.5 text-xs"
          style={{ borderColor: "var(--taut-border)" }}
        >
          <button
            type="button"
            onClick={onCancel}
            style={{ borderColor: "var(--taut-border)" }}
            className="h-7 rounded-md border px-3 taut-hover"
          >
            {t("dialog.cancel")}
          </button>
          <button
            type="submit"
            style={{
              backgroundColor: "var(--taut-accent)",
              color: "var(--taut-accent-fg, #ffffff)",
            }}
            className="h-7 rounded-md px-3 font-medium hover:opacity-90"
          >
            {t("insert.confirm")}
          </button>
        </div>
      </form>
    </div>
  );
}
