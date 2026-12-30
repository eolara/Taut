import { nodeViewCtx, SchemaReady } from "@milkdown/kit/core";
import type { MilkdownPlugin } from "@milkdown/kit/ctx";
import type { Node as ProseMirrorNode } from "@milkdown/kit/prose/model";
import type { EditorView, NodeView, NodeViewConstructor } from "@milkdown/kit/prose/view";
import { translate } from "@/i18n";
import {
  computeDragWidthPercent,
  parseImageWidthPercent,
  resolveAssetUrl,
  setImageWidthPercent,
  type Platform,
} from "@/services/asset-url";
import { useSettingsStore } from "@/stores/settingsStore";

export interface ImageProxyOptions {
  getAssetToken: () => string | null;
  getRootAssetToken?: () => string | null;
  getPlatform: () => Platform;
}

/**
 * Registers an interactive ProseMirror NodeView for Markdown `image` nodes:
 * - Maps relative paths to platform-specific `taut-img` URLs without mutating `node.attrs.src`
 * - Renders a subtle right-edge drag handle for WYSIWYG resizing (persisted cleanly via `#w=XX%`,
 *   Shift-snappable to 25/50/75/100%, and undoable in a single Ctrl+Z step)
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
      let activeDragCleanup: (() => void) | null = null;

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
      const syncHandleLocale = () => {
        const locale = useSettingsStore.getState().locale;
        handle.setAttribute("aria-label", translate(locale, "image.resizeHandleAria"));
        handle.title = translate(locale, "image.resizeHandleTitle");
      };
      syncHandleLocale();
      const unsubscribeLocale = useSettingsStore.subscribe((state, prev) => {
        if (state.locale !== prev.locale) {
          syncHandleLocale();
        }
      });

      const badge = document.createElement("span");
      badge.className = "taut-image-resize-badge taut-no-print";

      wrapper.appendChild(img);
      wrapper.appendChild(handle);
      wrapper.appendChild(badge);

      const applyAttrs = (node: ProseMirrorNode) => {
        currentNode = node;
        const rawSrc = typeof node.attrs.src === "string" ? node.attrs.src : "";
        const alt = typeof node.attrs.alt === "string" ? node.attrs.alt : "";
        const title = typeof node.attrs.title === "string" ? node.attrs.title : "";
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

      applyAttrs(initialNode);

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
          return (
            target instanceof Element && Boolean(target.closest('[data-taut-image-resize="true"]'))
          );
        },
        destroy: () => {
          activeDragCleanup?.();
          unsubscribeLocale();
          handle.removeEventListener("pointerdown", onPointerDown);
        },
      };
    };

    const entry: [string, NodeViewConstructor] = ["image", viewConstructor];

    ctx.update(nodeViewCtx, (prev) => [...prev.filter(([id]) => id !== "image"), entry]);
  };
}
