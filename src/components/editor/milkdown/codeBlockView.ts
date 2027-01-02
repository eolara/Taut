import { nodeViewCtx, SchemaReady } from "@milkdown/kit/core";
import type { MilkdownPlugin } from "@milkdown/kit/ctx";
import { redo, undo } from "@milkdown/kit/prose/history";
import type { Node as ProseMirrorNode } from "@milkdown/kit/prose/model";
import type { EditorView, NodeView, NodeViewConstructor } from "@milkdown/kit/prose/view";
import { translate } from "@/i18n";
import { useSettingsStore } from "@/stores/settingsStore";
import {
  BLOCK_COPY_EVENT,
  BLOCK_DELETE_EVENT,
  CODE_BLOCK_FOCUS_EVENT,
  createBlockCopyButton,
  deleteBlockNode,
  exitBlockNode,
  setCopyButtonState,
} from "./blockNodeUtils";
import {
  createEmbeddedCodeMirror,
  filterCodeBlockLanguages,
  normalizeLanguageAlias,
  sanitizeCodeLanguageInput,
  type LanguageOption,
} from "./cmCodeBlockLoader";
import { undoLastInputRule } from "./ergonomicsPlugin";
import { renderMermaidSvg } from "./mermaidLoader";
import { getSearchMatchesForBlock, SEARCH_HIGHLIGHT_CHANGED_EVENT } from "./searchHighlightPlugin";

export const MAX_CONCURRENT_CM_INSTANCES = 16;
const DEHYDRATE_DISTANCE_PX = 1400;
const VIEWPORT_ROOT_MARGIN = "350px 0px";

interface ManagedCodeBlockEntry {
  wrapper: HTMLElement;
  isIntersecting: boolean;
  lastTouchedAt: number;
  canDehydrate: () => boolean;
  onViewportEnter: () => void;
  dehydrate: () => void;
}

const entryByElement = new WeakMap<Element, ManagedCodeBlockEntry>();
const mountedCmEntries = new Set<ManagedCodeBlockEntry>();
let sharedViewportObserver: IntersectionObserver | null = null;

function getViewportDistance(el: HTMLElement): number {
  const viewportHeight = typeof window !== "undefined" ? window.innerHeight || 900 : 900;
  const rect = el.getBoundingClientRect();
  if (rect.bottom < 0) return -rect.bottom;
  if (rect.top > viewportHeight) return rect.top - viewportHeight;
  return 0;
}

function evictDistantCodeMirrorInstances(): void {
  if (mountedCmEntries.size <= MAX_CONCURRENT_CM_INSTANCES) return;

  const candidates: Array<{ entry: ManagedCodeBlockEntry; distance: number }> = [];
  for (const entry of mountedCmEntries) {
    if (!entry.isIntersecting && entry.canDehydrate()) {
      candidates.push({ entry, distance: getViewportDistance(entry.wrapper) });
    }
  }

  candidates.sort((a, b) => {
    const aFar = a.distance >= DEHYDRATE_DISTANCE_PX ? 1 : 0;
    const bFar = b.distance >= DEHYDRATE_DISTANCE_PX ? 1 : 0;
    if (aFar !== bFar) return bFar - aFar;
    if (a.distance !== b.distance) return b.distance - a.distance;
    return a.entry.lastTouchedAt - b.entry.lastTouchedAt;
  });

  for (const candidate of candidates) {
    if (mountedCmEntries.size <= MAX_CONCURRENT_CM_INSTANCES) break;
    candidate.entry.dehydrate();
  }
}

function getSharedViewportObserver(): IntersectionObserver | null {
  if (typeof IntersectionObserver === "undefined") {
    sharedViewportObserver = null;
    return null;
  }
  if (sharedViewportObserver && !(sharedViewportObserver instanceof IntersectionObserver)) {
    sharedViewportObserver = null;
  }
  if (!sharedViewportObserver) {
    sharedViewportObserver = new IntersectionObserver(
      (entries) => {
        const now = Date.now();
        for (const ioEntry of entries) {
          const managed = entryByElement.get(ioEntry.target);
          if (!managed) continue;
          managed.isIntersecting = ioEntry.isIntersecting;
          if (ioEntry.isIntersecting) {
            managed.lastTouchedAt = now;
            managed.onViewportEnter();
          }
        }
        evictDistantCodeMirrorInstances();
      },
      { root: null, rootMargin: VIEWPORT_ROOT_MARGIN, threshold: 0 },
    );
  }
  return sharedViewportObserver;
}

