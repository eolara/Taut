import { nodeViewCtx, prosePluginsCtx, SchemaReady } from "@milkdown/kit/core";
import type { MilkdownPlugin } from "@milkdown/kit/ctx";
import { closeHistory } from "@milkdown/kit/prose/history";
import type { Node as ProseMirrorNode } from "@milkdown/kit/prose/model";
import { Plugin, PluginKey, TextSelection } from "@milkdown/kit/prose/state";
import type { EditorView, NodeView, NodeViewConstructor } from "@milkdown/kit/prose/view";
import { translate } from "@/i18n";
import {
  computeDragWidthPercent,
  parseImageWidthPercent,
  resolveAssetUrl,
  setImageWidthPercent,
  type Platform,
} from "@/services/asset-url";
import { isTauriRuntime, pickLocalImageFile } from "@/services/tauri-api";
import { useEditorStore } from "@/stores/editorStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { isImeComposing } from "./imeSafeRules";
import { inferImageExtension } from "./imagePastePlugin";

export const FOCUS_INLINE_IMAGE_EVENT = "taut:focus-inline-image";
const emptyImageInputKey = new PluginKey("taut-empty-image-input");
const EMPTY_IMAGE_BEFORE_RE = /!\[([^\]]*)\]\($/;
const MAX_WEB_PREVIEW_DATA_URL_BYTES = 2 * 1024 * 1024;

const IMAGE_ICON_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/></svg>`;

const FOLDER_ICON_SVG = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2"/></svg>`;

const SPINNER_ICON_SVG = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="taut-image-spinner" aria-hidden="true"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>`;

export interface ImageProxyOptions {
  getAssetToken: () => string | null;
  getRootAssetToken?: () => string | null;
  getPlatform: () => Platform;
  onSaveImage?: (bytes: number[], ext: string, alt: string) => Promise<string | null>;
}

function readFileAsDataUrl(file: File): Promise<string | null> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : null);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
}

function stripFileExtension(name: string): string {
  return name.replace(/\.[^.]+$/, "").trim();
}

/**
 * Registers an interactive ProseMirror NodeView for Markdown `image` nodes:
 * - When `src` is empty (`![alt]()`), renders a sleek inline image insertion pill with
 *   path/URL input, editable alt text, local file browser button, paste & drag-drop import;
 * - When `src` is populated, renders the resolved image with a right-edge drag-resize handle
 *   (persisted cleanly via `#w=XX%`, Shift-snappable to 25/50/75/100%, single-step Ctrl+Z undo).
 */
export function createImageProxyPlugin(options: ImageProxyOptions): MilkdownPlugin {
  return (ctx) => async () => {
    await ctx.wait(SchemaReady);

    const viewConstructor: NodeViewConstructor = (
      initialNode: ProseMirrorNode,
      view: EditorView,
      getPos: () => number | undefined,
    ): NodeView => {
      let currentNode = initialNode;
      let dragging = false;
      let destroyed = false;
      let activeDragCleanup: (() => void) | null = null;

      // Inline placeholder state (active only when node.attrs.src is empty)
      let placeholderEl: HTMLSpanElement | null = null;
      let altInput: HTMLInputElement | null = null;
      let srcInput: HTMLInputElement | null = null;
      let browseBtn: HTMLButtonElement | null = null;
      let hiddenFileInput: HTMLInputElement | null = null;
      let createdInteractively = false;
      let restoreTextOnCancel = "";
      let pickingFile = false;
      let busyImporting = false;
      let blurTimerId: number | null = null;
      let focusRafId: number | null = null;
      let autoFocusCancelled = false;

      const wrapper = document.createElement("span");
      wrapper.className = "taut-image-frame";
      wrapper.contentEditable = "false";

      const img = document.createElement("img");
      img.className = "taut-image";
      img.loading = "lazy";
      img.draggable = false;

      const handle = document.createElement("button");
      handle.type = "button";
      handle.className = "taut-image-resize-handle taut-no-print";
      handle.dataset.tautImageResize = "true";

      const badge = document.createElement("span");
      badge.className = "taut-image-resize-badge taut-no-print";

      wrapper.appendChild(img);
      wrapper.appendChild(handle);
      wrapper.appendChild(badge);

      const syncLocaleLabels = () => {
        const locale = useSettingsStore.getState().locale;
        handle.setAttribute("aria-label", translate(locale, "image.resizeHandleAria"));
        handle.title = translate(locale, "image.resizeHandleTitle");
        if (placeholderEl) {
          placeholderEl.setAttribute(
            "aria-label",
            translate(locale, "image.inlinePlaceholderAria"),
          );
        }
        if (altInput) {
          altInput.placeholder = translate(locale, "image.inlineAltPlaceholder");
          altInput.setAttribute("aria-label", translate(locale, "insert.imageAlt"));
        }
        if (srcInput) {
          srcInput.placeholder = translate(locale, "image.inlineSrcPlaceholder");
          srcInput.setAttribute("aria-label", translate(locale, "insert.imageSrc"));
        }
        if (browseBtn) {
          const label = translate(locale, "image.browseLocal");
          browseBtn.title = label;
          browseBtn.setAttribute("aria-label", label);
        }
      };

      const syncAltInputWidth = () => {
        if (!altInput) return;
        const textLen = altInput.value.length;
        const placeholderLen = altInput.placeholder.length;
        const chars = Math.max(2, Math.min(20, Math.max(textLen, placeholderLen)));
        altInput.size = chars;
      };

      const setBrowseBusy = (busy: boolean) => {
        busyImporting = busy;
        if (!browseBtn) return;
        browseBtn.disabled = busy;
        browseBtn.dataset.busy = String(busy);
        browseBtn.innerHTML = busy ? SPINNER_ICON_SVG : FOLDER_ICON_SVG;
      };

      const clearTransientTimers = () => {
        autoFocusCancelled = true;
        if (blurTimerId !== null) {
          window.clearTimeout(blurTimerId);
          blurTimerId = null;
        }
        if (focusRafId !== null && typeof cancelAnimationFrame === "function") {
          cancelAnimationFrame(focusRafId);
          focusRafId = null;
        }
      };

      const focusSrcInput = () => {
        if (destroyed || !srcInput || !document.contains(srcInput)) return;
        srcInput.focus();
        const len = srcInput.value.length;
        srcInput.setSelectionRange(len, len);
      };

      const commitImage = (rawSrc: string, rawAlt: string, restoreFocus = true) => {
        if (destroyed || view.isDestroyed) return;
        const trimmedSrc = rawSrc.trim();
        if (!trimmedSrc) return;
        const pos = getPos();
        if (typeof pos !== "number") return;
        const nodeAtPos = view.state.doc.nodeAt(pos);
        if (!nodeAtPos || nodeAtPos.type.name !== "image") return;

        clearTransientTimers();
        const nextAlt = rawAlt.trim();
        const wasInteractive = createdInteractively;
        const savedRestoreText = restoreTextOnCancel;
        const imageType = view.state.schema.nodes.image;

        if (wasInteractive && imageType) {
          // Restore pre-placeholder document silently (`addToHistory: false`) and then insert the
          // finalized image in a single closed history step so one Ctrl+Z cleanly undoes it even
          // after > 500ms spent typing a URL or choosing a local file.
          const restoreTr = savedRestoreText
            ? view.state.tr
                .replaceWith(
                  pos,
                  pos + nodeAtPos.nodeSize,
                  view.state.schema.text(savedRestoreText),
                )
                .setMeta("addToHistory", false)
            : view.state.tr.delete(pos, pos + nodeAtPos.nodeSize).setMeta("addToHistory", false);
          view.dispatch(restoreTr);

          if (view.isDestroyed) return;
          const replaceTo = Math.min(pos + savedRestoreText.length, view.state.doc.content.size);
          const finalNode = imageType.create({
            ...nodeAtPos.attrs,
            src: trimmedSrc,
            alt: nextAlt,
          });
          let commitTr = closeHistory(view.state.tr).replaceWith(pos, replaceTo, finalNode);
          if (restoreFocus) {
            const afterPos = Math.min(pos + finalNode.nodeSize, commitTr.doc.content.size);
            commitTr = commitTr
              .setSelection(TextSelection.near(commitTr.doc.resolve(afterPos)))
              .scrollIntoView();
          }
          view.dispatch(commitTr);
          if (restoreFocus) {
            view.focus();
          }
          return;
        }

        let tr = view.state.tr.setNodeMarkup(pos, undefined, {
          ...nodeAtPos.attrs,
          src: trimmedSrc,
          alt: nextAlt,
        });
        if (restoreFocus) {
          const afterPos = Math.min(pos + nodeAtPos.nodeSize, tr.doc.content.size);
          tr = tr.setSelection(TextSelection.near(tr.doc.resolve(afterPos))).scrollIntoView();
        }
        view.dispatch(tr);
        if (restoreFocus) {
          view.focus();
        }
      };

      const cancelPlaceholder = (restoreFocus = true) => {
        if (destroyed || view.isDestroyed) return;
        const pos = getPos();
        if (typeof pos !== "number") return;
        const nodeAtPos = view.state.doc.nodeAt(pos);
        if (!nodeAtPos || nodeAtPos.type.name !== "image") return;
        if (String(nodeAtPos.attrs.src ?? "").trim().length > 0) return;

        clearTransientTimers();
        let tr = view.state.tr;
        if (restoreTextOnCancel) {
          const textNode = view.state.schema.text(restoreTextOnCancel);
          tr = tr.replaceWith(pos, pos + nodeAtPos.nodeSize, textNode);
          if (restoreFocus) {
            const endPos = Math.min(pos + restoreTextOnCancel.length, tr.doc.content.size);
            tr = tr.setSelection(TextSelection.create(tr.doc, endPos)).scrollIntoView();
          }
        } else {
          tr = tr.delete(pos, pos + nodeAtPos.nodeSize);
          if (restoreFocus) {
            const safePos = Math.max(0, Math.min(pos, tr.doc.content.size));
            tr = tr.setSelection(TextSelection.near(tr.doc.resolve(safePos))).scrollIntoView();
          }
        }
        if (createdInteractively) {
          tr.setMeta("addToHistory", false);
        }
        view.dispatch(tr);
        if (restoreFocus) {
          view.focus();
        }
      };

      const importPickedBytes = async (
        bytes: number[],
        ext: string,
        suggestedAlt: string,
        webFallbackFile?: File,
      ) => {
        if (destroyed || busyImporting) return;
        const nextAlt = altInput?.value.trim() || "" || suggestedAlt;
        setBrowseBusy(true);
        try {
          let resolvedSrc: string | null = null;
          if (options.onSaveImage) {
            resolvedSrc = await options.onSaveImage(bytes, ext, nextAlt || "image");
          }
          if (
            !resolvedSrc &&
            !isTauriRuntime() &&
            webFallbackFile &&
            webFallbackFile.size <= MAX_WEB_PREVIEW_DATA_URL_BYTES
          ) {
            resolvedSrc = await readFileAsDataUrl(webFallbackFile);
          }
          if (destroyed) return;
          if (resolvedSrc) {
            commitImage(resolvedSrc, nextAlt);
          } else {
            focusSrcInput();
          }
        } finally {
          if (!destroyed) {
            setBrowseBusy(false);
          }
        }
      };

      const importBrowserFile = async (file: File) => {
        const ext = inferImageExtension(file);
        if (!ext) return;
        const buffer = await file.arrayBuffer();
        if (destroyed) return;
        const bytes = Array.from(new Uint8Array(buffer));
        const suggestedAlt = file.name ? stripFileExtension(file.name) : "";
        await importPickedBytes(bytes, ext, suggestedAlt, file);
      };

      const handleBrowseClick = async () => {
        if (destroyed || busyImporting) return;
        clearTransientTimers();

        if (isTauriRuntime()) {
          pickingFile = true;
          try {
            const locale = useSettingsStore.getState().locale;
            const picked = await pickLocalImageFile(
              translate(locale, "image.pickerTitle"),
              translate(locale, "image.pickerFilterName"),
            );
            if (destroyed) return;
            if (!picked) {
              focusSrcInput();
              return;
            }
            await importPickedBytes(picked.bytes, picked.ext, picked.suggestedAlt);
          } catch (err) {
            if (!destroyed) {
              useEditorStore.getState().showNotice({
                kind: "error",
                text: err instanceof Error ? err.message : String(err),
              });
              focusSrcInput();
            }
          } finally {
            pickingFile = false;
          }
          return;
        }

        if (!hiddenFileInput) return;
        pickingFile = true;
        hiddenFileInput.value = "";
        const handleWindowFocusAfterPicker = () => {
          window.setTimeout(() => {
            pickingFile = false;
          }, 150);
        };
        window.addEventListener("focus", handleWindowFocusAfterPicker, { once: true });
        hiddenFileInput.click();
      };

      const ensurePlaceholderDom = (initialAlt: string) => {
        if (placeholderEl) {
          if (altInput && document.activeElement !== altInput && altInput.value !== initialAlt) {
            altInput.value = initialAlt;
            syncAltInputWidth();
          }
          return;
        }

        const pill = document.createElement("span");
        pill.className = "taut-image-placeholder taut-no-print";
        pill.dataset.tautImagePlaceholder = "true";
        pill.dataset.testid = "inline-image-placeholder";

        const iconSpan = document.createElement("span");
        iconSpan.className = "taut-image-placeholder-icon";
        iconSpan.setAttribute("aria-hidden", "true");
        iconSpan.innerHTML = IMAGE_ICON_SVG;

        const openBracket = document.createElement("span");
        openBracket.className = "taut-image-placeholder-syntax";
        openBracket.setAttribute("aria-hidden", "true");
        openBracket.textContent = "![";

        const altEl = document.createElement("input");
        altEl.type = "text";
        altEl.className = "taut-image-placeholder-alt";
        altEl.dataset.testid = "inline-image-alt-input";
        altEl.setAttribute("spellcheck", "false");
        altEl.value = initialAlt;

        const midSyntax = document.createElement("span");
        midSyntax.className = "taut-image-placeholder-syntax";
        midSyntax.setAttribute("aria-hidden", "true");
        midSyntax.textContent = "](";

        const srcEl = document.createElement("input");
        srcEl.type = "text";
        srcEl.className = "taut-image-placeholder-src";
        srcEl.dataset.testid = "inline-image-src-input";
        srcEl.setAttribute("spellcheck", "false");
        srcEl.value = "";

        const browseEl = document.createElement("button");
        browseEl.type = "button";
        browseEl.className = "taut-image-placeholder-browse";
        browseEl.dataset.testid = "inline-image-browse-btn";
        browseEl.innerHTML = FOLDER_ICON_SVG;

        const closeParen = document.createElement("span");
        closeParen.className = "taut-image-placeholder-syntax";
        closeParen.setAttribute("aria-hidden", "true");
        closeParen.textContent = ")";

        const fileEl = document.createElement("input");
        fileEl.type = "file";
        fileEl.accept = "image/*";
        fileEl.tabIndex = -1;
        fileEl.className = "sr-only";
        fileEl.dataset.testid = "inline-image-file-input";

        altEl.addEventListener("input", () => {
          syncAltInputWidth();
        });

        altEl.addEventListener("keydown", (e) => {
          if (e.isComposing) return;
          if (e.key === "Enter") {
            e.preventDefault();
            e.stopPropagation();
            if (srcEl.value.trim()) {
              commitImage(srcEl.value, altEl.value);
            } else {
              focusSrcInput();
            }
            return;
          }
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            cancelPlaceholder();
            return;
          }
          if (e.key === "Backspace" && altEl.value.length === 0 && srcEl.value.length === 0) {
            e.preventDefault();
            e.stopPropagation();
            cancelPlaceholder();
          }
        });

        srcEl.addEventListener("keydown", (e) => {
          if (e.isComposing) return;
          if (e.key === "Enter") {
            e.preventDefault();
            e.stopPropagation();
            if (srcEl.value.trim()) {
              commitImage(srcEl.value, altEl.value);
            }
            return;
          }
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            cancelPlaceholder();
            return;
          }
          if (
            e.key === "Backspace" &&
            srcEl.value.length === 0 &&
            srcEl.selectionStart === 0 &&
            srcEl.selectionEnd === 0
          ) {
            e.preventDefault();
            e.stopPropagation();
            if (altEl.value.length === 0) {
              cancelPlaceholder();
            } else {
              altEl.focus();
              altEl.setSelectionRange(altEl.value.length, altEl.value.length);
            }
          }
        });

        browseEl.addEventListener("mousedown", (e) => {
          e.preventDefault();
        });
        browseEl.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          void handleBrowseClick();
        });

        fileEl.addEventListener("change", () => {
          pickingFile = false;
          const file = fileEl.files?.[0];
          if (!file) {
            focusSrcInput();
            return;
          }
          void importBrowserFile(file);
        });

        pill.addEventListener("paste", (e) => {
          const files = e.clipboardData?.files;
          if (!files || files.length === 0) return;
          for (let i = 0; i < files.length; i++) {
            const f = files[i];
            if (f && inferImageExtension(f)) {
              e.preventDefault();
              e.stopPropagation();
              void importBrowserFile(f);
              return;
            }
          }
        });

        pill.addEventListener("dragover", (e) => {
          if (e.dataTransfer?.types?.includes("Files")) {
            e.preventDefault();
            e.stopPropagation();
            pill.dataset.dragover = "true";
          }
        });

        pill.addEventListener("dragleave", () => {
          delete pill.dataset.dragover;
        });

        pill.addEventListener("drop", (e) => {
          delete pill.dataset.dragover;
          const files = e.dataTransfer?.files;
          if (!files || files.length === 0) return;
          for (let i = 0; i < files.length; i++) {
            const f = files[i];
            if (f && inferImageExtension(f)) {
              e.preventDefault();
              e.stopPropagation();
              void importBrowserFile(f);
              return;
            }
          }
        });

        pill.addEventListener("focusout", () => {
          if (destroyed || pickingFile || busyImporting) return;
          autoFocusCancelled = true;
          if (focusRafId !== null && typeof cancelAnimationFrame === "function") {
            cancelAnimationFrame(focusRafId);
            focusRafId = null;
          }
          if (blurTimerId !== null) {
            window.clearTimeout(blurTimerId);
          }
          blurTimerId = window.setTimeout(() => {
            blurTimerId = null;
            if (destroyed || pickingFile || busyImporting || !placeholderEl) return;
            const active = document.activeElement;
            if (active && placeholderEl.contains(active)) return;
            const draftSrc = srcInput?.value.trim() ?? "";
            // Never call view.focus() from focusout — focus may have intentionally moved to
            // Find & Replace, QuickOpenModal, SettingsModal, or another input control.
            if (draftSrc) {
              commitImage(draftSrc, altInput?.value ?? "", false);
            } else if (createdInteractively) {
              cancelPlaceholder(false);
            }
          }, 0);
        });

        pill.append(iconSpan, openBracket, altEl, midSyntax, srcEl, browseEl, closeParen, fileEl);

        placeholderEl = pill;
        altInput = altEl;
        srcInput = srcEl;
        browseBtn = browseEl;
        hiddenFileInput = fileEl;
        wrapper.appendChild(pill);
        syncLocaleLabels();
        syncAltInputWidth();
      };

      const teardownPlaceholderDom = () => {
        if (!placeholderEl) return;
        clearTransientTimers();
        placeholderEl.remove();
        placeholderEl = null;
        altInput = null;
        srcInput = null;
        browseBtn = null;
        hiddenFileInput = null;
        createdInteractively = false;
        restoreTextOnCancel = "";
      };

      const handleFocusInlineEvent = (event: Event) => {
        if (destroyed) return;
        const custom = event as CustomEvent<{ restoreTextOnCancel?: string }>;
        createdInteractively = true;
        if (typeof custom.detail?.restoreTextOnCancel === "string") {
          restoreTextOnCancel = custom.detail.restoreTextOnCancel;
        }
        const rawAlt = typeof currentNode.attrs.alt === "string" ? currentNode.attrs.alt : "";
        ensurePlaceholderDom(rawAlt);
        if (focusRafId !== null && typeof cancelAnimationFrame === "function") {
          cancelAnimationFrame(focusRafId);
          focusRafId = null;
        }
        autoFocusCancelled = false;
        focusSrcInput();
        queueMicrotask(() => {
          if (!autoFocusCancelled) {
            focusSrcInput();
          }
        });
        if (typeof requestAnimationFrame === "function") {
          focusRafId = requestAnimationFrame(() => {
            focusRafId = null;
            if (!autoFocusCancelled) {
              focusSrcInput();
            }
          });
        }
      };

      wrapper.addEventListener(FOCUS_INLINE_IMAGE_EVENT, handleFocusInlineEvent);

      const unsubscribeLocale = useSettingsStore.subscribe((state, prev) => {
        if (state.locale !== prev.locale) {
          syncLocaleLabels();
          syncAltInputWidth();
        }
      });

      const applyAttrs = (node: ProseMirrorNode) => {
        currentNode = node;
        const rawSrc = typeof node.attrs.src === "string" ? node.attrs.src : "";
        const alt = typeof node.attrs.alt === "string" ? node.attrs.alt : "";
        const title = typeof node.attrs.title === "string" ? node.attrs.title : "";

        if (!rawSrc.trim()) {
          wrapper.dataset.placeholder = "true";
          wrapper.style.width = "";
          img.style.width = "";
          delete img.dataset.widthPercent;
          img.dataset.rawSrc = "";
          img.removeAttribute("src");
          img.alt = alt;
          ensurePlaceholderDom(alt);
          return;
        }

        delete wrapper.dataset.placeholder;
        teardownPlaceholderDom();

        const widthPercent = parseImageWidthPercent(rawSrc);

        img.dataset.rawSrc = rawSrc;
        img.src = resolveAssetUrl(
          rawSrc,
          options.getAssetToken(),
          options.getPlatform(),
          options.getRootAssetToken?.() ?? null,
        );
        img.alt = alt;

        if (!dragging) {
          if (widthPercent !== null) {
            wrapper.style.width = `${widthPercent}%`;
            img.style.width = "100%";
            img.dataset.widthPercent = String(widthPercent);
          } else {
            wrapper.style.width = "";
            img.style.width = "";
            delete img.dataset.widthPercent;
          }
        }

        if (title) {
          img.title = title;
        } else {
          img.removeAttribute("title");
        }
      };

      const onPointerDown = (startEvent: PointerEvent) => {
        if (startEvent.button !== 0) return;
        startEvent.preventDefault();
        startEvent.stopPropagation();

        const proseContainer = wrapper.closest<HTMLElement>(".ProseMirror");
        const containerWidth = proseContainer ? proseContainer.clientWidth : window.innerWidth;
        const startX = startEvent.clientX;
        const startWidthPx =
          img.getBoundingClientRect().width || wrapper.getBoundingClientRect().width;
        if (containerWidth <= 0 || startWidthPx <= 0) return;

        dragging = true;
        wrapper.classList.add("taut-image-resizing");

        let latestPercent = computeDragWidthPercent(
          startWidthPx,
          containerWidth,
          startEvent.shiftKey,
        );
        badge.textContent = `${latestPercent}%`;

        const onPointerMove = (moveEvent: PointerEvent) => {
          moveEvent.preventDefault();
          const deltaX = moveEvent.clientX - startX;
          const nextWidthPx = Math.max(40, startWidthPx + deltaX);
          latestPercent = computeDragWidthPercent(nextWidthPx, containerWidth, moveEvent.shiftKey);
          wrapper.style.width = `${latestPercent}%`;
          img.style.width = "100%";
          badge.textContent = `${latestPercent}%`;
        };

        const detachListeners = () => {
          window.removeEventListener("pointermove", onPointerMove);
          window.removeEventListener("pointerup", finishDrag);
          window.removeEventListener("pointercancel", finishDrag);
          activeDragCleanup = null;
          dragging = false;
          wrapper.classList.remove("taut-image-resizing");
          badge.textContent = "";
        };

        const finishDrag = () => {
          detachListeners();

          const pos = getPos();
          if (typeof pos !== "number") return;
          const rawSrc = typeof currentNode.attrs.src === "string" ? currentNode.attrs.src : "";
          const nextSrc = setImageWidthPercent(rawSrc, latestPercent >= 100 ? null : latestPercent);
          if (nextSrc === rawSrc) {
            applyAttrs(currentNode);
            return;
          }

          const nodeAtPos = view.state.doc.nodeAt(pos);
          if (!nodeAtPos || nodeAtPos.type.name !== "image") return;
          view.dispatch(
            view.state.tr.setNodeMarkup(pos, undefined, {
              ...nodeAtPos.attrs,
              src: nextSrc,
            }),
          );
          view.focus();
        };

        activeDragCleanup = detachListeners;
        window.addEventListener("pointermove", onPointerMove);
        window.addEventListener("pointerup", finishDrag, { once: true });
        window.addEventListener("pointercancel", finishDrag, { once: true });
      };

      handle.addEventListener("pointerdown", onPointerDown);

      syncLocaleLabels();
      applyAttrs(initialNode);

      // If an empty-src image node was just typed interactively (e.g. `![]()` input rule)
      // while the editor has focus, auto-focus its path input without hijacking passive doc loads.
      const startedEmpty = String(initialNode.attrs.src ?? "").trim().length === 0;
      if (startedEmpty && (view.hasFocus() || document.activeElement === view.dom)) {
        createdInteractively = true;
        queueMicrotask(focusSrcInput);
        if (typeof requestAnimationFrame === "function") {
          focusRafId = requestAnimationFrame(() => {
            focusRafId = null;
            focusSrcInput();
          });
        }
      }

      return {
        dom: wrapper,
        update: (updatedNode) => {
          if (updatedNode.type.name !== "image") {
            return false;
          }
          applyAttrs(updatedNode);
          return true;
        },
        stopEvent: (event) => {
          const target = event.target;
          if (!(target instanceof Element)) return false;
          return Boolean(
            target.closest('[data-taut-image-resize="true"]') ||
            target.closest('[data-taut-image-placeholder="true"]'),
          );
        },
        ignoreMutation: () => true,
        destroy: () => {
          destroyed = true;
          clearTransientTimers();
          activeDragCleanup?.();
          unsubscribeLocale();
          wrapper.removeEventListener(FOCUS_INLINE_IMAGE_EVENT, handleFocusInlineEvent);
          handle.removeEventListener("pointerdown", onPointerDown);
          teardownPlaceholderDom();
        },
      };
    };

    const entry: [string, NodeViewConstructor] = ["image", viewConstructor];

    ctx.update(nodeViewCtx, (prev) => [...prev.filter(([id]) => id !== "image"), entry]);
  };
}

