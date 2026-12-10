// @vitest-environment edge-runtime
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import schema from "@convex/schema";

/*
  personaFindings: the "outdated" status. Stale findings are kept as
  history (never deleted, never pending again), only open rows move to
  outdated, and an outdated issue may be raised again, unlike a dismissed one.
*/

const modules = import.meta.glob([
  "../../../../../convex/**/*.{ts,js}",
  "!**/*.d.ts",
  "!**/*.test.ts",
]);

function createBackend() {
  return convexTest(schema, modules);
}

type Backend = ReturnType<typeof createBackend>;

function finding(patternKey: string, title = `Finding ${patternKey}`) {
  return {
    personaSlug: "stylist",
    personaName: "Styling Recommender",
    personaColor: "#7c3aed",
    patternKey,
    title,
    description: "The button could be centered.",
    targetBlockNames: ["the button labeled 'Shop now'"],
    targetBlockIds: ["btn_1"],
    ops: [{ name: "updateBlockProperties", blockId: "btn_1", properties: { align: "center" } }],
    targetSnapshots: { btn_1: "{}" },
  };
}

async function setup(t: Backend, patternKeys: string[]) {
  const { documentId } = await t.mutation(api.documents.createDocument, {
    sessionId: "outdated-findings-session",
    shouldSeedEmpty: true,
  });
  await t.mutation(api.personaFindings.recordFindings, {
    documentId,
    findings: patternKeys.map((patternKey) => finding(patternKey)),
  });
  const open = await t.query(api.personaFindings.listOpenFindings, { documentId });
  const idByKey = new Map(open.map((row) => [row.patternKey, row.findingId]));
  return {
    documentId,
    idOf: (patternKey: string) => idByKey.get(patternKey) as Id<"personaFindings">,
  };
}

async function statusOf(t: Backend, findingId: Id<"personaFindings">) {
  return await t.run(async (ctx) => (await ctx.db.get(findingId))?.status ?? null);
}