/**
 * Registers an enhanced ProseMirror NodeView for fenced `code_block` nodes:
 * - Minimalist Typora-style surface: zero permanent top header, overlays hidden at rest
 * - Top-right borderless copy icon + Mermaid preview toggle on hover/focus
 * - Bottom-right editable language combobox with live autocomplete (supports arbitrary languages)
 * - Lazy-loaded CodeMirror 6 embedded editor with on-demand syntax highlighting
 * - Right-click context menu deletion + empty-block Backspace escape
 */
export const codeBlockViewPlugin: MilkdownPlugin = (ctx) => async () => {
  await ctx.wait(SchemaReady);

  const viewConstructor: NodeViewConstructor = (
    initialNode: ProseMirrorNode,
    view: EditorView,
    getPos: () => number | undefined,
  ): NodeView => {
    let currentNode = initialNode;
    let currentRawLang = sanitizeCodeLanguageInput(String(initialNode.attrs.language ?? ""));
    let currentLang = normalizeLanguageAlias(currentRawLang);
    let mermaidEditing = initialNode.textContent.trim().length === 0;
    let destroyed = false;
    let mermaidRenderToken = 0;
    let copiedFeedbackActive = false;
    let copyResetTimer: number | null = null;
    let menuOpen = false;
    let filteredSuggestions: LanguageOption[] = [];
    let activeSuggestionIdx = -1;

    type EmbeddedCmHandle = Awaited<ReturnType<typeof createEmbeddedCodeMirror>>;
    let cmHandle: EmbeddedCmHandle | null = null;
    let pendingCmHandle: EmbeddedCmHandle | null = null;
    let cmMounting = false;
    let fallbackTextarea: HTMLTextAreaElement | null = null;
    let fallbackComposing = false;
    let pendingFocusEdge: "start" | "end" | null = null;
    let userLeftFallback = false;
    let focusRafId: number | null = null;
    let dehydrateHeightRafId: number | null = null;
    let lastSearchMatchCount = 0;
    let observingViewport = false;

    const tr = (key: Parameters<typeof translate>[1]) =>
      translate(useSettingsStore.getState().locale, key);

    const wrapper = document.createElement("div");
    wrapper.className = "taut-code-block";
    wrapper.dataset.language = currentLang;
    wrapper.dataset.copied = "false";
    wrapper.contentEditable = "false";
    wrapper.setAttribute("spellcheck", "false");

    // Embedded CodeMirror host + fallback pre while lazy CM6 loads
    const editorHost = document.createElement("div");
    editorHost.className = "taut-code-block-editor";

    const fallbackPre = document.createElement("pre");
    fallbackPre.className = "taut-code-block-fallback";
    fallbackPre.textContent = initialNode.textContent;
    editorHost.appendChild(fallbackPre);

    // Mermaid live diagram surface
    const mermaidPreview = document.createElement("div");
    mermaidPreview.className = "taut-mermaid-preview";

    const deleteSelf = () => {
      if (destroyed) return;
      const pos = getPos();
      if (typeof pos === "number") {
        deleteBlockNode(view, pos, currentNode.nodeSize);
      }
    };

    const exitSelf = (direction: "before" | "after"): boolean => {
      if (destroyed) return false;
      const pos = getPos();
      if (typeof pos !== "number") return false;
      return exitBlockNode(view, pos, currentNode.nodeSize, direction);
    };

    const delegateOuterUndo = (): boolean => {
      if (destroyed) return false;
      const handled =
        undoLastInputRule(view.state, view.dispatch) || undo(view.state, view.dispatch);
      if (handled && !view.isDestroyed) {
        view.focus();
      }
      return handled;
    };

    const delegateOuterRedo = (): boolean => {
      if (destroyed) return false;
      const handled = redo(view.state, view.dispatch);
      if (handled && !view.isDestroyed) {
        view.focus();
      }
      return handled;
    };

    const copySelf = () => {
      void navigator.clipboard?.writeText(currentNode.textContent).then(() => {
        if (destroyed) return;
        copiedFeedbackActive = true;
        wrapper.dataset.copied = "true";
        syncLabels();
        if (copyResetTimer !== null) {
          window.clearTimeout(copyResetTimer);
        }
        copyResetTimer = window.setTimeout(() => {
          copyResetTimer = null;
          if (!destroyed) {
            copiedFeedbackActive = false;
            wrapper.dataset.copied = "false";
            syncLabels();
          }
        }, 1400);
      });
    };

    // Floating top-right overlay (hidden at rest, fades in on hover/focus)
    const topOverlay = document.createElement("div");
    topOverlay.className = "taut-code-block-overlay-top taut-no-print";

    const toggleMermaidBtn = document.createElement("button");
    toggleMermaidBtn.type = "button";
    toggleMermaidBtn.className = "taut-code-block-pill";
    toggleMermaidBtn.addEventListener("mousedown", (e) => e.preventDefault());

    const copyBtn = createBlockCopyButton(tr("block.copy"), copySelf);

    topOverlay.appendChild(toggleMermaidBtn);
    topOverlay.appendChild(copyBtn);

    // Floating bottom-right Typora-style editable language combobox with autocomplete
    const bottomOverlay = document.createElement("div");
    bottomOverlay.className = "taut-code-block-overlay-bottom taut-no-print";

    const langCombo = document.createElement("div");
    langCombo.className = "taut-code-block-lang-combo";

    const langInput = document.createElement("input");
    langInput.type = "text";
    langInput.className = "taut-code-block-lang";
    langInput.spellcheck = false;
    langInput.autocomplete = "off";
    langInput.setAttribute("role", "combobox");
    langInput.setAttribute("aria-autocomplete", "list");
    langInput.setAttribute("aria-expanded", "false");
    langInput.value = currentRawLang;

    const langMenu = document.createElement("ul");
    langMenu.className = "taut-code-block-lang-menu";
    langMenu.setAttribute("role", "listbox");
    langMenu.style.display = "none";

    langCombo.appendChild(langInput);
    langCombo.appendChild(langMenu);
    bottomOverlay.appendChild(langCombo);

    wrapper.appendChild(editorHost);
    wrapper.appendChild(mermaidPreview);
    wrapper.appendChild(topOverlay);
    wrapper.appendChild(bottomOverlay);

    const syncLabels = () => {
      const langPlaceholder = tr("block.codeLanguage");
      toggleMermaidBtn.textContent = mermaidEditing ? tr("block.preview") : tr("block.edit");
      setCopyButtonState(copyBtn, copiedFeedbackActive, tr("block.copy"), tr("block.copied"));
      langInput.placeholder = langPlaceholder;
      langInput.setAttribute("aria-label", langPlaceholder);
    };

    const commitCodeToDoc = (nextCode: string) => {
      const pos = getPos();
      if (typeof pos !== "number") return;
      if (nextCode === currentNode.textContent) return;

      const from = pos + 1;
      const to = pos + currentNode.nodeSize - 1;
      const trDoc = view.state.tr;
      if (nextCode.length > 0) {
        trDoc.replaceWith(from, to, view.state.schema.text(nextCode));
      } else {
        trDoc.delete(from, to);
      }
      // Keep in-block character history owned by embedded CodeMirror 6 so emptying
      // CM6's undo stack delegates cleanly back to outer ProseMirror block history.
      trDoc.setMeta("addToHistory", false);
      view.dispatch(trDoc);
    };

    const syncSearchHighlights = () => {
      if (destroyed) return;
      const pos = getPos();
      const ranges = typeof pos === "number" ? getSearchMatchesForBlock(view, pos) : [];
      lastSearchMatchCount = ranges.length;
      if (cmHandle) {
        cmHandle.setSearchHighlights(ranges);
      } else if (ranges.length > 0 && (currentLang !== "mermaid" || mermaidEditing)) {
        ensureCodeMirrorMounted();
      }
    };

    const clearPendingFocusRaf = () => {
      if (focusRafId !== null && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(focusRafId);
        focusRafId = null;
      }
    };

    const clearDehydrateHeightRaf = () => {
      if (dehydrateHeightRafId !== null && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(dehydrateHeightRafId);
        dehydrateHeightRafId = null;
      }
    };

    const dehydrateCodeMirror = () => {
      if (destroyed || !cmHandle) return;
      const currentHeight = editorHost.getBoundingClientRect().height;
      fallbackPre.textContent = currentNode.textContent;
      if (currentHeight > 0) {
        editorHost.style.minHeight = `${Math.round(currentHeight)}px`;
      }
      cmHandle.destroy();
      cmHandle = null;
      mountedCmEntries.delete(managedEntry);
      if (!fallbackPre.isConnected && !fallbackTextarea) {
        editorHost.appendChild(fallbackPre);
      }
      clearDehydrateHeightRaf();
      if (typeof requestAnimationFrame === "function") {
        dehydrateHeightRafId = requestAnimationFrame(() => {
          dehydrateHeightRafId = null;
          if (!destroyed && !cmHandle) {
            editorHost.style.minHeight = "";
          }
        });
      }
    };

    const managedEntry: ManagedCodeBlockEntry = {
      wrapper,
      isIntersecting: false,
      lastTouchedAt: Date.now(),
      canDehydrate: () => {
        if (!cmHandle || destroyed) return false;
        if (cmHandle.view.hasFocus || cmHandle.view.composing || fallbackComposing) return false;
        if (wrapper.contains(document.activeElement)) return false;
        if (lastSearchMatchCount > 0) return false;
        if (currentLang === "mermaid" && mermaidEditing) return false;
        return true;
      },
      onViewportEnter: () => {
        if (destroyed) return;
        if (currentLang !== "mermaid" || mermaidEditing) {
          ensureCodeMirrorMounted();
        }
      },
      dehydrate: dehydrateCodeMirror,
    };

    const completeCodeMirrorHandoff = (handle: EmbeddedCmHandle) => {
      if (destroyed) {
        handle.destroy();
        return;
      }
      pendingCmHandle = null;
      clearDehydrateHeightRaf();
      editorHost.style.minHeight = "";
      handle.view.dom.style.display = "";
      clearPendingFocusRaf();
      let handoffTarget: "start" | "end" | number | null =
        !userLeftFallback && pendingFocusEdge ? pendingFocusEdge : null;

      if (fallbackTextarea) {
        const buffered = fallbackTextarea.value;
        const caret = fallbackTextarea.selectionStart ?? buffered.length;
        const wasFocused = document.activeElement === fallbackTextarea;
        fallbackTextarea.remove();
        fallbackTextarea = null;
        fallbackComposing = false;
        if (buffered !== handle.view.state.doc.toString()) {
          handle.setCode(buffered);
          commitCodeToDoc(buffered);
        }
        if (wasFocused) {
          handoffTarget = caret;
        }
      } else {
        fallbackPre.remove();
      }

      cmHandle = handle;
      managedEntry.lastTouchedAt = Date.now();
      mountedCmEntries.add(managedEntry);
      pendingFocusEdge = null;
      void handle.setLanguage(currentLang);
      syncSearchHighlights();
      if (handoffTarget !== null) {
        handle.focusAt(handoffTarget);
      }
      evictDistantCodeMirrorInstances();
    };

    const focusBlockAt = (edge: "start" | "end") => {
      if (destroyed) return;
      if (currentLang === "mermaid" && !mermaidEditing) {
        mermaidEditing = true;
        syncModeUi();
      }
      if (cmHandle) {
        cmHandle.focusAt(edge);
        return;
      }

      // While CodeMirror 6 mounts asynchronously (~10-80ms on cold load), immediately focus
      // a styled temporary textarea so fast typing (e.g. ```ts + Enter + code) never drops a key.
      pendingFocusEdge = edge;
      userLeftFallback = false;
      if (!fallbackTextarea) {
        const ta = document.createElement("textarea");
        ta.className = "taut-code-block-fallback taut-code-block-fallback-input";
        ta.setAttribute("spellcheck", "false");
        const initialFallbackValue = currentNode.textContent;
        ta.value = initialFallbackValue;
        ta.rows = Math.max(1, ta.value.split("\n").length);

        ta.addEventListener("input", () => {
          const val = ta.value;
          ta.rows = Math.max(1, val.split("\n").length);
          commitCodeToDoc(val);
          if (currentLang === "mermaid") {
            renderMermaid(val);
          }
        });

        ta.addEventListener("compositionstart", () => {
          fallbackComposing = true;
        });

        ta.addEventListener("compositionend", () => {
          fallbackComposing = false;
          if (pendingCmHandle && !destroyed) {
            const readyHandle = pendingCmHandle;
            pendingCmHandle = null;
            queueMicrotask(() => {
              if (!destroyed && !cmHandle) {
                completeCodeMirrorHandoff(readyHandle);
              } else if (destroyed) {
                readyHandle.destroy();
              }
            });
          }
        });

        ta.addEventListener("blur", () => {
          userLeftFallback = true;
          pendingFocusEdge = null;
          clearPendingFocusRaf();
          if (fallbackComposing) {
            fallbackComposing = false;
            if (pendingCmHandle && !destroyed) {
              const readyHandle = pendingCmHandle;
              pendingCmHandle = null;
              completeCodeMirrorHandoff(readyHandle);
            }
          }
        });

        ta.addEventListener("keydown", (e) => {
          if (e.isComposing) return;
          if ((e.ctrlKey || e.metaKey) && !e.altKey) {
            const lowerKey = e.key.toLowerCase();
            if (lowerKey === "z" && !e.shiftKey && ta.value === initialFallbackValue) {
              if (delegateOuterUndo()) {
                e.preventDefault();
                e.stopPropagation();
                return;
              }
            } else if (
              (lowerKey === "y" || (lowerKey === "z" && e.shiftKey)) &&
              ta.value === initialFallbackValue
            ) {
              if (delegateOuterRedo()) {
                e.preventDefault();
                e.stopPropagation();
                return;
              }
            }
          }
          if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
            e.preventDefault();
            e.stopPropagation();
            exitSelf("after");
            return;
          }
          if (
            e.key === "Backspace" &&
            !e.ctrlKey &&
            !e.metaKey &&
            !e.altKey &&
            !e.shiftKey &&
            ta.value.length === 0
          ) {
            e.preventDefault();
            e.stopPropagation();
            deleteSelf();
            return;
          }
          if (
            e.key === "ArrowUp" &&
            !e.ctrlKey &&
            !e.metaKey &&
            !e.altKey &&
            !e.shiftKey &&
            ta.selectionStart === ta.selectionEnd &&
            !ta.value.slice(0, ta.selectionStart).includes("\n")
          ) {
            e.preventDefault();
            e.stopPropagation();
            exitSelf("before");
            return;
          }
          if (
            e.key === "ArrowDown" &&
            !e.ctrlKey &&
            !e.metaKey &&
            !e.altKey &&
            !e.shiftKey &&
            ta.selectionStart === ta.selectionEnd &&
            !ta.value.slice(ta.selectionEnd).includes("\n")
          ) {
            e.preventDefault();
            e.stopPropagation();
            exitSelf("after");
          }
        });

        fallbackPre.replaceWith(ta);
        fallbackTextarea = ta;
      }

      const focusNow = () => {
        if (destroyed || !fallbackTextarea || userLeftFallback) return;
        if (!document.contains(fallbackTextarea)) return;
        fallbackTextarea.focus();
        const caretPos = edge === "end" ? fallbackTextarea.value.length : 0;
        fallbackTextarea.setSelectionRange(caretPos, caretPos);
      };

      focusNow();
      queueMicrotask(focusNow);
      clearPendingFocusRaf();
      if (typeof requestAnimationFrame === "function") {
        focusRafId = requestAnimationFrame(() => {
          focusRafId = null;
          if (
            !userLeftFallback &&
            fallbackTextarea &&
            document.activeElement !== fallbackTextarea
          ) {
            focusNow();
          }
        });
      }
      ensureCodeMirrorMounted();
    };

    fallbackPre.addEventListener("mousedown", (e) => {
      e.preventDefault();
      focusBlockAt("end");
    });

    const ensureCodeMirrorMounted = () => {
      if (cmHandle || pendingCmHandle || cmMounting || destroyed) return;
      cmMounting = true;

      void createEmbeddedCodeMirror({
        parent: editorHost,
        initialCode: fallbackTextarea ? fallbackTextarea.value : currentNode.textContent,
        language: currentLang,
        onChange: (nextCode) => {
          commitCodeToDoc(nextCode);
          if (currentLang === "mermaid") {
            renderMermaid(nextCode);
          }
        },
        onExitBefore: () => exitSelf("before"),
        onExitAfter: () => exitSelf("after"),
        onUndo: delegateOuterUndo,
        onRedo: delegateOuterRedo,
      })
        .then((handle) => {
          cmMounting = false;
          if (destroyed) {
            handle.destroy();
            return;
          }
          // If the user rapidly scrolled past this block before async mount finished and
          // the active CM6 pool is already full, discard it immediately to cap memory.
          const observerAvailable = getSharedViewportObserver() !== null;
          if (
            observerAvailable &&
            !managedEntry.isIntersecting &&
            !pendingFocusEdge &&
            !fallbackTextarea &&
            lastSearchMatchCount === 0 &&
            mountedCmEntries.size >= MAX_CONCURRENT_CM_INSTANCES
          ) {
            handle.destroy();
            return;
          }
          // Defer teardown while a CJK IME composition is active inside the fallback textarea
          // so cold-start CM6 load never interrupts an in-progress candidate commit.
          if (fallbackTextarea && fallbackComposing) {
            handle.view.dom.style.display = "none";
            pendingCmHandle = handle;
            return;
          }
          completeCodeMirrorHandoff(handle);
        })
        .catch(() => {
          cmMounting = false;
        });
    };

    const renderMermaid = (source: string) => {
      const myToken = ++mermaidRenderToken;
      if (!source.trim()) {
        delete mermaidPreview.dataset.rendering;
        mermaidPreview.textContent = "Mermaid diagram (click to edit)";
        return;
      }
      mermaidPreview.dataset.rendering = "true";
      void renderMermaidSvg(source)
        .then((svg) => {
          if (destroyed || myToken !== mermaidRenderToken) return;
          mermaidPreview.innerHTML = svg;
          mermaidPreview.classList.remove("taut-mermaid-error");
          delete mermaidPreview.dataset.rendering;
        })
        .catch((err) => {
          if (destroyed || myToken !== mermaidRenderToken) return;
          mermaidPreview.textContent =
            err instanceof Error ? `Mermaid syntax error: ${err.message}` : "Mermaid render error";
          mermaidPreview.classList.add("taut-mermaid-error");
          delete mermaidPreview.dataset.rendering;
        });
    };

    const syncModeUi = () => {
      const isMermaid = currentLang === "mermaid";
      wrapper.dataset.language = currentLang;
      wrapper.dataset.mermaidPreview = isMermaid && !mermaidEditing ? "true" : "false";
      toggleMermaidBtn.style.display = isMermaid ? "inline-flex" : "none";
      mermaidPreview.style.display = isMermaid ? "flex" : "none";
      editorHost.style.display = !isMermaid || mermaidEditing ? "block" : "none";
      bottomOverlay.style.display = isMermaid && !mermaidEditing ? "none" : "block";
      syncLabels();

      if (!isMermaid || mermaidEditing) {
        const observer = getSharedViewportObserver();
        if (!observer) {
          // Environments without IntersectionObserver (e.g. jsdom unit tests) mount immediately.
          ensureCodeMirrorMounted();
        } else {
          if (!observingViewport) {
            entryByElement.set(wrapper, managedEntry);
            observer.observe(wrapper);
            observingViewport = true;
          }
          if (managedEntry.isIntersecting || (isMermaid && mermaidEditing)) {
            ensureCodeMirrorMounted();
          }
        }
      }
      if (isMermaid) {
        renderMermaid(currentNode.textContent);
      }
    };

    const closeSuggestionMenu = () => {
      menuOpen = false;
      activeSuggestionIdx = -1;
      langMenu.style.display = "none";
      langInput.setAttribute("aria-expanded", "false");
    };

    const commitLanguage = (rawValue: string, options?: { focusEditor?: boolean }) => {
      const sanitized = sanitizeCodeLanguageInput(rawValue);
      const nextNormalized = normalizeLanguageAlias(sanitized);
      langInput.value = sanitized;

      if (sanitized !== currentRawLang) {
        currentRawLang = sanitized;
        currentLang = nextNormalized;
        const pos = getPos();
        if (typeof pos === "number") {
          view.dispatch(
            view.state.tr.setNodeMarkup(pos, undefined, {
              ...currentNode.attrs,
              language: sanitized,
            }),
          );
        }
        void cmHandle?.setLanguage(currentLang);
        syncModeUi();
      }

      closeSuggestionMenu();
      if (options?.focusEditor) {
        if (cmHandle && editorHost.style.display !== "none") {
          cmHandle.view.focus();
        } else {
          view.focus();
        }
      }
    };

    const renderSuggestionMenu = (query: string) => {
      filteredSuggestions = filterCodeBlockLanguages(query);
      if (filteredSuggestions.length === 0) {
        closeSuggestionMenu();
        return;
      }

      if (activeSuggestionIdx >= filteredSuggestions.length) {
        activeSuggestionIdx = 0;
      }

      langMenu.textContent = "";
      filteredSuggestions.forEach((opt, idx) => {
        const li = document.createElement("li");
        li.className = "taut-code-block-lang-option";
        li.setAttribute("role", "option");
        li.dataset.value = opt.value;
        li.setAttribute("aria-selected", String(idx === activeSuggestionIdx));

        const labelSpan = document.createElement("span");
        labelSpan.textContent = opt.label;
        const codeSpan = document.createElement("span");
        codeSpan.className = "taut-code-block-lang-option-id";
        codeSpan.textContent = opt.value;

        li.appendChild(labelSpan);
        li.appendChild(codeSpan);

        li.addEventListener("mousedown", (e) => {
          // Keep input from blurring before click commits the chosen language.
          e.preventDefault();
        });
        li.addEventListener("mouseenter", () => {
          activeSuggestionIdx = idx;
          updateActiveOptionDom();
        });
        li.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          commitLanguage(opt.value, { focusEditor: true });
        });

        langMenu.appendChild(li);
      });

      menuOpen = true;
      langMenu.style.display = "block";
      langInput.setAttribute("aria-expanded", "true");
    };

    const updateActiveOptionDom = () => {
      const items = langMenu.querySelectorAll<HTMLLIElement>(".taut-code-block-lang-option");
      items.forEach((item, idx) => {
        const isActive = idx === activeSuggestionIdx;
        item.setAttribute("aria-selected", String(isActive));
        if (isActive && typeof item.scrollIntoView === "function") {
          item.scrollIntoView({ block: "nearest" });
        }
      });
    };

    langInput.addEventListener("focus", () => {
      langInput.select();
      activeSuggestionIdx = -1;
      renderSuggestionMenu(langInput.value);
    });

    langInput.addEventListener("input", () => {
      activeSuggestionIdx = -1;
      renderSuggestionMenu(langInput.value);
    });

    langInput.addEventListener("keydown", (e) => {
      if (e.isComposing) return;

      if (e.key === "ArrowDown") {
        e.preventDefault();
        e.stopPropagation();
        if (!menuOpen) {
          renderSuggestionMenu(langInput.value);
        }
        if (filteredSuggestions.length > 0) {
          activeSuggestionIdx = (activeSuggestionIdx + 1) % filteredSuggestions.length;
          updateActiveOptionDom();
        }
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        if (!menuOpen) {
          renderSuggestionMenu(langInput.value);
        }
        if (filteredSuggestions.length > 0) {
          activeSuggestionIdx =
            activeSuggestionIdx <= 0 ? filteredSuggestions.length - 1 : activeSuggestionIdx - 1;
          updateActiveOptionDom();
        }
      } else if (e.key === "Tab" && menuOpen && filteredSuggestions.length > 0) {
        const trimmed = langInput.value.trim();
        if (trimmed.length > 0) {
          e.preventDefault();
          e.stopPropagation();
          const chosen =
            activeSuggestionIdx >= 0
              ? filteredSuggestions[activeSuggestionIdx]
              : filteredSuggestions[0];
          if (chosen) {
            commitLanguage(chosen.value, { focusEditor: true });
          }
        }
      } else if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        if (menuOpen && activeSuggestionIdx >= 0 && filteredSuggestions[activeSuggestionIdx]) {
          commitLanguage(filteredSuggestions[activeSuggestionIdx].value, { focusEditor: true });
        } else {
          commitLanguage(langInput.value, { focusEditor: true });
        }
      } else if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        langInput.value = currentRawLang;
        closeSuggestionMenu();
        if (cmHandle && editorHost.style.display !== "none") {
          cmHandle.view.focus();
        } else {
          view.focus();
        }
      }
    });

    langInput.addEventListener("blur", () => {
      commitLanguage(langInput.value);
    });

    toggleMermaidBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      mermaidEditing = !mermaidEditing;
      syncModeUi();
    });

    mermaidPreview.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!mermaidEditing) {
        mermaidEditing = true;
        syncModeUi();
        focusBlockAt("end");
      }
    });

    // Empty-block Backspace escape so users can remove an empty code block with one keypress.
    editorHost.addEventListener(
      "keydown",
      (e) => {
        if (
          e.key === "Backspace" &&
          !e.isComposing &&
          !e.ctrlKey &&
          !e.metaKey &&
          !e.altKey &&
          !e.shiftKey &&
          currentNode.textContent.length === 0
        ) {
          e.preventDefault();
          e.stopPropagation();
          deleteSelf();
        }
      },
      true,
    );

    wrapper.addEventListener(BLOCK_DELETE_EVENT, deleteSelf);
    wrapper.addEventListener(BLOCK_COPY_EVENT, copySelf);
    wrapper.addEventListener(CODE_BLOCK_FOCUS_EVENT, (event) => {
      const custom = event as CustomEvent<{ edge?: "start" | "end" }>;
      focusBlockAt(custom.detail?.edge === "end" ? "end" : "start");
    });
    view.dom.addEventListener(SEARCH_HIGHLIGHT_CHANGED_EVENT, syncSearchHighlights);

    const handleThemeChange = () => {
      if (!destroyed && currentLang === "mermaid") {
        renderMermaid(currentNode.textContent);
      }
    };
    window.addEventListener("taut:theme-changed", handleThemeChange);
    const unsubLocale = useSettingsStore.subscribe((state, prev) => {
      if (!destroyed && state.locale !== prev.locale) {
        syncLabels();
      }
    });

    syncModeUi();

    // Auto-focus newly created empty code blocks (e.g. ```ts + Enter, /code, Ctrl+Shift+K)
    // only when the editor selection actually resides in this block, never on passive doc load.
    const startedEmpty = initialNode.textContent.length === 0;
    if (startedEmpty) {
      const pos = getPos();
      const selectionInsideSelf =
        typeof pos === "number" &&
        view.state.selection.from >= pos &&
        view.state.selection.to <= pos + initialNode.nodeSize;
      if (selectionInsideSelf && (view.hasFocus() || document.activeElement === view.dom)) {
        focusBlockAt("start");
      }
    }

    return {
      dom: wrapper,
      update(updatedNode) {
        if (updatedNode.type.name !== "code_block") {
          return false;
        }
        currentNode = updatedNode;
        const nextRaw = sanitizeCodeLanguageInput(String(updatedNode.attrs.language ?? ""));
        const nextNormalized = normalizeLanguageAlias(nextRaw);
        if (nextRaw !== currentRawLang || nextNormalized !== currentLang) {
          currentRawLang = nextRaw;
          currentLang = nextNormalized;
          if (document.activeElement !== langInput) {
            langInput.value = nextRaw;
          }
          void cmHandle?.setLanguage(nextNormalized);
          syncModeUi();
        }
        if (cmHandle) {
          cmHandle.setCode(updatedNode.textContent, { addToHistory: false });
          syncSearchHighlights();
        } else if (fallbackTextarea) {
          if (document.activeElement !== fallbackTextarea) {
            fallbackTextarea.value = updatedNode.textContent;
            fallbackTextarea.rows = Math.max(1, fallbackTextarea.value.split("\n").length);
          }
        } else {
          fallbackPre.textContent = updatedNode.textContent;
        }
        if (currentLang === "mermaid") {
          renderMermaid(updatedNode.textContent);
        }
        return true;
      },
      destroy() {
        destroyed = true;
        clearPendingFocusRaf();
        clearDehydrateHeightRaf();
        if (copyResetTimer !== null) {
          window.clearTimeout(copyResetTimer);
          copyResetTimer = null;
        }
        if (observingViewport) {
          sharedViewportObserver?.unobserve(wrapper);
          entryByElement.delete(wrapper);
          observingViewport = false;
        }
        mountedCmEntries.delete(managedEntry);
        fallbackTextarea = null;
        fallbackComposing = false;
        view.dom.removeEventListener(SEARCH_HIGHLIGHT_CHANGED_EVENT, syncSearchHighlights);
        window.removeEventListener("taut:theme-changed", handleThemeChange);
        unsubLocale();
        pendingCmHandle?.destroy();
        pendingCmHandle = null;
        cmHandle?.destroy();
        cmHandle = null;
      },
      stopEvent: () => true,
      ignoreMutation: () => true,
    };
  };

  const entry: [string, NodeViewConstructor] = ["code_block", viewConstructor];
  ctx.update(nodeViewCtx, (prev) => [...prev.filter(([id]) => id !== "code_block"), entry]);
};
