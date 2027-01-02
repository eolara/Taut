import {
  cloneElement,
  isValidElement,
  type ReactElement,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";

export type TooltipPlacement = "top" | "top-start" | "top-end" | "bottom";

export interface TooltipProps {
  label: string;
  shortcut?: string;
  placement?: TooltipPlacement;
  delayMs?: number;
  disabled?: boolean;
  children: ReactElement<Record<string, unknown>> & ReactNode;
}

const VIEWPORT_MARGIN = 8;
const VERTICAL_GAP = 7;

export function Tooltip({
  label,
  shortcut,
  placement = "top",
  delayMs = 240,
  disabled = false,
  children,
}: TooltipProps) {
  const tooltipId = useId();
  const anchorRef = useRef<HTMLElement | null>(null);
  const tipRef = useRef<HTMLDivElement | null>(null);
  const timerRef = useRef<number | null>(null);

  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number; ready: boolean }>({
    top: -9999,
    left: -9999,
    ready: false,
  });

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const hide = useCallback(() => {
    clearTimer();
    setOpen(false);
    setCoords((prev) => (prev.ready ? { ...prev, ready: false } : prev));
  }, [clearTimer]);

  const scheduleShow = useCallback(() => {
    if (disabled || !label) return;
    clearTimer();
    if (delayMs <= 0) {
      setOpen(true);
      return;
    }
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setOpen(true);
    }, delayMs);
  }, [clearTimer, delayMs, disabled, label]);

  useEffect(() => {
    if (disabled) hide();
  }, [disabled, hide]);

  useEffect(() => {
    return () => clearTimer();
  }, [clearTimer]);

  const updatePosition = useCallback(() => {
    const anchor = anchorRef.current;
    const tip = tipRef.current;
    if (!anchor || !tip) return;

    const anchorRect = anchor.getBoundingClientRect();
    const tipRect = tip.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let left: number;
    if (placement === "top-start") {
      left = anchorRect.left;
    } else if (placement === "top-end") {
      left = anchorRect.right - tipRect.width;
    } else {
      left = anchorRect.left + (anchorRect.width - tipRect.width) / 2;
    }
    left = Math.max(VIEWPORT_MARGIN, Math.min(left, vw - tipRect.width - VIEWPORT_MARGIN));

    let top: number;
    if (placement === "bottom") {
      top = anchorRect.bottom + VERTICAL_GAP;
      if (top + tipRect.height + VIEWPORT_MARGIN > vh) {
        top = Math.max(VIEWPORT_MARGIN, anchorRect.top - tipRect.height - VERTICAL_GAP);
      }
    } else {
      top = anchorRect.top - tipRect.height - VERTICAL_GAP;
      if (top < VIEWPORT_MARGIN) {
        top = Math.min(vh - tipRect.height - VIEWPORT_MARGIN, anchorRect.bottom + VERTICAL_GAP);
      }
    }

    setCoords({ top, left, ready: true });
  }, [placement]);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, label, shortcut, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const handleDismiss = () => hide();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") hide();
    };
    window.addEventListener("scroll", handleDismiss, true);
    window.addEventListener("resize", handleDismiss);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("scroll", handleDismiss, true);
      window.removeEventListener("resize", handleDismiss);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [hide, open]);

  if (!isValidElement(children)) {
    return children;
  }

  const childProps = children.props as Record<string, unknown>;
  const origMouseEnter = childProps.onMouseEnter as ((e: React.MouseEvent) => void) | undefined;
  const origMouseLeave = childProps.onMouseLeave as ((e: React.MouseEvent) => void) | undefined;
  const origMouseDown = childProps.onMouseDown as ((e: React.MouseEvent) => void) | undefined;
  const origClick = childProps.onClick as ((e: React.MouseEvent) => void) | undefined;
  const origFocus = childProps.onFocus as ((e: React.FocusEvent) => void) | undefined;
  const origBlur = childProps.onBlur as ((e: React.FocusEvent) => void) | undefined;

  const trigger = cloneElement(children, {
    "aria-describedby": open ? tooltipId : childProps["aria-describedby"],
    onMouseEnter: (e: React.MouseEvent) => {
      anchorRef.current = e.currentTarget as HTMLElement;
      scheduleShow();
      origMouseEnter?.(e);
    },
    onMouseLeave: (e: React.MouseEvent) => {
      hide();
      origMouseLeave?.(e);
    },
    onMouseDown: (e: React.MouseEvent) => {
      hide();
      origMouseDown?.(e);
    },
    onClick: (e: React.MouseEvent) => {
      hide();
      origClick?.(e);
    },
    onFocus: (e: React.FocusEvent) => {
      anchorRef.current = e.currentTarget as HTMLElement;
      if ((e.currentTarget as HTMLElement).matches?.(":focus-visible")) {
        scheduleShow();
      }
      origFocus?.(e);
    },
    onBlur: (e: React.FocusEvent) => {
      hide();
      origBlur?.(e);
    },
  });

  const bubble =
    open && label ? (
      <div
        ref={tipRef}
        id={tooltipId}
        role="tooltip"
        data-testid="taut-tooltip"
        style={{
          top: coords.top,
          left: coords.left,
          visibility: coords.ready ? "visible" : "hidden",
          backgroundColor: "var(--taut-tooltip-bg)",
          borderColor: "var(--taut-tooltip-border)",
          color: "var(--taut-tooltip-text)",
          boxShadow: "var(--taut-tooltip-shadow)",
        }}
        className="taut-no-print taut-animate-tooltip pointer-events-none fixed z-[80] flex items-center gap-2 whitespace-nowrap rounded-[5px] border px-2.5 py-1 text-[11.5px] font-normal leading-tight"
      >
        <span>{label}</span>
        {shortcut && <span className="font-mono text-[10.5px] opacity-55">{shortcut}</span>}
      </div>
    ) : null;

  return (
    <>
      {trigger}
      {bubble && typeof document !== "undefined" ? createPortal(bubble, document.body) : bubble}
    </>
  );
}
