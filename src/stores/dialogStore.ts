import { create } from "zustand";
import type { UnsavedChoice } from "@/services/tauri-api";

export interface UnsavedDialogProgress {
  current: number;
  total: number;
}

export interface UnsavedDialogRequest {
  title: string;
  fileName?: string;
  message: string;
  detail?: string;
  saveLabel: string;
  discardLabel: string;
  cancelLabel: string;
  progress?: UnsavedDialogProgress;
}

interface QueuedUnsavedDialog extends UnsavedDialogRequest {
  resolve: (choice: UnsavedChoice) => void;
}

interface DialogStoreState {
  hostMounted: boolean;
  activeUnsaved: QueuedUnsavedDialog | null;
  queue: QueuedUnsavedDialog[];
  localModalCount: number;
  setHostMounted: (mounted: boolean) => void;
  requestUnsavedConfirm: (options: UnsavedDialogRequest) => Promise<UnsavedChoice>;
  resolveActiveUnsavedConfirm: (choice: UnsavedChoice) => void;
  registerLocalModal: () => () => void;
  reset: () => void;
}

export const useDialogStore = create<DialogStoreState>((set, get) => ({
  hostMounted: false,
  activeUnsaved: null,
  queue: [],
  localModalCount: 0,

  setHostMounted: (hostMounted) => set({ hostMounted }),

  requestUnsavedConfirm: (options) =>
    new Promise<UnsavedChoice>((resolve) => {
      const entry: QueuedUnsavedDialog = { ...options, resolve };
      set((state) => {
        if (!state.activeUnsaved) {
          return { activeUnsaved: entry };
        }
        return { queue: [...state.queue, entry] };
      });
    }),

  resolveActiveUnsavedConfirm: (choice) => {
    const current = get().activeUnsaved;
    if (!current) return;
    set((state) => {
      const [next, ...rest] = state.queue;
      return {
        activeUnsaved: next ?? null,
        queue: rest,
      };
    });
    current.resolve(choice);
  },

  registerLocalModal: () => {
    let released = false;
    set((state) => ({ localModalCount: state.localModalCount + 1 }));
    return () => {
      if (released) return;
      released = true;
      set((state) => ({ localModalCount: Math.max(0, state.localModalCount - 1) }));
    };
  },

  reset: () => {
    const { activeUnsaved, queue } = get();
    set({ activeUnsaved: null, queue: [], localModalCount: 0 });
    if (activeUnsaved) {
      activeUnsaved.resolve("cancel");
    }
    for (const pending of queue) {
      pending.resolve("cancel");
    }
  },
}));
