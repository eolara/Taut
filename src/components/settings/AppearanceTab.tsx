import { Check, FolderOpen, RefreshCw } from "lucide-react";
import type { TranslationKey } from "@/i18n";
import { useI18n } from "@/i18n/useI18n";
import { openThemesDir, type UserThemeMeta } from "@/services/tauri-api";
import {
  BUILTIN_THEMES,
  type BuiltinThemeId,
  type BuiltinThemeOption,
} from "@/services/theme-manager";
import { useEditorStore } from "@/stores/editorStore";
import { useSettingsStore } from "@/stores/settingsStore";

const BUILTIN_THEME_LABELS: Record<BuiltinThemeId, TranslationKey> = {
  github: "theme.github",
  lapis: "theme.lapis",
  academic: "theme.academic",
  newsprint: "theme.newsprint",
  "taut-dark": "theme.tautDark",
  nord: "theme.nord",
  charcoal: "theme.charcoal",
};

interface TypographyDensityPreset {
  id: "compact" | "standard" | "relaxed";
  labelKey: TranslationKey;
  editorFontSize: number;
  editorLineHeight: number;
  editorMaxWidth: number;
}

const TYPOGRAPHY_DENSITY_PRESETS: readonly TypographyDensityPreset[] = [
  {
    id: "compact",
    labelKey: "settings.densityCompact",
    editorFontSize: 15,
    editorLineHeight: 1.62,
    editorMaxWidth: 840,
  },
  {
    id: "standard",
    labelKey: "settings.densityStandard",
    editorFontSize: 16,
    editorLineHeight: 1.75,
    editorMaxWidth: 780,
  },
  {
    id: "relaxed",
    labelKey: "settings.densityRelaxed",
    editorFontSize: 17,
    editorLineHeight: 1.88,
    editorMaxWidth: 740,
  },
] as const;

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
  const platform = useEditorStore((s) => s.platform);
  const themeId = useSettingsStore((s) => s.themeId);
  const followSystemTheme = useSettingsStore((s) => s.followSystemTheme);
  const lightThemeId = useSettingsStore((s) => s.lightThemeId);
  const darkThemeId = useSettingsStore((s) => s.darkThemeId);
  const systemPrefersDark = useSettingsStore((s) => s.systemPrefersDark);
  const editorFontSize = useSettingsStore((s) => s.editorFontSize);
  const editorMaxWidth = useSettingsStore((s) => s.editorMaxWidth);
  const editorLineHeight = useSettingsStore((s) => s.editorLineHeight);
  const editorFontFamily = useSettingsStore((s) => s.editorFontFamily);
  const editorMonoFamily = useSettingsStore((s) => s.editorMonoFamily);
  const cjkAutoSpace = useSettingsStore((s) => s.cjkAutoSpace);
  const firstLineIndent = useSettingsStore((s) => s.firstLineIndent);
  const compactTitlebar = useSettingsStore((s) => s.compactTitlebar);
  const inlineSyntaxReveal = useSettingsStore((s) => s.inlineSyntaxReveal);
  const selectionToolbar = useSettingsStore((s) => s.selectionToolbar);
  const setThemeId = useSettingsStore((s) => s.setThemeId);
  const setFollowSystemTheme = useSettingsStore((s) => s.setFollowSystemTheme);
  const setLightThemeId = useSettingsStore((s) => s.setLightThemeId);
  const setDarkThemeId = useSettingsStore((s) => s.setDarkThemeId);
  const setEditorFontSize = useSettingsStore((s) => s.setEditorFontSize);
  const setEditorMaxWidth = useSettingsStore((s) => s.setEditorMaxWidth);
  const setEditorLineHeight = useSettingsStore((s) => s.setEditorLineHeight);
  const setEditorFontFamily = useSettingsStore((s) => s.setEditorFontFamily);
  const setEditorMonoFamily = useSettingsStore((s) => s.setEditorMonoFamily);
  const setCjkAutoSpace = useSettingsStore((s) => s.setCjkAutoSpace);
  const setFirstLineIndent = useSettingsStore((s) => s.setFirstLineIndent);
  const applyTypographyDensityPreset = useSettingsStore((s) => s.applyTypographyDensityPreset);
  const setCompactTitlebar = useSettingsStore((s) => s.setCompactTitlebar);
  const setInlineSyntaxReveal = useSettingsStore((s) => s.setInlineSyntaxReveal);
  const setSelectionToolbar = useSettingsStore((s) => s.setSelectionToolbar);
  const { t } = useI18n();
  const isMac = platform === "macos";

  return (
    <div className="space-y-5">
      <div className="space-y-3">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-0.5">
            <div className="text-sm font-medium">{t("settings.themeBuiltinTitle")}</div>
            <label htmlFor="taut-follow-system-theme-toggle" className="block text-xs font-medium">
              {t("settings.followSystemThemeLabel")}
            </label>
            <p className="text-xs leading-relaxed" style={{ color: "var(--taut-text-muted)" }}>
              {t("settings.followSystemThemeDesc")}
            </p>
          </div>

          <button
            id="taut-follow-system-theme-toggle"
            type="button"
            role="switch"
            aria-checked={followSystemTheme}
            data-testid="follow-system-theme-toggle"
            onClick={() => void setFollowSystemTheme(!followSystemTheme)}
            style={{
              backgroundColor: followSystemTheme
                ? "var(--taut-accent)"
                : "rgba(148, 163, 184, 0.55)",
            }}
            className="relative mt-1 inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors"
          >
            <span
              className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
                followSystemTheme ? "translate-x-4.5" : "translate-x-1"
              }`}
            />
          </button>
        </div>

        {/* Light themes */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <div
              className="text-[11px] font-medium tracking-wide uppercase"
              style={{ color: "var(--taut-text-muted)" }}
            >
              {t("settings.themeGroupLight")}
            </div>
            {followSystemTheme && (
              <span className="flex items-center gap-1.5 text-[11px]">
                <span style={{ color: "var(--taut-text-muted)" }}>
                  {t("settings.themeGroupLightPairHint")}
                </span>
                {!systemPrefersDark && (
                  <span
                    className="rounded-full px-1.5 py-0.5 text-[10px] font-medium"
                    style={{
                      backgroundColor: "color-mix(in srgb, var(--taut-accent) 14%, transparent)",
                      color: "var(--taut-accent)",
                    }}
                  >
                    {t("settings.themeGroupActiveNow")}
                  </span>
                )}
              </span>
            )}
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            {LIGHT_THEMES.map((item) => (
              <ThemePreviewCard
                key={item.id}
                item={item}
                label={t(BUILTIN_THEME_LABELS[item.id])}
                active={followSystemTheme ? lightThemeId === item.id : themeId === item.id}
                onSelect={() =>
                  void (followSystemTheme ? setLightThemeId(item.id) : setThemeId(item.id))
                }
              />
            ))}
          </div>
        </div>

        {/* Dark themes */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <div
              className="text-[11px] font-medium tracking-wide uppercase"
              style={{ color: "var(--taut-text-muted)" }}
            >
              {t("settings.themeGroupDark")}
            </div>
            {followSystemTheme && (
              <span className="flex items-center gap-1.5 text-[11px]">
                <span style={{ color: "var(--taut-text-muted)" }}>
                  {t("settings.themeGroupDarkPairHint")}
                </span>
                {systemPrefersDark && (
                  <span
                    className="rounded-full px-1.5 py-0.5 text-[10px] font-medium"
                    style={{
                      backgroundColor: "color-mix(in srgb, var(--taut-accent) 14%, transparent)",
                      color: "var(--taut-accent)",
                    }}
                  >
                    {t("settings.themeGroupActiveNow")}
                  </span>
                )}
              </span>
            )}
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            {DARK_THEMES.map((item) => (
              <ThemePreviewCard
                key={item.id}
                item={item}
                label={t(BUILTIN_THEME_LABELS[item.id])}
                active={followSystemTheme ? darkThemeId === item.id : themeId === item.id}
                onSelect={() =>
                  void (followSystemTheme ? setDarkThemeId(item.id) : setThemeId(item.id))
                }
              />
            ))}
          </div>
        </div>
      </div>

      <div className="border-t" style={{ borderColor: "var(--taut-border)" }} />

      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1">
            <label htmlFor="taut-body-font" className="block text-xs font-medium">
              {t("settings.bodyFontLabel")}
            </label>
            <select
              id="taut-body-font"
              value={editorFontFamily}
              onChange={(e) => void setEditorFontFamily(e.target.value)}
              className="h-8 w-full rounded-md border px-2 text-xs leading-normal outline-none"
              style={{
                backgroundColor: "var(--taut-bg)",
                borderColor: "var(--taut-border)",
                color: "var(--taut-text)",
              }}
            >
              <option value="theme">{t("settings.fontThemeDefault")}</option>
              <option value="sans">{t("settings.fontSans")}</option>
              <option value="serif">{t("settings.fontSerif")}</option>
              <option value="lxgw">{t("settings.fontLxgw")}</option>
            </select>
          </div>

          <div className="space-y-1">
            <label htmlFor="taut-code-font" className="block text-xs font-medium">
              {t("settings.codeFontLabel")}
            </label>
            <select
              id="taut-code-font"
              value={editorMonoFamily}
              onChange={(e) => void setEditorMonoFamily(e.target.value)}
              className="h-8 w-full rounded-md border px-2 text-xs leading-normal outline-none"
              style={{
                backgroundColor: "var(--taut-bg)",
                borderColor: "var(--taut-border)",
                color: "var(--taut-text)",
              }}
            >
              <option value="default">{t("settings.monoDefault")}</option>
              <option value="jetbrains">JetBrains Mono</option>
              <option value="cascadia">Cascadia Code</option>
              <option value="fira">Fira Code</option>
              <option value="system">{t("settings.monoSystem")}</option>
            </select>
          </div>
        </div>

        <div className="flex items-center justify-between gap-4">
          <span className="text-xs font-medium">{t("settings.densityLabel")}</span>
          <div
            role="group"
            aria-label={t("settings.densityLabel")}
            className="inline-flex rounded-lg border p-0.5"
            style={{
              backgroundColor: "var(--taut-bg-subtle)",
              borderColor: "var(--taut-border)",
            }}
          >
            {TYPOGRAPHY_DENSITY_PRESETS.map((preset) => {
              const isPresetActive =
                editorFontSize === preset.editorFontSize &&
                Math.abs(editorLineHeight - preset.editorLineHeight) < 0.005 &&
                editorMaxWidth === preset.editorMaxWidth;
              return (
                <button
                  key={preset.id}
                  type="button"
                  data-testid={`density-preset-${preset.id}`}
                  aria-pressed={isPresetActive}
                  onClick={() =>
                    void applyTypographyDensityPreset({
                      editorFontSize: preset.editorFontSize,
                      editorLineHeight: preset.editorLineHeight,
                      editorMaxWidth: preset.editorMaxWidth,
                    })
                  }
                  style={{
                    backgroundColor: isPresetActive ? "var(--taut-bg)" : "transparent",
                    color: isPresetActive ? "var(--taut-text)" : "var(--taut-text-muted)",
                    boxShadow: isPresetActive ? "0 1px 2px rgba(15, 23, 42, 0.08)" : undefined,
                  }}
                  className="rounded-md px-2.5 py-1 text-[11px] font-medium transition-all"
                >
                  {t(preset.labelKey)}
                </button>
              );
            })}
          </div>
        </div>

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
              className="taut-range w-36"
            />
            <span className="w-10 text-right font-mono text-xs opacity-75">{editorFontSize}px</span>
          </div>
        </div>

        <div className="flex items-center justify-between gap-4">
          <label htmlFor="taut-line-height" className="text-xs font-medium">
            {t("settings.lineHeightLabel")}
          </label>
          <div className="flex items-center gap-2.5">
            <input
              id="taut-line-height"
              type="range"
              min={1.4}
              max={2.1}
              step={0.05}
              value={editorLineHeight}
              onChange={(e) => void setEditorLineHeight(Number(e.target.value))}
              className="taut-range w-36"
            />
            <span className="w-10 text-right font-mono text-xs opacity-75">
              {editorLineHeight.toFixed(2)}
            </span>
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
              className="taut-range w-36"
            />
            <span className="w-12 text-right font-mono text-xs opacity-75">{editorMaxWidth}px</span>
          </div>
        </div>

        <div className="flex items-start justify-between gap-4 pt-1">
          <div className="space-y-0.5">
            <label htmlFor="taut-cjk-autospace-toggle" className="text-xs font-medium">
              {t("settings.cjkAutoSpaceLabel")}
            </label>
            <p className="text-[11px] leading-relaxed" style={{ color: "var(--taut-text-muted)" }}>
              {t("settings.cjkAutoSpaceDesc")}
            </p>
          </div>
          <button
            id="taut-cjk-autospace-toggle"
            type="button"
            role="switch"
            aria-checked={cjkAutoSpace}
            data-testid="cjk-autospace-toggle"
            onClick={() => void setCjkAutoSpace(!cjkAutoSpace)}
            style={{
              backgroundColor: cjkAutoSpace ? "var(--taut-accent)" : "rgba(148, 163, 184, 0.55)",
            }}
            className="relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors"
          >
            <span
              className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
                cjkAutoSpace ? "translate-x-4.5" : "translate-x-1"
              }`}
            />
          </button>
        </div>

        <div className="flex items-start justify-between gap-4 pt-1">
          <div className="space-y-0.5">
            <label htmlFor="taut-first-line-indent-toggle" className="text-xs font-medium">
              {t("settings.firstLineIndentLabel")}
            </label>
            <p className="text-[11px] leading-relaxed" style={{ color: "var(--taut-text-muted)" }}>
              {t("settings.firstLineIndentDesc")}
            </p>
          </div>
          <button
            id="taut-first-line-indent-toggle"
            type="button"
            role="switch"
            aria-checked={firstLineIndent}
            data-testid="first-line-indent-toggle"
            onClick={() => void setFirstLineIndent(!firstLineIndent)}
            style={{
              backgroundColor: firstLineIndent ? "var(--taut-accent)" : "rgba(148, 163, 184, 0.55)",
            }}
            className="relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors"
          >
            <span
              className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
                firstLineIndent ? "translate-x-4.5" : "translate-x-1"
              }`}
            />
          </button>
        </div>

        <div className="flex items-start justify-between gap-4 pt-1">
          <div className="space-y-0.5">
            <label htmlFor="taut-inline-reveal-toggle" className="text-xs font-medium">
              {t("settings.inlineRevealLabel")}
            </label>
            <p className="text-[11px] leading-relaxed" style={{ color: "var(--taut-text-muted)" }}>
              {t("settings.inlineRevealDesc")}
            </p>
          </div>
          <button
            id="taut-inline-reveal-toggle"
            type="button"
            role="switch"
            aria-checked={inlineSyntaxReveal}
            onClick={() => void setInlineSyntaxReveal(!inlineSyntaxReveal)}
            style={{
              backgroundColor: inlineSyntaxReveal
                ? "var(--taut-accent)"
                : "rgba(148, 163, 184, 0.55)",
            }}
            className="relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors"
          >
            <span
              className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
                inlineSyntaxReveal ? "translate-x-4.5" : "translate-x-1"
              }`}
            />
          </button>
        </div>

        <div className="flex items-start justify-between gap-4 pt-1">
          <div className="space-y-0.5">
            <label htmlFor="taut-selection-toolbar-toggle" className="text-xs font-medium">
              {t("settings.selectionToolbarLabel")}
            </label>
            <p className="text-[11px] leading-relaxed" style={{ color: "var(--taut-text-muted)" }}>
              {t("settings.selectionToolbarDesc")}
            </p>
          </div>
          <button
            id="taut-selection-toolbar-toggle"
            type="button"
            role="switch"
            aria-checked={selectionToolbar}
            data-testid="selection-toolbar-toggle"
            onClick={() => void setSelectionToolbar(!selectionToolbar)}
            style={{
              backgroundColor: selectionToolbar
                ? "var(--taut-accent)"
                : "rgba(148, 163, 184, 0.55)",
            }}
            className="relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors"
          >
            <span
              className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
                selectionToolbar ? "translate-x-4.5" : "translate-x-1"
              }`}
            />
          </button>
        </div>

        {!isMac && (
          <div className="flex items-start justify-between gap-4 pt-1">
            <div className="space-y-0.5">
              <label htmlFor="taut-compact-titlebar-toggle" className="text-xs font-medium">
                {t("settings.compactTitlebarLabel")}
              </label>
              <p
                className="text-[11px] leading-relaxed"
                style={{ color: "var(--taut-text-muted)" }}
              >
                {t("settings.compactTitlebarDesc")}
              </p>
            </div>
            <button
              id="taut-compact-titlebar-toggle"
              type="button"
              role="switch"
              aria-checked={compactTitlebar}
              onClick={() => void setCompactTitlebar(!compactTitlebar)}
              style={{
                backgroundColor: compactTitlebar
                  ? "var(--taut-accent)"
                  : "rgba(148, 163, 184, 0.55)",
              }}
              className="relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors"
            >
              <span
                className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
                  compactTitlebar ? "translate-x-4.5" : "translate-x-1"
                }`}
              />
            </button>
          </div>
        )}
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
