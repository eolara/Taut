import type { MouseEvent } from "react";

export interface SwitchProps {
  id?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
  "aria-label"?: string;
  "data-testid"?: string;
  className?: string;
}

/**
 * Unified compact toggle switch used across Settings tabs and export dialogs.
 * Preserves semantic `role="switch"` and native `<label>` / `htmlFor` association.
 */
export function Switch({
  id,
  checked,
  disabled = false,
  onChange,
  "aria-label": ariaLabel,
  "data-testid": dataTestId,
  className = "",
}: SwitchProps) {
  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    if (disabled) return;
    onChange(!checked);
  };

  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      data-testid={dataTestId}
      disabled={disabled}
      onClick={handleClick}
      style={{
        backgroundColor: checked
          ? "var(--taut-accent)"
          : "color-mix(in srgb, var(--taut-text-muted) 36%, transparent)",
      }}
      className={`taut-switch relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--taut-accent)] focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--taut-bg)] disabled:cursor-not-allowed disabled:opacity-45 ${className}`}
    >
      <span
        aria-hidden="true"
        className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
          checked ? "translate-x-4.5" : "translate-x-1"
        }`}
      />
    </button>
  );
}
