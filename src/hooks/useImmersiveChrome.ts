import { useEffect, useState } from "react";

const STREAK_ENGAGE_MS = 1500;
const STREAK_GAP_RESET_MS = 1400;
const IDLE_RESTORE_MS = 2500;
const POINTER_WAKE_DISTANCE_PX = 28;

function isEditorTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(target.closest(".ProseMirror, .cm-editor"));
}

function isTypingKeydown(event: KeyboardEvent): boolean {
  if (event.ctrlKey || event.metaKey || event.altKey) return false;
  if (event.key === "Escape" || event.key === "Tab") return false;
  return (
    event.key.length === 1 ||
    event.key === "Enter" ||
    event.key === "Backspace" ||
    event.key === "Delete" ||
    event.key === "Process"
  );
}

/**
 * Tracks continuous typing in Focus Mode and smoothly fades window chrome
 * (`Titlebar` / `Statusbar`) after 1.5s of steady writing, immediately waking
 * on mouse movement, hovering chrome, pausing input, or opening any modal.
 */
export function useImmersiveChrome(focusMode: boolean, suspended = false): boolean {
  const [immersed, setImmersed] = useState(false);

  useEffect(() => {
    if (!focusMode || suspended) {
      setImmersed(false);
      return;
    }

    let streakStartMs: number | null = null;
    let lastTypingMs = 0;
    let idleTimerId: number | null = null;
    let pointerAnchor: { x: number; y: number } | null = null;
    let currentImmersed = false;

    const clearIdleTimer = () => {
      if (idleTimerId !== null) {
        window.clearTimeout(idleTimerId);
        idleTimerId = null;
      }
    };

    const wakeChrome = () => {
      clearIdleTimer();
      streakStartMs = null;
      pointerAnchor = null;
      if (currentImmersed) {
        currentImmersed = false;
        setImmersed(false);
      }
    };

    const registerTypingActivity = () => {
      const now = Date.now();
      if (streakStartMs === null || now - lastTypingMs > STREAK_GAP_RESET_MS) {
        streakStartMs = now;
      }
      lastTypingMs = now;

      if (!currentImmersed && now - streakStartMs >= STREAK_ENGAGE_MS) {
        currentImmersed = true;
        pointerAnchor = null;
        setImmersed(true);
      }

      clearIdleTimer();
      idleTimerId = window.setTimeout(() => {
        idleTimerId = null;
        wakeChrome();
      }, IDLE_RESTORE_MS);
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (!isEditorTypingTarget(event.target)) return;
      if (event.key === "Escape") {
        wakeChrome();
        return;
      }
      if (!isTypingKeydown(event)) return;
      registerTypingActivity();
    };

    const handleInput = (event: Event) => {
      if (!isEditorTypingTarget(event.target)) return;
      registerTypingActivity();
    };

    const handlePointerMove = (event: MouseEvent) => {
      if (!currentImmersed) return;
      if (event.target instanceof Element && event.target.closest("header, footer")) {
        wakeChrome();
        return;
      }
      if (!pointerAnchor) {
        pointerAnchor = { x: event.clientX, y: event.clientY };
        return;
      }
      const dx = event.clientX - pointerAnchor.x;
      const dy = event.clientY - pointerAnchor.y;
      if (Math.hypot(dx, dy) >= POINTER_WAKE_DISTANCE_PX) {
        wakeChrome();
      }
    };

    const handleMouseDown = (event: MouseEvent) => {
      if (event.target instanceof Element && event.target.closest("header, footer")) {
        wakeChrome();
      }
    };

    window.addEventListener("keydown", handleKeyDown, true);
    document.addEventListener("input", handleInput, true);
    window.addEventListener("mousemove", handlePointerMove, { passive: true });
    window.addEventListener("mousedown", handleMouseDown, true);
    window.addEventListener("blur", wakeChrome);

    return () => {
      clearIdleTimer();
      window.removeEventListener("keydown", handleKeyDown, true);
      document.removeEventListener("input", handleInput, true);
      window.removeEventListener("mousemove", handlePointerMove);
      window.removeEventListener("mousedown", handleMouseDown, true);
      window.removeEventListener("blur", wakeChrome);
    };
  }, [focusMode, suspended]);

  return focusMode && !suspended ? immersed : false;
}
