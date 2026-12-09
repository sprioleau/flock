import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";

/*
  The ONE place block rows are written. Every insert and every patch of a
  `blocks` row that can change `type` or `properties` goes through here, so the
  denormalized `imageSrc` column (the by_imageSrc index behind the asset delete
  check) cannot drift: callers never compute it, they cannot forget it.

  Writers that must use these helpers: document creation / seeding / HTML
  import / fork (convex/documents.ts), demo brands (convex/demoBrands.ts) and
  the operations commit path (model/emailDocuments.ts commitVersions, which
  history undo / redo / revert / restore all funnel through). The one direct
  `properties` patch outside, prosemirror.ts, only touches text blocks (it
  returns early for any other type), which never carry an imageSrc.
*/

interface BlockRowFields {
  type: Doc<"blocks">["type"];
  parentId: string | null;
  childrenIds: string[];
  properties: Record<string, unknown>;
}

/*
  The value the index column must hold for a block: `properties.src` when this
  is an image block with a string src, else undefined (column absent).
*/
export function getBlockImageSrc(block: {
  type: string;
  properties: Record<string, unknown>;
}): string | undefined {
  if (block.type !== "image") {
    return undefined;
  }
  const { src } = block.properties;
  return typeof src === "string" ? src : undefined;
}

export async function insertBlockRow(
  ctx: MutationCtx,
  args: BlockRowFields & { documentId: Id<"documents">; blockId: string },
): Promise<Id<"blocks">> {
  const imageSrc = getBlockImageSrc(args);
  return await ctx.db.insert("blocks", {
    documentId: args.documentId,
    blockId: args.blockId,
    type: args.type,
    parentId: args.parentId,
    childrenIds: args.childrenIds,
    properties: args.properties,
    ...(imageSrc === undefined ? {} : { imageSrc }),
  });
}

/*
  Replace a row's type/parent/children/properties. Passing `imageSrc:
  undefined` to patch REMOVES the field, so an image turned into a non-image
  (or given a non-string src) leaves the index.
*/
export async function patchBlockRow(
  ctx: MutationCtx,
  rowId: Id<"blocks">,
  fields: BlockRowFields,
): Promise<void> {
  await ctx.db.patch(rowId, { ...fields, imageSrc: getBlockImageSrc(fields) });
}