/**
 * Converts typing `![]()` or `![alt]()` directly in WYSIWYG into an inline empty-src
 * image placeholder (works seamlessly whether `autoPairSymbols` is enabled or disabled).
 * Must be registered before `autoPairPlugin` so closing `)` is intercepted before auto-skip.
 */
export const emptyImageInputPlugin: MilkdownPlugin = (ctx) => async () => {
  await ctx.wait(SchemaReady);
  const plugin = new Plugin({
    key: emptyImageInputKey,
    props: {
      handleTextInput(view, from, to, text) {
        if (text !== ")" || from !== to || isImeComposing(view)) {
          return false;
        }
        const { state } = view;
        const { $from } = state.selection;
        if ($from.parent.type.spec.code) {
          return false;
        }
        const inlineCodeMark = state.schema.marks.inlineCode;
        if (inlineCodeMark && inlineCodeMark.isInSet($from.marks())) {
          return false;
        }
        const imageType = state.schema.nodes.image;
        if (!imageType) {
          return false;
        }

        const textBefore = $from.parent.textBetween(0, $from.parentOffset, "\n", "\uFFFC");
        const match = EMPTY_IMAGE_BEFORE_RE.exec(textBefore);
        if (!match) {
          return false;
        }

        const alt = match[1] ?? "";
        const replaceFrom = from - match[0].length;
        // Consume an auto-paired trailing `)` right after the caret if present.
        const charAfter =
          to < state.doc.content.size
            ? state.doc.textBetween(to, Math.min(to + 1, state.doc.content.size))
            : "";
        const replaceTo = charAfter === ")" ? to + 1 : to;

        const node = imageType.create({ src: "", alt, title: "" });
        const tr = state.tr
          .replaceWith(replaceFrom, replaceTo, node)
          .setMeta("addToHistory", false)
          .scrollIntoView();
        view.dispatch(tr);

        const dom = view.nodeDOM(replaceFrom);
        if (dom instanceof HTMLElement) {
          dom.dispatchEvent(
            new CustomEvent(FOCUS_INLINE_IMAGE_EVENT, { detail: { restoreTextOnCancel: "" } }),
          );
        }
        return true;
      },
    },
  });
  ctx.update(prosePluginsCtx, (prev) => [...prev, plugin]);
};
