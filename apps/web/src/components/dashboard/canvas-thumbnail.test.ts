// @vitest-environment edge-runtime
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { register as registerProsemirrorSync } from "@convex-dev/prosemirror-sync/test";
import { api } from "@convex/_generated/api";
import schema from "@convex/schema";

/*
  The card picture (convex/canvases.ts setCanvasThumbnail): a crop must name
  a draft on the same email, and the list hands back what the card renders.
*/
const modules = import.meta.glob([
  "../../../../../convex/**/*.{ts,js}",
  "!**/*.d.ts",
  "!**/*.test.ts",
]);

const SESSION_ID = "3f9a2b1c-4d5e-4f60-9a8b-7c6d5e4f3a2b";

function createBackend() {
  const backend = convexTest(schema, modules);
  registerProsemirrorSync(backend);
  return backend;
}

describe("the email card picture", () => {
  it("lists a chosen draft crop with its offset clamped to the draft", async () => {
    const owner = createBackend().withIdentity({ subject: "user_owner" });
    const { canvasId, documentId } = await owner.mutation(api.documents.createDocument, {
      sessionId: SESSION_ID,
      canvasTitle: "Spring launch",
      name: "Draft 1",
    });

    expect(
      await owner.mutation(api.canvases.setCanvasThumbnail, {
        canvasId,
        sessionId: SESSION_ID,
        thumbnail: { kind: "draftCrop", documentId, offsetY: 1.6 },
      }),
    ).toBe(true);

    const [entry] = await owner.query(api.canvases.listMyCanvases, { sessionId: SESSION_ID });
    expect(entry?.thumbnail).toEqual({ kind: "draftCrop", documentId, offsetY: 1 });
  });

  it("refuses a crop of a draft from another email", async () => {
    const owner = createBackend().withIdentity({ subject: "user_owner" });
    const first = await owner.mutation(api.documents.createDocument, {
      sessionId: SESSION_ID,
      canvasTitle: "First",
      name: "Draft 1",
    });
    const second = await owner.mutation(api.documents.createDocument, {
      sessionId: SESSION_ID,
      canvasTitle: "Second",
      name: "Draft 1",
    });

    expect(
      await owner.mutation(api.canvases.setCanvasThumbnail, {
        canvasId: first.canvasId,
        sessionId: SESSION_ID,
        thumbnail: { kind: "draftCrop", documentId: second.documentId, offsetY: 0 },
      }),
    ).toBe(false);
    const entries = await owner.query(api.canvases.listMyCanvases, { sessionId: SESSION_ID });
    expect(entries.every((entry) => entry.thumbnail === undefined)).toBe(true);
  });
});
