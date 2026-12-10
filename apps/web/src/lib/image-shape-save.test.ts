// @vitest-environment edge-runtime
import { register as registerProsemirrorSync } from "@convex-dev/prosemirror-sync/test";
import { emailDocumentSchema, IMAGE_SHAPES, type ImageBlock } from "@flock/email-sdk";
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import schema from "@convex/schema";
import { buildDispatchContext } from "./editor-store";

/*
  Regression: after the image shapes release (leaf, leaf-mirrored, tab, drop,
  soft plus shapeRotation and shapeCorners) every shape edit came back from
  the server as "Block … would not conform to its schema … expected one of
  circle|pill|arch-top|arch-bottom; Unrecognized key: shapeCorners" and the
  editor rolled it back. The browser already had the new schema; the Convex
  deployment still ran a bundle of @flock/email-sdk from before the release.

  These tests drive the real `documents.applyOperations` mutation (the write
  path that rejected the edits) in convex-test's in-memory backend, with the
  two op shapes the property panel sends, and re-read the stored document.
  They pin that the backend's copy of the schema accepts every shape, every
  quarter turn and custom corners. Passing here does not prove production is
  deployed: Convex has to be redeployed whenever the SDK schema changes.
*/
const modules = import.meta.glob(["../../../../convex/**/*.{ts,js}", "!**/*.d.ts", "!**/*.test.ts"]);

const SESSION_ID = "9d0c2b1e-7a4f-4c55-8f0e-2b6a1d3c4e5f";
const CONTEXT = buildDispatchContext({ sessionAuthorId: SESSION_ID });

function createBackend() {
  const backend = convexTest(schema, modules);
  registerProsemirrorSync(backend);
  return backend;
}

type Backend = ReturnType<typeof createBackend>;

async function readDoc(t: Backend, documentId: Id<"documents">) {
  const payload = await t.query(api.documents.getDocument, { documentId });
  expect(payload).not.toBeNull();
  return emailDocumentSchema.parse(payload!.doc);
}

async function seedWithImage(t: Backend): Promise<{ documentId: Id<"documents">; image: ImageBlock }> {
  const { documentId } = await t.mutation(api.documents.createDocument, {
    sessionId: SESSION_ID,
    shouldSeedSample: true,
  });
  const doc = await readDoc(t, documentId);
  const image = Object.values(doc).find((block): block is ImageBlock => block.type === "image");
  if (image === undefined) {
    throw new Error("The sample document has no image block to shape.");
  }
  return { documentId, image };
}

async function readImage({
  t,
  documentId,
  blockId,
}: {
  t: Backend;
  documentId: Id<"documents">;
  blockId: string;
}): Promise<ImageBlock> {
  const block = (await readDoc(t, documentId))[blockId];
  if (block === undefined || block.type !== "image") {
    throw new Error(`Block ${blockId} is no longer an image.`);
  }
  return block;
}

const CORNERS = { topLeft: 12, topRight: 100, bottomRight: 0, bottomLeft: 64 };

describe("image shape edits save through documents.applyOperations", () => {
  it.each(IMAGE_SHAPES)("saves %s with a turn and custom corners (updateBlockProperties)", async (shape) => {
    const t = createBackend();
    const { documentId, image } = await seedWithImage(t);

    const result = await t.mutation(api.documents.applyOperations, {
      documentId,
      ops: [
        {
          name: "updateBlockProperties",
          blockId: image.id,
          properties: { shape, shapeRotation: 90, shapeCorners: CORNERS },
        },
      ],
      context: CONTEXT,
    });

    expect(result.isOk ? null : result.errors).toBeNull();
    const saved = await readImage({ t, documentId, blockId: image.id });
    expect(saved.properties.shape).toBe(shape);
    expect(saved.properties.shapeRotation).toBe(90);
    expect(saved.properties.shapeCorners).toEqual(CORNERS);
  });

  it("saves every quarter turn", async () => {
    const t = createBackend();
    const { documentId, image } = await seedWithImage(t);
    for (const shapeRotation of [0, 90, 180, 270]) {
      const result = await t.mutation(api.documents.applyOperations, {
        documentId,
        ops: [{ name: "updateBlockProperties", blockId: image.id, properties: { shape: "tab", shapeRotation } }],
        context: CONTEXT,
      });
      expect(result.isOk ? null : result.errors, `rotation ${shapeRotation}`).toBeNull();
      expect((await readImage({ t, documentId, blockId: image.id })).properties.shapeRotation).toBe(shapeRotation);
    }
  });

  it("saves the panel's corner-slider edit (a full replaceBlockProperties)", async () => {
    const t = createBackend();
    const { documentId, image } = await seedWithImage(t);

    /*
      A patch that clears a key is sent as replaceBlockProperties with the
      whole merged object (undefined does not survive the Convex transport).
    */
    const result = await t.mutation(api.documents.applyOperations, {
      documentId,
      ops: [
        {
          name: "replaceBlockProperties",
          blockId: image.id,
          properties: { ...image.properties, shape: "leaf", shapeRotation: 270, shapeCorners: CORNERS },
        },
      ],
      context: CONTEXT,
    });

    expect(result.isOk ? null : result.errors).toBeNull();
    const saved = await readImage({ t, documentId, blockId: image.id });
    expect(saved.properties).toMatchObject({ shape: "leaf", shapeRotation: 270, shapeCorners: CORNERS });
  });

  it("still rejects a shape that does not exist, so the test is not vacuous", async () => {
    const t = createBackend();
    const { documentId, image } = await seedWithImage(t);
    const result = await t.mutation(api.documents.applyOperations, {
      documentId,
      ops: [{ name: "updateBlockProperties", blockId: image.id, properties: { shape: "hexagon" } }],
      context: CONTEXT,
    });
    expect(result.isOk).toBe(false);
  });
});
