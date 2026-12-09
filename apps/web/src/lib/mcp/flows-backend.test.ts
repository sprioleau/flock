// @vitest-environment edge-runtime
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import schema from "@convex/schema";
import { MOCK_BRAND_KIT } from "@/lib/brand-kit";

/*
  The flow and brand kit functions the MCP tools rely on, run through the
  real Convex code with convex-test: who may read, change and delete a flow,
  what a delete takes with it, and that a kit can be read by id only by its
  owner.
*/

const modules = import.meta.glob([
  "../../../../../convex/**/*.{ts,js}",
  "!**/*.d.ts",
  "!**/*.test.ts",
]);

const OWNER = "session-flow-owner";
const STRANGER = "session-flow-stranger";

function createBackend() {
  return convexTest(schema, modules);
}

type Backend = ReturnType<typeof createBackend>;

async function createFlowWithRun(t: Backend): Promise<Id<"flows">> {
  const flowId = await t.mutation(api.flows.createFlow, { sessionId: OWNER, title: "Spring" });
  const flow = await t.query(api.flows.getFlow, { flowKey: flowId, sessionId: OWNER });
  const promptNode = flow?.graph.nodes.find((node) => node.kind === "prompt");
  if (promptNode === undefined) {
    throw new Error("the starter flow has no prompt node");
  }
  await t.mutation(api.flows.recordRun, {
    flowId,
    nodeId: promptNode.id,
    status: "succeeded",
    resolvedPrompt: "Write a headline",
    outputItems: [{ value: "Hello" }],
    modelId: "test-model",
    isMockRun: true,
    creditCost: 0,
  });
  return flowId;
}

describe("flow ownership", () => {
  it("shows a flow only to its owner", async () => {
    const t = createBackend();
    const flowId = await createFlowWithRun(t);
    const asOwner = await t.query(api.flows.getFlow, { flowKey: flowId, sessionId: OWNER });
    expect(asOwner?.title).toBe("Spring");
    expect(await t.query(api.flows.getFlow, { flowKey: flowId, sessionId: STRANGER })).toBeNull();
    expect(await t.query(api.flows.getFlow, { flowKey: flowId })).toBeNull();
  });

  it("refuses to edit or rename someone else's flow and leaves it as it was", async () => {
    const t = createBackend();
    const flowId = await createFlowWithRun(t);
    const before = await t.query(api.flows.getFlow, { flowKey: flowId, sessionId: OWNER });
    const nodeId = before!.graph.nodes[0]!.id;

    await expect(
      t.mutation(api.flows.dispatch, { flowId, sessionId: STRANGER, name: "renameNode", input: { id: nodeId, title: "Hijack" } }),
    ).rejects.toThrow("This flow no longer exists.");
    await expect(t.mutation(api.flows.renameFlow, { flowId, sessionId: STRANGER, title: "Hijack" })).rejects.toThrow(
      "This flow no longer exists.",
    );
    await expect(t.mutation(api.flows.renameFlow, { flowId, title: "No identity" })).rejects.toThrow();

    const after = await t.query(api.flows.getFlow, { flowKey: flowId, sessionId: OWNER });
    expect(after).toEqual(before);
  });

  it("lets the owner edit and rename, which is what the canvas does", async () => {
    const t = createBackend();
    const flowId = await createFlowWithRun(t);
    const before = await t.query(api.flows.getFlow, { flowKey: flowId, sessionId: OWNER });
    const nodeId = before!.graph.nodes[0]!.id;

    const result = await t.mutation(api.flows.dispatch, {
      flowId,
      sessionId: OWNER,
      name: "renameNode",
      input: { id: nodeId, title: "Brief" },
    });
    expect(result).toEqual({ isOk: true });
    await t.mutation(api.flows.renameFlow, { flowId, sessionId: OWNER, title: "Summer" });
    const after = await t.query(api.flows.getFlow, { flowKey: flowId, sessionId: OWNER });
    expect(after?.title).toBe("Summer");
    expect(after?.graph.nodes.find((node) => node.id === nodeId)?.title).toBe("Brief");
  });

  it("still records a run without a session, because the run route has no identity of its own", async () => {
    const t = createBackend();
    const flowId = await createFlowWithRun(t);
    const runs = await t.run(async (ctx) => await ctx.db.query("flowRuns").collect());
    expect(runs).toHaveLength(1);
    expect(runs[0]?.flowId).toBe(flowId);
  });
});

