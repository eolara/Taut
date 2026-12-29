import { Check, FolderOpen, RefreshCw } from "lucide-react";
import type { TranslationKey } from "@/i18n";
import { useI18n } from "@/i18n/useI18n";
import { openThemesDir, type UserThemeMeta } from "@/services/tauri-api";
import {
  BUILTIN_THEMES,
  type BuiltinThemeId,
  type BuiltinThemeOption,
} from "@/services/theme-manager";
import { useSettingsStore } from "@/stores/settingsStore";

const BUILTIN_THEME_LABELS: Record<BuiltinThemeId, TranslationKey> = {
  "taut-light": "theme.tautLight",
  github: "theme.github",
  academic: "theme.academic",
  newsprint: "theme.newsprint",
  "taut-dark": "theme.tautDark",
  nord: "theme.nord",
};

const LIGHT_THEMES = BUILTIN_THEMES.filter((item) => item.group === "light");
const DARK_THEMES = BUILTIN_THEMES.filter((item) => item.group === "dark");

export interface AppearanceTabProps {
  userThemes: UserThemeMeta[];
  onRefreshThemes: () => void;
}

function ThemePreviewCard({
  item,
  label,
  active,
  onSelect,
}: {
  item: BuiltinThemeOption;
  label: string;
  active: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      data-theme-card={item.id}
      onClick={onSelect}
      style={{
        borderColor: active ? "var(--taut-accent)" : "var(--taut-border)",
        backgroundColor: "var(--taut-bg-subtle)",
      }}
      className="group flex flex-col overflow-hidden rounded-lg border-2 text-left transition-all hover:brightness-[0.99]"
    >
      {/* Mini typography + code block swatch */}
      <div
        className="flex h-[74px] w-full flex-col justify-between p-2.5"
        style={{ backgroundColor: item.previewBg }}
      >
        <div className="flex items-center justify-between gap-2">
          <span
            className="text-[12px] leading-none font-bold tracking-tight"
            style={{
              color: item.previewText,
              fontFamily: item.previewSerif
                ? 'Georgia, "Times New Roman", serif'
                : "var(--taut-font-sans)",
            }}
          >
            Aa
          </span>
          <span
            className="h-1.5 w-8 rounded-full"
            style={{ backgroundColor: item.previewAccent }}
          />
        </div>

        <div className="space-y-1">
          <div
            className="h-1.5 w-full rounded-sm opacity-75"
            style={{ backgroundColor: item.previewText }}
          />
          <div
            className="h-1.5 w-3/4 rounded-sm opacity-45"
            style={{ backgroundColor: item.previewMuted }}
          />
        </div>

        <div
          className="flex items-center gap-1.5 rounded px-1.5 py-1"
          style={{
            backgroundColor: item.previewCodeBg,
            border: `1px solid ${item.previewBorder}`,
          }}
        >
          <span className="h-1 w-3 rounded-sm" style={{ backgroundColor: item.previewAccent }} />
          <span
            className="h-1 w-7 rounded-sm opacity-60"
            style={{ backgroundColor: item.previewText }}
          />
        </div>
      </div>

      {/* Card footer */}
      <div
        className="flex items-center justify-between border-t px-2.5 py-1.5 text-xs font-medium"
        style={{ borderColor: "var(--taut-border)" }}
      >
        <span className="truncate">{label}</span>
        {active && (
          <Check className="h-3.5 w-3.5 shrink-0" style={{ color: "var(--taut-accent)" }} />
        )}
      </div>
    </button>
  );
}

