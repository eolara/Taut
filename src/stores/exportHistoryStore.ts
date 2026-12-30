import { create } from "zustand";
import type { PdfExportPreset } from "@/services/tauri-api";

export type ExportHistoryFormat = "pdf" | "html" | "png" | "docx" | "epub";

export interface LastExportRecord {
  format: ExportHistoryFormat;
  targetPath: string;
  preset?: PdfExportPreset;
  exportedAt: number;
}

export function resolveExportDocKey(filePath: string | null, tabId: string): string {
  return filePath ? `file:${filePath}` : `tab:${tabId}`;
}

export function getExportFileName(targetPath: string): string {
  const parts = targetPath.split(/[\\/]/);
  return parts[parts.length - 1] || targetPath;
}

interface ExportHistoryState {
  records: Record<string, LastExportRecord>;
  recordExport: (
    filePath: string | null,
    tabId: string,
    record: Omit<LastExportRecord, "exportedAt">,
  ) => void;
  getLastExport: (filePath: string | null, tabId: string) => LastExportRecord | null;
  clearHistory: () => void;
}

/**
 * In-memory per-document export history for the current session.
 * Intentionally non-persistent so "Export and Overwrite Previous" only ever targets
 * paths explicitly authorized by the user through a Save Dialog during this session.
 */
export const useExportHistoryStore = create<ExportHistoryState>((set, get) => ({
  records: {},

  recordExport(filePath, tabId, record) {
    const entry: LastExportRecord = {
      ...record,
      exportedAt: Date.now(),
    };
    const key = resolveExportDocKey(filePath, tabId);
    const tabKey = `tab:${tabId}`;
    set((state) => ({
      records: {
        ...state.records,
        [key]: entry,
        [tabKey]: entry,
      },
    }));
  },

  getLastExport(filePath, tabId) {
    const { records } = get();
    if (filePath) {
      const byPath = records[`file:${filePath}`];
      if (byPath) return byPath;
    }
    return records[`tab:${tabId}`] ?? null;
  },

  clearHistory() {
    set({ records: {} });
  },
}));