describe("personaFindings outdated status", () => {
  it("accepts outdated in the schema and lists it in the history feed", async () => {
    const t = createBackend();
    const { documentId, idOf } = await setup(t, ["a"]);
    await t.run(async (ctx) => {
      await ctx.db.patch(idOf("a"), { status: "outdated", outdatedAtMs: 1 });
    });

    const history = await t.query(api.personaFindings.listFindingsForDocument, { documentId });
    expect(history.map((row) => row.status)).toEqual(["outdated"]);
    expect(await t.query(api.personaFindings.listOpenFindings, { documentId })).toEqual([]);
  });

  it("pruneStaleFindings marks stale open rows outdated instead of deleting them", async () => {
    const t = createBackend();
    const { documentId, idOf } = await setup(t, ["stale", "fresh"]);

    await t.mutation(api.personaFindings.pruneStaleFindings, {
      documentId,
      findingIds: [idOf("stale")],
    });

    const row = await t.run(async (ctx) => await ctx.db.get(idOf("stale")));
    expect(row).toMatchObject({ status: "outdated" });
    expect(typeof row?.outdatedAtMs).toBe("number");
    const open = await t.query(api.personaFindings.listOpenFindings, { documentId });
    expect(open.map((item) => item.patternKey)).toEqual(["fresh"]);
    const history = await t.query(api.personaFindings.listFindingsForDocument, { documentId });
    expect(history.find((item) => item.findingId === idOf("stale"))?.status).toBe("outdated");
  });

  it("only moves open rows to outdated and never overwrites applied or dismissed", async () => {
    const t = createBackend();
    const { documentId, idOf } = await setup(t, ["applied", "dismissed", "open"]);
    await t.mutation(api.personaFindings.markFindingApplied, {
      findingId: idOf("applied"),
      appliedBatchId: "batch_1",
    });
    await t.mutation(api.personaFindings.dismissFinding, { findingId: idOf("dismissed") });

    for (const key of ["applied", "dismissed", "open"]) {
      await t.mutation(api.personaFindings.markFindingOutdated, { findingId: idOf(key) });
    }
    await t.mutation(api.personaFindings.pruneStaleFindings, {
      documentId,
      findingIds: [idOf("applied"), idOf("dismissed")],
    });

    expect(await statusOf(t, idOf("applied"))).toBe("applied");
    expect(await statusOf(t, idOf("dismissed"))).toBe("dismissed");
    expect(await statusOf(t, idOf("open"))).toBe("outdated");
  });

  it("is idempotent: a second report keeps the first timestamp", async () => {
    const t = createBackend();
    const { idOf } = await setup(t, ["a"]);
    await t.mutation(api.personaFindings.markFindingOutdated, { findingId: idOf("a") });
    const first = await t.run(async (ctx) => await ctx.db.get(idOf("a")));
    await t.mutation(api.personaFindings.markFindingOutdated, { findingId: idOf("a") });
    const second = await t.run(async (ctx) => await ctx.db.get(idOf("a")));

    expect(second?.status).toBe("outdated");
    expect(second?.outdatedAtMs).toBe(first?.outdatedAtMs);
    expect(second?.updatedAtMs).toBe(first?.updatedAtMs);
  });

  it("lets a human apply or dismissal that raced the outdated verdict still land", async () => {
    const t = createBackend();
    const { idOf } = await setup(t, ["applied", "dismissed"]);
    await t.mutation(api.personaFindings.markFindingOutdated, { findingId: idOf("applied") });
    await t.mutation(api.personaFindings.markFindingOutdated, { findingId: idOf("dismissed") });

    await t.mutation(api.personaFindings.markFindingApplied, {
      findingId: idOf("applied"),
      appliedBatchId: "batch_1",
    });
    await t.mutation(api.personaFindings.dismissFinding, { findingId: idOf("dismissed") });

    expect(await statusOf(t, idOf("applied"))).toBe("applied");
    expect(await statusOf(t, idOf("dismissed"))).toBe("dismissed");
  });

  it("allows an outdated issue to be raised again, unlike a dismissed one", async () => {
    const t = createBackend();
    const { documentId, idOf } = await setup(t, ["outdated", "dismissed"]);
    await t.mutation(api.personaFindings.markFindingOutdated, { findingId: idOf("outdated") });
    await t.mutation(api.personaFindings.dismissFinding, { findingId: idOf("dismissed") });

    await t.mutation(api.personaFindings.recordFindings, {
      documentId,
      findings: [finding("outdated", "Raised again"), finding("dismissed", "Raised again")],
    });

    const open = await t.query(api.personaFindings.listOpenFindings, { documentId });
    expect(open.map((row) => [row.patternKey, row.title])).toEqual([["outdated", "Raised again"]]);
    expect(open[0]?.findingId).not.toBe(idOf("outdated"));
    expect(await statusOf(t, idOf("outdated"))).toBe("outdated");
  });

  it("keeps at most 24 outdated rows per document, deleting the oldest", async () => {
    const t = createBackend();
    const keys = Array.from({ length: 12 }, (_, index) => `k${index}`);
    const { documentId } = await setup(t, keys);
    const firstBatch = await t.query(api.personaFindings.listOpenFindings, { documentId });
    await t.mutation(api.personaFindings.pruneStaleFindings, {
      documentId,
      findingIds: firstBatch.map((row) => row.findingId),
    });
    for (const round of [1, 2]) {
      await t.mutation(api.personaFindings.recordFindings, {
        documentId,
        findings: keys.map((key) => finding(`${key}-${round}`)),
      });
      const open = await t.query(api.personaFindings.listOpenFindings, { documentId });
      await t.mutation(api.personaFindings.pruneStaleFindings, {
        documentId,
        findingIds: open.map((row) => row.findingId),
      });
    }

    const remaining = await t.run(async (ctx) =>
      ctx.db
        .query("personaFindings")
        .withIndex("by_documentId_and_status", (q) =>
          q.eq("documentId", documentId).eq("status", "outdated"),
        )
        .collect(),
    );
    expect(remaining).toHaveLength(24);
    expect(remaining.some((row) => firstBatch.some((first) => first.findingId === row._id))).toBe(false);
  });
});
