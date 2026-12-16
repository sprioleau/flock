import { encodeBlockProperties, getComponentImageUrls } from "@flock/email-sdk";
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

/*
  Component data (a definition on the root row, an instance's overrides) is
  stored as JSON strings so a row stays far under Convex's 16-level nesting
  limit; model/emailDocuments.ts assembleEmailDocument decodes it. Every
  other block's properties are stored as they are.
*/
async function syncComponentImageRefs(
  ctx: MutationCtx,
  args: { documentId: Id<"documents">; blockId: string; properties: Record<string, unknown> },
): Promise<void> {
  const urls = new Set(getComponentImageUrls({ properties: args.properties }));
  const existing = await ctx.db
    .query("componentImageRefs")
    .withIndex("by_documentId_and_blockId", (q) => q.eq("documentId", args.documentId).eq("blockId", args.blockId))
    .collect();
  for (const row of existing) {
    if (urls.has(row.url)) urls.delete(row.url);
    else await ctx.db.delete(row._id);
  }
  for (const url of urls) {
    await ctx.db.insert("componentImageRefs", { documentId: args.documentId, blockId: args.blockId, url });
  }
}

export async function insertBlockRow(
  ctx: MutationCtx,
  args: BlockRowFields & { documentId: Id<"documents">; blockId: string },
): Promise<Id<"blocks">> {
  const imageSrc = getBlockImageSrc(args);
  const rowId = await ctx.db.insert("blocks", {
    documentId: args.documentId,
    blockId: args.blockId,
    type: args.type,
    parentId: args.parentId,
    childrenIds: args.childrenIds,
    properties: encodeBlockProperties(args.properties),
    ...(imageSrc === undefined ? {} : { imageSrc }),
  });
  await syncComponentImageRefs(ctx, args);
  return rowId;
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
  await ctx.db.patch(rowId, {
    ...fields,
    properties: encodeBlockProperties(fields.properties),
    imageSrc: getBlockImageSrc(fields),
  });
  const row = await ctx.db.get(rowId);
  if (row !== null) await syncComponentImageRefs(ctx, { documentId: row.documentId, blockId: row.blockId, properties: fields.properties });
}

/*
  Delete a block row and the component image references it held.
*/
export async function deleteBlockRow(ctx: MutationCtx, row: Doc<"blocks">): Promise<void> {
  await ctx.db.delete(row._id);
  const refs = await ctx.db
    .query("componentImageRefs")
    .withIndex("by_documentId_and_blockId", (q) => q.eq("documentId", row.documentId).eq("blockId", row.blockId))
    .collect();
  for (const ref of refs) await ctx.db.delete(ref._id);
}
