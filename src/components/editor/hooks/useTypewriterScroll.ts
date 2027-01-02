import { useEffect, type RefObject } from "react";

const TYPEWRITER_DURATION_MS = 180;
const TYPEWRITER_DEADZONE_PX = 12;
const WHEEL_YIELD_MS = 650;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function measureCaretRect(container: HTMLElement): DOMRect | null {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || !sel.anchorNode || !container.contains(sel.anchorNode)) {
    return null;
  }
  const range = sel.getRangeAt(0).cloneRange();
  range.collapse(true);
  const directRect = range.getClientRects()[0] ?? range.getBoundingClientRect();
  if (directRect && (directRect.top !== 0 || directRect.height !== 0)) {
    return directRect;
  }
  // Empty paragraphs (`<p><br></p>`) sometimes report a zero rect; fall back to the block element.
  const anchorEl =
    sel.anchorNode instanceof Element ? sel.anchorNode : sel.anchorNode.parentElement;
  if (anchorEl && container.contains(anchorEl)) {
    const fallbackRect = anchorEl.getBoundingClientRect();
    if (fallbackRect.top !== 0 || fallbackRect.height !== 0) {
      return fallbackRect;
    }
  }
  return null;
}

/**
 * Smoothly centers the active caret line vertically inside the scroll container
 * via damped 180ms ease-out rAF interpolation whenever Typewriter Mode is enabled.
 * Immediately yields scroll control whenever the user scrolls manually with wheel/trackpad.
 */
export function useTypewriterScroll(
  enabled: boolean,
  containerRef: RefObject<HTMLDivElement | null>,
  scrollContainerRef?: RefObject<HTMLElement | null>,
): void {
  useEffect(() => {
    if (!enabled) return;
    const container = containerRef.current;
    const scroller = scrollContainerRef?.current;
    if (!container || !scroller) return;

    let scheduleRafId: number | null = null;
    let animRafId: number | null = null;
    let wheelYieldUntil = 0;

    const cancelAnimation = () => {
      if (animRafId !== null) {
        cancelAnimationFrame(animRafId);
        animRafId = null;
      }
    };

    const animateScrollTo = (targetTop: number) => {
      cancelAnimation();
      const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
      const clampedTarget = Math.max(0, Math.min(maxScroll, targetTop));
      const startTop = scroller.scrollTop;
      const distance = clampedTarget - startTop;
      if (Math.abs(distance) < 1) return;

      if (prefersReducedMotion()) {
        scroller.scrollTop = clampedTarget;
        return;
      }

      const startTime = performance.now();
      const tick = (now: number) => {
        const elapsed = now - startTime;
        const progress = Math.min(1, elapsed / TYPEWRITER_DURATION_MS);
        const eased = 1 - Math.pow(1 - progress, 3);
        scroller.scrollTop = startTop + distance * eased;
        if (progress < 1) {
          animRafId = requestAnimationFrame(tick);
        } else {
          animRafId = null;
        }
      };
      animRafId = requestAnimationFrame(tick);
    };

    const centerCaret = () => {
      if (performance.now() < wheelYieldUntil) return;
      const rect = measureCaretRect(container);
      if (!rect) return;
      const scrollerRect = scroller.getBoundingClientRect();
      const targetCenter = scrollerRect.top + scrollerRect.height / 2;
      const caretCenter = rect.top + rect.height / 2;
      const delta = caretCenter - targetCenter;
      if (Math.abs(delta) > TYPEWRITER_DEADZONE_PX) {
        animateScrollTo(scroller.scrollTop + delta);
      }
    };

    const scheduleCenter = () => {
      if (performance.now() < wheelYieldUntil) return;
      if (scheduleRafId !== null) return;
      scheduleRafId = requestAnimationFrame(() => {
        scheduleRafId = null;
        centerCaret();
      });
    };

    const handleUserWheel = () => {
      wheelYieldUntil = performance.now() + WHEEL_YIELD_MS;
      cancelAnimation();
      if (scheduleRafId !== null) {
        cancelAnimationFrame(scheduleRafId);
        scheduleRafId = null;
      }
    };

    document.addEventListener("selectionchange", scheduleCenter);
    container.addEventListener("input", scheduleCenter);
    container.addEventListener("mouseup", scheduleCenter);
    scroller.addEventListener("wheel", handleUserWheel, { passive: true });

    return () => {
      cancelAnimation();
      if (scheduleRafId !== null) {
        cancelAnimationFrame(scheduleRafId);
        scheduleRafId = null;
      }
      document.removeEventListener("selectionchange", scheduleCenter);
      container.removeEventListener("input", scheduleCenter);
      container.removeEventListener("mouseup", scheduleCenter);
      scroller.removeEventListener("wheel", handleUserWheel);
    };
  }, [containerRef, enabled, scrollContainerRef]);
}