describe("deleteFlow", () => {
  it("removes the flow with its nodes, wires and run records, and nothing else", async () => {
    const t = createBackend();
    const doomed = await createFlowWithRun(t);
    const kept = await createFlowWithRun(t);

    const result = await t.mutation(api.flows.deleteFlow, { flowId: doomed, sessionId: OWNER });
    expect(result.isComplete).toBe(true);
    expect(result.deletedRunCount).toBe(1);
    expect(result.deletedNodeCount).toBeGreaterThan(0);

    const rows = await t.run(async (ctx) => ({
      flows: await ctx.db.query("flows").collect(),
      nodes: await ctx.db.query("flowNodes").collect(),
      edges: await ctx.db.query("flowEdges").collect(),
      runs: await ctx.db.query("flowRuns").collect(),
    }));
    expect(rows.flows.map((row) => row._id)).toEqual([kept]);
    expect(rows.nodes.every((row) => row.flowId === kept)).toBe(true);
    expect(rows.edges.every((row) => row.flowId === kept)).toBe(true);
    expect(rows.runs.every((row) => row.flowId === kept)).toBe(true);
    expect(rows.nodes.length).toBeGreaterThan(0);
  });

  it("refuses someone else's flow and deletes nothing", async () => {
    const t = createBackend();
    const flowId = await createFlowWithRun(t);
    await expect(t.mutation(api.flows.deleteFlow, { flowId, sessionId: STRANGER })).rejects.toThrow(
      "This flow no longer exists.",
    );
    await expect(t.mutation(api.flows.deleteFlow, { flowId })).rejects.toThrow();
    const flows = await t.run(async (ctx) => await ctx.db.query("flows").collect());
    expect(flows).toHaveLength(1);
  });
});

describe("getBrandKitById", () => {
  function kitInput(name: string) {
    return {
      name,
      fonts: { heading: "Georgia, serif", body: "Helvetica, sans-serif" },
      variations: [0, 2].map((index, position) => ({
        id: position === 0 ? "classic-light" : "midnight",
        name: position === 0 ? "Classic Light" : "Midnight",
        globals: { ...MOCK_BRAND_KIT.variations[index]!.globals },
      })),
    };
  }

  it("returns the owner's kit in the active-kit shape, for a kit that is not the active one", async () => {
    const t = createBackend();
    await t.mutation(api.brandKits.saveBrandKit, { sessionId: OWNER, brandKit: kitInput("Acme") });
    const kits = await t.query(api.brandKits.listBrandKits, { sessionId: OWNER });
    const active = await t.query(api.brandKits.getActiveBrandKit, { sessionId: OWNER });
    const byId = await t.query(api.brandKits.getBrandKitById, { sessionId: OWNER, kitId: kits[0]!.kitId });
    expect(byId).toEqual(active);
    expect(byId?.variations.map((variation) => variation.name)).toEqual(["Classic Light", "Midnight"]);
  });

  it("answers null to anyone but the owner", async () => {
    const t = createBackend();
    await t.mutation(api.brandKits.saveBrandKit, { sessionId: OWNER, brandKit: kitInput("Acme") });
    const kits = await t.query(api.brandKits.listBrandKits, { sessionId: OWNER });
    expect(await t.query(api.brandKits.getBrandKitById, { sessionId: STRANGER, kitId: kits[0]!.kitId })).toBeNull();
  });
});
