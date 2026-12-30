import {
  ROOT_BLOCK_ID,
  inflate,
  resolveBlockStyles,
  resolveColumnStylesInRow,
  resolveSectionStylesInFlow,
  resolveSurfaceGlobals,
  type Block,
  type BlockId,
  type EmailDocument,
  type EmailTreeNode,
  type GlobalStyles,
  type SectionBlock,
} from "@flock/email-sdk";
import { getIsJsonEqual } from "./text-runs";

/*
  Theme defaults by omission (level 2).

  A stored property whose value is exactly what the block would get without
  it (from the theme, the section's surface, the row's gutter or the block
  type's renderer default) is left out of the level 2 view. Whether a value
  is redundant is decided by the SDK's own style resolver, the function the
  renderer draws every block with: the property is dropped from a copy of
  the block and the resolved styles are compared. Nothing about the defaults
  is written down here, so a renderer change can never make this module lie.

  Only the properties below are ever candidates: they are the ones the
  resolver fully accounts for (src, alt, widths and the like are content and
  always shown). The tests render every bench fixture and every section
  template to HTML with and without the omitted properties and require the
  bytes to match.
*/

const PADDING = ["paddingTop", "paddingBottom", "paddingLeft", "paddingRight"] as const;

const OMITTABLE_BY_TYPE: Readonly<Record<string, readonly string[]>> = {
  section: ["innerBackgroundColor", "outerBackgroundColor", ...PADDING],
  row: [...PADDING],
  column: ["verticalAlign", ...PADDING],
  text: ["textColor", "textAlign", ...PADDING],
  button: [
    "backgroundColor",
    "textColor",
    "borderRadius",
    "borderSize",
    "borderColor",
    "borderStyle",
    "horizontalPadding",
    "verticalPadding",
    "fontFamily",
    "fontSize",
    "fontWeight",
    "letterSpacing",
    "align",
    ...PADDING,
  ],
  image: ["align", "borderRadius", "borderWidth", "borderStyle", "borderColor", ...PADDING],
  divider: ["color", "thickness", ...PADDING],
  link: ["textColor", "fontFamily", "fontSize", "isUnderlined", "align", ...PADDING],
  code: ["theme", "shouldShowLineNumbers", ...PADDING],
};

export interface BlockRenderContext {
  /*
    The globals the renderer hands this block (surface-adjusted under a
    band or inverse section).
  */
  globals: GlobalStyles | undefined;
  /*
    The tree node of the row around a column.
  */
  parentRow?: EmailTreeNode;
  previousSection?: SectionBlock;
  nextSection?: SectionBlock;
  /*
    The raw document globals (sections resolve against these).
  */
  documentGlobals: GlobalStyles | undefined;
}

function withoutProperties({ block, names }: { block: Block; names: readonly string[] }): Block {
  const properties = { ...(block.properties as Record<string, unknown>) };
  for (const name of names) delete properties[name];
  return { ...block, properties } as Block;
}

/*
  Everything the renderer derives from one block's properties.
*/
function resolveEverything({ block, context }: { block: Block; context: BlockRenderContext }): unknown {
  if (block.type === "section") {
    return {
      own: resolveSectionStylesInFlow({
        globals: context.documentGlobals,
        section: block,
        previousSection: context.previousSection,
      }),
      childGlobals: resolveSurfaceGlobals({ globals: context.documentGlobals, section: block }),
      next:
        context.nextSection === undefined
          ? null
          : resolveSectionStylesInFlow({
              globals: context.documentGlobals,
              section: context.nextSection,
              previousSection: block,
            }),
    };
  }
  if (block.type === "column" && context.parentRow !== undefined) {
    const row: EmailTreeNode = {
      ...context.parentRow,
      children: context.parentRow.children.map((child) =>
        child.block.id === block.id ? { ...child, block } : child,
      ),
    };
    return resolveColumnStylesInRow({ globals: context.globals, row, column: block });
  }
  const resolved = resolveBlockStyles(context.globals, block) as unknown as Record<string, unknown>;
  if (block.type !== "text") return resolved;
  /*
    A text block resolves a style for every node type; only the ones its
    content holds are drawn.
  */
  const nodeKeys = new Set(
    ((block.properties.text as { content?: { type: string; attrs?: { level?: number } }[] }).content ?? []).map(
      (node) => (node.type === "heading" ? `heading${node.attrs?.level ?? 1}` : "paragraph"),
    ),
  );
  return Object.fromEntries(
    Object.entries(resolved).filter(
      ([key]) => !["heading1", "heading2", "heading3", "paragraph"].includes(key) || nodeKeys.has(key),
    ),
  );
}

/*
  The resolved styles the renderer uses for a block (what `pad` prints).
*/
export function resolveRenderedStyles({
  block,
  context,
}: {
  block: Block;
  context: BlockRenderContext;
}): Record<string, unknown> {
  const everything = resolveEverything({ block, context }) as Record<string, unknown>;
  return block.type === "section" ? (everything.own as Record<string, unknown>) : everything;
}

/*
  Names of the stored properties that change nothing the renderer draws.
*/
export function getOmittablePropertyNames({
  block,
  context,
}: {
  block: Block;
  context: BlockRenderContext;
}): Set<string> {
  const candidates = (OMITTABLE_BY_TYPE[block.type] ?? []).filter(
    (name) => (block.properties as Record<string, unknown>)[name] !== undefined,
  );
  if (candidates.length === 0) return new Set();
  const baseline = resolveEverything({ block, context });
  const omittable = candidates.filter((name) =>
    getIsJsonEqual(resolveEverything({ block: withoutProperties({ block, names: [name] }), context }), baseline),
  );
  /*
    Each was checked alone; confirm they can all go together.
  */
  const isJointlyRedundant = getIsJsonEqual(
    resolveEverything({ block: withoutProperties({ block, names: omittable }), context }),
    baseline,
  );
  return new Set(isJointlyRedundant ? omittable : []);
}

/*
  The render context of every block in the document, walked the way the
  renderer walks it.
*/
export function buildRenderContexts(doc: EmailDocument): Map<BlockId, BlockRenderContext> {
  const contexts = new Map<BlockId, BlockRenderContext>();
  const root = doc[ROOT_BLOCK_ID];
  if (root === undefined) return contexts;
  const documentGlobals = (root.properties as { globals?: GlobalStyles }).globals;
  const tree = inflate(doc);
  const walk = ({
    node,
    globals,
    parentRow,
  }: {
    node: EmailTreeNode;
    globals: GlobalStyles | undefined;
    parentRow?: EmailTreeNode;
  }) => {
    const { block } = node;
    contexts.set(block.id, {
      ...(contexts.get(block.id) ?? {}),
      globals,
      documentGlobals,
      ...(parentRow === undefined ? {} : { parentRow }),
    });
    const childGlobals = block.type === "section" ? resolveSurfaceGlobals({ globals, section: block }) : globals;
    for (const child of node.children) {
      walk({ node: child, globals: childGlobals, ...(block.type === "row" ? { parentRow: node } : {}) });
    }
  };
  tree.children.forEach((sectionNode, index) => {
    const previous = tree.children[index - 1]?.block;
    const next = tree.children[index + 1]?.block;
    contexts.set(sectionNode.block.id, {
      globals: documentGlobals,
      documentGlobals,
      ...(previous?.type === "section" ? { previousSection: previous } : {}),
      ...(next?.type === "section" ? { nextSection: next } : {}),
    });
    walk({ node: sectionNode, globals: documentGlobals });
  });
  return contexts;
}
