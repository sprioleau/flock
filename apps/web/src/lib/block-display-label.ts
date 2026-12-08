import type { Block, BlockId, BlockType, EmailDocument } from "@flock/email-sdk";

/*
  Display labels per block type — always full words, never abbreviated or truncated.
*/
export const BLOCK_TYPE_LABELS: Record<BlockType, string> = {
  root: "Email",
  section: "Section",
  row: "Row",
  column: "Column",
  text: "Text",
  button: "Button",
  image: "Image",
  divider: "Divider",
  link: "Link",
  code: "Code",
  spacer: "Spacer",
};

/*
  User-facing display label for a block — the type label for most blocks,
  with one refinement: an image carrying the brand-kit semantic marker
  `properties.role === "logo"` reads "Logo", so logo blocks are identifiable
  at a glance in the canvas chip stack and the property-panel breadcrumb.
  Display-only: the block is still an ordinary image block everywhere else.
*/
export function getBlockDisplayLabel({ block }: { block: Block }): string {
  if (block.type === "image" && block.properties.role === "logo") {
    return "Logo";
  }
  return BLOCK_TYPE_LABELS[block.type];
}

/*
  Label for a block as one step in a path (the canvas breadcrumb bar and the
  block tag), where position matters: a row holding several columns reads
  "Columns", and each of its columns reads "Column 2" style by position.
  A single-column row and its column keep the plain "Row" and "Column".
*/
export function getBlockPathLabel({ block, doc }: { block: Block; doc: EmailDocument }): string {
  if (block.type === "row" && block.childrenIds.length > 1) {
    return "Columns";
  }
  if (block.type === "column" && block.parentId !== null) {
    const siblingIds: readonly BlockId[] = doc[block.parentId]?.childrenIds ?? [];
    if (siblingIds.length > 1) {
      return `Column ${siblingIds.indexOf(block.id) + 1}`;
    }
  }
  return getBlockDisplayLabel({ block });
}
