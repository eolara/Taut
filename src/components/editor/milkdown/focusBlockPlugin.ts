import { prosePluginsCtx } from "@milkdown/kit/core";
import type { MilkdownPlugin } from "@milkdown/kit/ctx";
import { Plugin, PluginKey } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet } from "@milkdown/kit/prose/view";

const focusBlockKey = new PluginKey("taut-focus-block");

/**
 * Adds `.taut-active-block` to the top-level document block holding the caret,
 * refines Focus Mode inside lists (`.taut-active-list-container` + `.taut-active-item`),
 * and marks a completely empty single-paragraph document with `.taut-doc-empty`
 * for the subtle CSS-only writing placeholder.
 */
export const focusBlockPlugin: MilkdownPlugin = (ctx) => () => {
  const plugin = new Plugin({
    key: focusBlockKey,
    props: {
      decorations(state) {
        const decorations: Decoration[] = [];
        const { doc } = state;

        if (
          doc.childCount === 1 &&
          doc.firstChild &&
          doc.firstChild.type.name === "paragraph" &&
          doc.firstChild.content.size === 0
        ) {
          decorations.push(
            Decoration.node(0, doc.firstChild.nodeSize, {
              class: "taut-doc-empty",
            }),
          );
        }

        const { $from } = state.selection;
        if ($from.depth >= 1) {
          const topPos = $from.before(1);
          const topNode = doc.nodeAt(topPos);
          if (topNode) {
            const listItemDepths: number[] = [];
            let hasListContainer = false;
            for (let depth = 1; depth <= $from.depth; depth += 1) {
              const name = $from.node(depth).type.name;
              if (name === "bullet_list" || name === "ordered_list") {
                hasListContainer = true;
              } else if (name === "list_item") {
                listItemDepths.push(depth);
              }
            }

            const topClasses =
              hasListContainer && listItemDepths.length > 0
                ? "taut-active-block taut-active-list-container"
                : "taut-active-block";

            decorations.push(
              Decoration.node(topPos, topPos + topNode.nodeSize, {
                class: topClasses,
              }),
            );

            if (listItemDepths.length > 0) {
              const innermostDepth = listItemDepths[listItemDepths.length - 1];
              for (const depth of listItemDepths) {
                const itemPos = $from.before(depth);
                const itemNode = doc.nodeAt(itemPos);
                if (!itemNode) continue;
                decorations.push(
                  Decoration.node(itemPos, itemPos + itemNode.nodeSize, {
                    class:
                      depth === innermostDepth ? "taut-active-item" : "taut-active-item-ancestor",
                  }),
                );
              }
            }
          }
        }

        return decorations.length > 0
          ? DecorationSet.create(doc, decorations)
          : DecorationSet.empty;
      },
    },
  });

  ctx.update(prosePluginsCtx, (prev) => [...prev, plugin]);
};
