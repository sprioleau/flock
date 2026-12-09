/* @vitest-environment edge-runtime */
import { register as registerProsemirrorSync } from "@convex-dev/prosemirror-sync/test";
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import schema from "@convex/schema";

/*
  A brand scan started from the chat leaves its card in the conversation on
  every device and after a reload. Chat turns used to store text only, so the
  card (drawn from the viewer's latest scan job) vanished anywhere else. The
  turn that asked for the scan now keeps a reference to the job, and the
  transcript resolves it to the job and the kit it produced.
*/
const modules = import.meta.glob([
  "../../../../../../convex/**/*.{ts,js}",
  "!**/*.d.ts",
  "!**/*.test.ts",
]);

function createBackend() {
  const backend = convexTest(schema, modules);
  registerProsemirrorSync(backend);
  return backend;
}

type Backend = ReturnType<typeof createBackend>;

const SESSION_ID = "chat-artifacts-session";
const OTHER_DEVICE_SESSION_ID = "chat-artifacts-other-device";

async function createCanvas(t: Backend): Promise<Id<"canvases">> {
  const { canvasId } = await t.mutation(api.documents.createDocument, { sessionId: SESSION_ID });
  return canvasId;
}

async function runBrandScan(t: Backend, sessionId: string = SESSION_ID) {
  const jobId = await t.mutation(api.brandKitGeneration.start, {
    sessionId,
    sourceUrl: "https://acme.test",
  });
  const brandKitId = await t.run(async (ctx) =>
    ctx.db.insert("brandKits", {
      sessionId,
      name: "Acme",
      fonts: { heading: "Arial", body: "Arial" },
      variations: [],
      createdAtMs: Date.now(),
      updatedAtMs: Date.now(),
    }),
  );
  await t.mutation(api.brandKitGeneration.complete, { sessionId, jobId, brandKitId });
  return { jobId, brandKitId };
}

async function persistBrandRequestTurn(
  t: Backend,
  {
    canvasId,
    jobId,
    turnId = "user:brand",
  }: { canvasId: Id<"canvases">; jobId: Id<"brandKitGenerationJobs">; turnId?: string },
) {
  return t.mutation(api.chat.persistFinalizedTurn, {
    canvasId,
    sessionId: SESSION_ID,
    turnId,
    idempotencyKey: turnId,
    role: "user",
    content: "Make a brand kit from acme.test",
    artifacts: [{ kind: "brandKit", jobId }],
  });
}

describe("a chat turn keeps the brand kit it produced", () => {
  it("returns the scan and its kit with the turn, to any viewer of the canvas", async () => {
    const t = createBackend();
    const canvasId = await createCanvas(t);
    const { jobId, brandKitId } = await runBrandScan(t);

    await persistBrandRequestTurn(t, { canvasId, jobId });

    const turns = await t.query(api.chat.listTurns, {
      canvasId,
      sessionId: OTHER_DEVICE_SESSION_ID,
    });
    expect(turns).toHaveLength(1);
    expect(turns[0]!.artifacts).toEqual([
      {
        kind: "brandKit",
        jobId,
        job: expect.objectContaining({
          sourceUrl: "https://acme.test",
          status: "succeeded",
          brandKitId,
        }),
        brandKit: expect.objectContaining({ kitId: brandKitId, name: "Acme" }),
      },
    ]);
  });

  it("says the kit is gone once it has been deleted", async () => {
    const t = createBackend();
    const canvasId = await createCanvas(t);
    const { jobId, brandKitId } = await runBrandScan(t);
    await persistBrandRequestTurn(t, { canvasId, jobId });

    await t.run(async (ctx) => ctx.db.delete(brandKitId));

    const turns = await t.query(api.chat.listTurns, { canvasId, sessionId: SESSION_ID });
    expect(turns[0]!.artifacts).toEqual([
      expect.objectContaining({ kind: "brandKit", jobId, brandKit: null }),
    ]);
  });

  it("still loads turns saved without artifacts, exactly as before", async () => {
    const t = createBackend();
    const canvasId = await createCanvas(t);
    await t.mutation(api.chat.persistFinalizedTurn, {
      canvasId,
      sessionId: SESSION_ID,
      turnId: "user:plain",
      idempotencyKey: "user:plain",
      role: "user",
      content: "Make the headline shorter",
    });

    const turns = await t.query(api.chat.listTurns, { canvasId, sessionId: SESSION_ID });
    expect(turns).toHaveLength(1);
    expect(turns[0]).not.toHaveProperty("artifacts");
    expect(turns[0]!.content).toBe("Make the headline shorter");
  });

  it("refuses to attach somebody else's scan to a turn", async () => {
    const t = createBackend();
    const canvasId = await createCanvas(t);
    const { jobId } = await runBrandScan(t, OTHER_DEVICE_SESSION_ID);

    await expect(persistBrandRequestTurn(t, { canvasId, jobId })).rejects.toThrow();
    expect(await t.query(api.chat.listTurns, { canvasId, sessionId: SESSION_ID })).toEqual([]);
  });
});
