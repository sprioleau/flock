// @vitest-environment edge-runtime
import { register as registerProsemirrorSync } from "@convex-dev/prosemirror-sync/test";
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "@convex/_generated/api";
import schema from "@convex/schema";

/*
  The studio opens a new canvas on the three Flock demo emails, and only the
  studio: the seed is opt-in, so tests, flows and drafts added to an existing
  canvas keep the single starter draft they always got.
*/
const modules = import.meta.glob(["../../../../../convex/**/*.{ts,js}", "!**/*.d.ts", "!**/*.test.ts"]);

describe("Flock starter seed", () => {
  it("opens a new studio canvas on the three Flock emails in order", async () => {
    const backend = convexTest(schema, modules);
    registerProsemirrorSync(backend);
    const { canvasId } = await backend.mutation(api.documents.createDocument, {
      sessionId: "session_seed",
      shouldSeedFlockStarters: true,
    });
    const drafts = await backend.query(api.documents.listDocumentsByCanvas, { canvasId });
    expect(drafts.map((draft) => draft.name)).toEqual(["Meet Flock", "Agents on review", "Flows"]);
  });

  it("keeps one starter draft when the caller does not ask for the Flock seed", async () => {
    const backend = convexTest(schema, modules);
    registerProsemirrorSync(backend);
    const { canvasId } = await backend.mutation(api.documents.createDocument, { sessionId: "session_plain" });
    const drafts = await backend.query(api.documents.listDocumentsByCanvas, { canvasId });
    expect(drafts.map((draft) => draft.name)).toEqual(["Draft 1"]);
  });

  it("adds a single draft to an existing canvas even with the flag set", async () => {
    const backend = convexTest(schema, modules);
    registerProsemirrorSync(backend);
    const { canvasId } = await backend.mutation(api.documents.createDocument, {
      sessionId: "session_seed",
      shouldSeedFlockStarters: true,
    });
    await backend.mutation(api.documents.createDocument, {
      sessionId: "session_seed",
      canvasId,
      name: "Draft 4",
      shouldSeedFlockStarters: true,
    });
    const drafts = await backend.query(api.documents.listDocumentsByCanvas, { canvasId });
    expect(drafts).toHaveLength(4);
  });
});
