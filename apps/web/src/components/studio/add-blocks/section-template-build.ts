import {
  createEmptyDocument,
  getPreviewParams,
  getSectionTemplate,
  ROOT_BLOCK_ID,
  type AddSectionOperation,
  type Block,
  type BlockId,
  type EmailDocument,
  type GlobalStyles,
  type RandomFn,
} from "@flock/email-sdk";
import { fillPreviewImages, type PreviewImagePool } from "./preview-image-fill";

/*
  One builder for a gallery template, shared by everything that shows or
  inserts it: the gallery thumbnail, the canvas hover ghost, and the click
  and drop inserts. Because all four go through buildSectionTemplatePreviewDoc
  with the same params and the same image pool, the section a user adds is
  the section they were shown — same sample copy, same photos in the same
  slots.
*/

/*
  Instantiate `templateId` into a minimal one-section document under
  `globals`. Null when the template does not exist or will not build.
*/
export function buildSectionTemplatePreviewDoc(args: {
  templateId: string;
  globals: GlobalStyles | undefined;
  /*
    The user's own images to show in place of the template's samples.
  */
  imagePool?: PreviewImagePool;
  /*
    Randomness source for the block ids — injectable for tests.
  */
  random?: RandomFn;
}): EmailDocument | null {
  const template = getSectionTemplate(args.templateId);
  if (template === undefined) {
    return null;
  }
  /*
    The gallery builds from sample values rather than from content someone
    supplied — a hero with no button or a footer with no address line would
    misrepresent the template to whoever is browsing for one.
    `getPreviewParams` fills exactly the params the schema deliberately
    leaves undefaulted, so the section shows the button and the address that
    a model-written draft only gets when asked for.
  */
  const parsedParams = template.paramsSchema.safeParse(getPreviewParams(template));
  if (!parsedParams.success) {
    return null;
  }
  let built: ReturnType<typeof template.build>;
  try {
    built = template.build({ params: parsedParams.data, random: args.random });
  } catch {
    return null;
  }
  const doc = createEmptyDocument();
  const emptyRoot = doc[ROOT_BLOCK_ID];
  if (emptyRoot === undefined || emptyRoot.type !== "root") {
    return null;
  }
  doc[ROOT_BLOCK_ID] = {
    ...emptyRoot,
    childrenIds: [built.section.id],
    properties: { globals: args.globals ?? {} },
  };
  doc[built.section.id] = built.section;
  for (const child of built.children) {
    doc[child.id] = child;
  }
  return args.imagePool === undefined
    ? doc
    : fillPreviewImages({
        doc,
        pool: args.imagePool,
        isHeaderTemplate: template.category === "header",
      });
}

/*
  Rebuild attempts when generated ids collide with the target document —
  the same bound scaffoldSection's resolver uses (vanishingly rare).
*/
const MAX_BUILD_ATTEMPTS = 5;

/*
  The subtree under `blockId`, parents before children (addSection's order).
*/
function collectDescendants(doc: EmailDocument, blockId: BlockId): Block[] {
  const block = doc[blockId];
  if (block === undefined) {
    return [];
  }
  return (block.childrenIds as readonly BlockId[]).flatMap((childId) => {
    const child = doc[childId];
    return child === undefined ? [] : [child, ...collectDescendants(doc, childId)];
  });
}

/*
  The gallery's preview of `templateId`, as ONE plain `addSection` op into
  `doc` at root `index`. Every block id is fresh against `doc`: the build is
  retried with new random ids on a collision, as scaffoldSection does. Null
  when the template is unknown, will not build, or ids could not be
  allocated — callers fall back to a scaffoldSection intent.
*/
export function buildSectionTemplateInsertOp(args: {
  doc: EmailDocument;
  templateId: string;
  index: number;
  imagePool: PreviewImagePool;
  random?: RandomFn;
}): AddSectionOperation | null {
  const { doc, templateId, index, imagePool, random } = args;
  for (let attempt = 0; attempt < MAX_BUILD_ATTEMPTS; attempt += 1) {
    /*
      Globals stay on the target document's root; the preview doc's root is
      discarded below.
    */
    const previewDoc = buildSectionTemplatePreviewDoc({
      templateId,
      globals: undefined,
      imagePool,
      random,
    });
    const sectionId = previewDoc?.[ROOT_BLOCK_ID]?.childrenIds[0] as BlockId | undefined;
    const section = sectionId === undefined ? undefined : previewDoc?.[sectionId];
    if (previewDoc === null || section === undefined || section.type !== "section") {
      return null;
    }
    const children = collectDescendants(previewDoc, section.id);
    const isFresh = [section, ...children].every((block) => doc[block.id] === undefined);
    if (isFresh) {
      return { name: "addSection", section, index, children };
    }
  }
  return null;
}