export function AppearanceTab({ userThemes, onRefreshThemes }: AppearanceTabProps) {
  const themeId = useSettingsStore((s) => s.themeId);
  const editorFontSize = useSettingsStore((s) => s.editorFontSize);
  const editorMaxWidth = useSettingsStore((s) => s.editorMaxWidth);
  const setThemeId = useSettingsStore((s) => s.setThemeId);
  const setEditorFontSize = useSettingsStore((s) => s.setEditorFontSize);
  const setEditorMaxWidth = useSettingsStore((s) => s.setEditorMaxWidth);
  const { t } = useI18n();

  return (
    <div className="space-y-5">
      <div className="space-y-3">
        <div className="text-sm font-medium">{t("settings.themeBuiltinTitle")}</div>

        {/* Light themes */}
        <div className="space-y-1.5">
          <div
            className="text-[11px] font-medium tracking-wide uppercase"
            style={{ color: "var(--taut-text-muted)" }}
          >
            {t("settings.themeGroupLight")}
          </div>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            {LIGHT_THEMES.map((item) => (
              <ThemePreviewCard
                key={item.id}
                item={item}
                label={t(BUILTIN_THEME_LABELS[item.id])}
                active={themeId === item.id}
                onSelect={() => void setThemeId(item.id)}
              />
            ))}
          </div>
        </div>

        {/* Dark themes */}
        <div className="space-y-1.5">
          <div
            className="text-[11px] font-medium tracking-wide uppercase"
            style={{ color: "var(--taut-text-muted)" }}
          >
            {t("settings.themeGroupDark")}
          </div>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            {DARK_THEMES.map((item) => (
              <ThemePreviewCard
                key={item.id}
                item={item}
                label={t(BUILTIN_THEME_LABELS[item.id])}
                active={themeId === item.id}
                onSelect={() => void setThemeId(item.id)}
              />
            ))}
          </div>
        </div>
      </div>

      <div className="border-t" style={{ borderColor: "var(--taut-border)" }} />

      <div className="space-y-3">
        <div className="flex items-center justify-between gap-4">
          <label htmlFor="taut-font-size" className="text-xs font-medium">
            {t("settings.fontSizeLabel")}
          </label>
          <div className="flex items-center gap-2.5">
            <input
              id="taut-font-size"
              type="range"
              min={13}
              max={22}
              step={1}
              value={editorFontSize}
              onChange={(e) => void setEditorFontSize(Number(e.target.value))}
              className="w-32"
            />
            <span className="w-10 text-right font-mono text-xs opacity-75">{editorFontSize}px</span>
          </div>
        </div>

        <div className="flex items-center justify-between gap-4">
          <label htmlFor="taut-max-width" className="text-xs font-medium">
            {t("settings.contentWidthLabel")}
          </label>
          <div className="flex items-center gap-2.5">
            <input
              id="taut-max-width"
              type="range"
              min={620}
              max={1040}
              step={20}
              value={editorMaxWidth}
              onChange={(e) => void setEditorMaxWidth(Number(e.target.value))}
              className="w-32"
            />
            <span className="w-12 text-right font-mono text-xs opacity-75">{editorMaxWidth}px</span>
          </div>
        </div>
      </div>

      <div className="border-t" style={{ borderColor: "var(--taut-border)" }} />

      <div className="space-y-2.5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="text-sm font-medium">{t("settings.themeCustomTitle")}</div>
            <p className="text-xs" style={{ color: "var(--taut-text-muted)" }}>
              {t("settings.themeCustomDesc")}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={onRefreshThemes}
              title={t("tree.refresh")}
              className="taut-hover flex h-7 w-7 shrink-0 items-center justify-center rounded-md border"
              style={{ borderColor: "var(--taut-border)" }}
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => void openThemesDir()}
              className="taut-hover flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border px-2.5 text-xs"
              style={{ borderColor: "var(--taut-border)" }}
            >
              <FolderOpen className="h-3.5 w-3.5 shrink-0" />
              <span>{t("settings.openThemesFolder")}</span>
            </button>
          </div>
        </div>

        {userThemes.length === 0 ? (
          <div
            className="rounded-md border border-dashed p-3 text-center text-xs"
            style={{
              borderColor: "var(--taut-border)",
              color: "var(--taut-text-muted)",
            }}
          >
            {t("settings.noCustomThemes")}
          </div>
        ) : (
          <div className="space-y-1">
            {userThemes.map((ut) => {
              const active = themeId === ut.id;
              return (
                <button
                  key={ut.id}
                  type="button"
                  onClick={() => void setThemeId(ut.id)}
                  style={{
                    borderColor: active ? "var(--taut-accent)" : "var(--taut-border)",
                    backgroundColor: active ? "var(--taut-bg-hover)" : "transparent",
                  }}
                  className="flex w-full items-center justify-between rounded-md border px-3 py-2 text-xs"
                >
                  <span className="font-medium">{ut.name}</span>
                  <span className="opacity-60">{ut.fileName}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
