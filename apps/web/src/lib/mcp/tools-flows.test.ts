import { getFunctionName } from "convex/server";
import { describe, expect, it, vi } from "vitest";
import { applyFlowPatch, dispatchFlowAction, type FlowGraph, type FlowItem } from "@flock/flows";
import type { FlowRunServices } from "@/app/api/flows/run/run-node";
import type { McpCaller } from "./caller";
import { createMcpRunServices, editFlow, loadOwnedFlow, runFlow } from "./tools-flows";

/*
  An in-memory Convex for the flow functions these tools call. dispatch and
  recordRun apply the same @flock/flows rules the real mutations do, so a
  multi-step run sees each step's output the way it would in production.
*/
function createFakeConvex({ graph, ownedFlowIds }: { graph: FlowGraph; ownedFlowIds: string[] }) {
  const state = { graph, title: "Test flow" };
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  async function query(reference: unknown, args: Record<string, unknown>) {
    const name = getFunctionName(reference as never);
    calls.push({ name, args });
    if (name === "flows:listMyFlows") {
      return ownedFlowIds.map((flowId) => ({ flowId, title: state.title, updatedAtMs: 1 }));
    }
    if (name === "flows:getFlow") {
      return { flowId: args.flowKey, title: state.title, graph: state.graph };
    }
    if (name === "flows:getLatestRun") {
      return null;
    }
    throw new Error(`Unexpected query ${name}`);
  }
  async function mutation(reference: unknown, args: Record<string, unknown>) {
    const name = getFunctionName(reference as never);
    calls.push({ name, args });
    if (name === "flows:dispatch") {
      const result = dispatchFlowAction({
        graph: state.graph,
        name: args.name as string,
        input: args.input,
        caller: { kind: "human" },
      });
      if (!result.isOk) {
        return { isOk: false, code: result.code, message: result.message };
      }
      state.graph = applyFlowPatch({ graph: state.graph, patch: result.patch });
      return { isOk: true };
    }
    if (name === "flows:recordRun") {
      if (args.status === "succeeded") {
        state.graph = {
          ...state.graph,
          nodes: state.graph.nodes.map((node) =>
            node.id === args.nodeId ? { ...node, output: { items: args.outputItems as FlowItem[] } } : node,
          ),
        };
      }
      return null;
    }
    if (name === "flows:renameFlow") {
      state.title = args.title as string;
      return null;
    }
    if (name === "authCredits:spend") {
      return { isAllowed: true, balance: { remaining: 40 } };
    }
    throw new Error(`Unexpected mutation ${name}`);
  }
  return { state, calls, convex: { query: vi.fn(query), mutation: vi.fn(mutation) } };
}

function createCaller(convex: unknown): McpCaller {
  return {
    convex: convex as McpCaller["convex"],
    userId: "user_1",
    email: null,
    name: null,
    isAnonymous: false,
    sessionId: "user_1",
  };
}

/*
  brief (Text) -> first (Prompt) -> second (Prompt): two paid steps where
  the second reads what the first wrote.
*/
function twoStepGraph(): FlowGraph {
  return {
    nodes: [
      { id: "brief", kind: "text", position: { x: 0, y: 0 }, data: { text: "Winter sale" } },
      { id: "first", kind: "prompt", position: { x: 300, y: 0 }, data: { instruction: "Write a headline." } },
      { id: "second", kind: "prompt", position: { x: 600, y: 0 }, data: { instruction: "Shorten it." } },
    ],
    edges: [
      { id: "e1", source: "brief", sourceHandle: "text", target: "first", targetHandle: "text", portType: "text" },
      { id: "e2", source: "first", sourceHandle: "text", target: "second", targetHandle: "text", portType: "text" },
    ],
  };
}

/*
  Real (non-mock) pricing with deterministic copy: model null writes the
  mock text, isMockRun false means the step is charged.
*/
function createTestServices({
  convex,
  isAllowed = true,
}: {
  convex: unknown;
  isAllowed?: boolean;
}): FlowRunServices & { charges: number[] } {
  const charges: number[] = [];
  return {
    charges,
    convex: convex as FlowRunServices["convex"],
    chargeCredits: async ({ amount }) => {
      charges.push(amount);
      return { isAllowed, isUnlimited: false, remaining: isAllowed ? 10 : 0, message: isAllowed ? "" : "Out of credits." };
    },
    readBrand: async () => null,
    storeImage: async () => ({ isStored: false, message: "unused" }),
    selectTextModel: () => ({ modelId: "test-model", isMockRun: false, model: null }),
    isImageMockForced: true,
  };
}

describe("flow ownership", () => {
  it("treats a flow the caller doesn't own as not found and never reads it", async () => {
    const fake = createFakeConvex({ graph: twoStepGraph(), ownedFlowIds: ["flow_mine"] });
    const caller = createCaller(fake.convex);

    await expect(loadOwnedFlow(caller, "flow_theirs")).rejects.toThrow("No flow with id flow_theirs.");
    await expect(
      editFlow({ caller, flowId: "flow_theirs", title: "Hijacked", actions: [], isConfirmed: false }),
    ).rejects.toThrow("No flow with id flow_theirs.");
    await expect(
      runFlow({ caller, flowId: "flow_theirs", nodeId: null, shouldReuseOutputs: false, isConfirmed: true }),
    ).rejects.toThrow("No flow with id flow_theirs.");

    const names = fake.calls.map((call) => call.name);
    expect(names.every((name) => name === "flows:listMyFlows")).toBe(true);
  });
});

describe("run_flow", () => {
  it("quotes the price and spends nothing until the person confirms", async () => {
    const fake = createFakeConvex({ graph: twoStepGraph(), ownedFlowIds: ["flow_1"] });
    const caller = createCaller(fake.convex);
    const services = createTestServices({ convex: fake.convex });

    const outcome = await runFlow({ caller, flowId: "flow_1", nodeId: null, shouldReuseOutputs: false, isConfirmed: false, services });

    expect(outcome.status).toBe("needs_confirmation");
    expect(outcome.status === "needs_confirmation" && outcome.plan).toEqual(["first", "second"]);
    expect(outcome.status === "needs_confirmation" && outcome.estimate.totalCredits).toBe(2);
    expect(services.charges).toEqual([]);
    expect(fake.calls.some((call) => call.name === "flows:recordRun")).toBe(false);
  });

  it("runs upstream first, charges each step before it runs and feeds each step the one before", async () => {
    const fake = createFakeConvex({ graph: twoStepGraph(), ownedFlowIds: ["flow_1"] });
    const caller = createCaller(fake.convex);
    const services = createTestServices({ convex: fake.convex });

    const outcome = await runFlow({ caller, flowId: "flow_1", nodeId: null, shouldReuseOutputs: false, isConfirmed: true, services });

    expect(outcome.status).toBe("succeeded");
    expect(services.charges).toEqual([1, 1]);
    const records = fake.calls.filter((call) => call.name === "flows:recordRun").map((call) => call.args);
    expect(records.map((record) => [record.nodeId, record.status, record.creditCost])).toEqual([
      ["first", "succeeded", 1],
      ["second", "succeeded", 1],
    ]);
    if (outcome.status !== "succeeded") {
      return;
    }
    expect(outcome.creditsCharged).toBe(2);
    expect(outcome.results).toEqual([
      {
        nodeId: "second",
        name: "Prompt",
        items: [{ value: "Sample copy based on: Sample copy based on: Winter sale" }],
      },
    ]);
  });

  it("stops at a step the caller can't pay for, without running it or anything after it", async () => {
    const fake = createFakeConvex({ graph: twoStepGraph(), ownedFlowIds: ["flow_1"] });
    const caller = createCaller(fake.convex);
    const services = createTestServices({ convex: fake.convex, isAllowed: false });

    const outcome = await runFlow({ caller, flowId: "flow_1", nodeId: null, shouldReuseOutputs: false, isConfirmed: true, services });

    expect(outcome.status).toBe("failed");
    expect(services.charges).toEqual([1]);
    expect(fake.calls.some((call) => call.name === "flows:recordRun")).toBe(false);
    if (outcome.status === "failed") {
      expect(outcome.steps).toHaveLength(1);
      expect(outcome.steps[0]?.message).toBe("Out of credits.");
    }
  });

  it("charges an MCP caller's own credits through authCredits.spend, and nothing for a mock run", async () => {
    const fake = createFakeConvex({ graph: twoStepGraph(), ownedFlowIds: ["flow_1"] });
    const services = createMcpRunServices(createCaller(fake.convex));

    await expect(services.chargeCredits({ amount: 3, isMockRun: true })).resolves.toMatchObject({ isAllowed: true });
    expect(fake.calls.some((call) => call.name === "authCredits:spend")).toBe(false);

    const charge = await services.chargeCredits({ amount: 3, isMockRun: false });
    expect(charge).toMatchObject({ isAllowed: true, remaining: 40 });
    expect(fake.calls.find((call) => call.name === "authCredits:spend")?.args).toEqual({ sessionId: "user_1", amount: 3 });
  });
});

describe("edit_flow", () => {
  it("refuses removeNodes without confirm and changes nothing", async () => {
    const fake = createFakeConvex({ graph: twoStepGraph(), ownedFlowIds: ["flow_1"] });
    const caller = createCaller(fake.convex);

    await expect(
      editFlow({
        caller,
        flowId: "flow_1",
        title: null,
        actions: [{ name: "removeNodes", input: { ids: ["second"] } }],
        isConfirmed: false,
      }),
    ).rejects.toThrow("confirm: true");
    expect(fake.calls.some((call) => call.name === "flows:dispatch")).toBe(false);
    expect(fake.state.graph.nodes).toHaveLength(3);
  });

  it("applies actions in order through flows.dispatch, so later ones can wire what earlier ones added, and stops at a refusal", async () => {
    const fake = createFakeConvex({ graph: twoStepGraph(), ownedFlowIds: ["flow_1"] });
    const caller = createCaller(fake.convex);

    const outcome = await editFlow({
      caller,
      flowId: "flow_1",
      title: null,
      actions: [
        { name: "addNode", input: { id: "hero", kind: "generate" } },
        { name: "connect", input: { source: "second", sourceHandle: "text", target: "hero", targetHandle: "text" } },
        { name: "connect", input: { source: "brief", sourceHandle: "text", target: "hero", targetHandle: "image" } },
        { name: "renameNode", input: { id: "hero", title: "Never applied" } },
      ],
      isConfirmed: false,
    });

    expect(outcome.appliedCount).toBe(2);
    expect(outcome.failure).toMatchObject({ actionIndex: 2, name: "connect" });
    expect(outcome.createdIds.map((created) => created.actionIndex)).toEqual([1]);
    const hero = fake.state.graph.nodes.find((node) => node.id === "hero");
    expect(hero?.title).toBeUndefined();
    expect(fake.state.graph.edges.some((edge) => edge.source === "second" && edge.target === "hero")).toBe(true);
  });

  it("arranges the flow into columns when a node was added without a position", async () => {
    const fake = createFakeConvex({ graph: twoStepGraph(), ownedFlowIds: ["flow_1"] });
    const caller = createCaller(fake.convex);

    const outcome = await editFlow({
      caller,
      flowId: "flow_1",
      title: null,
      actions: [
        { name: "addNode", input: { id: "out", kind: "output", data: { name: "Headline" } } },
        { name: "connect", input: { source: "second", sourceHandle: "text", target: "out", targetHandle: "items" } },
      ],
      isConfirmed: false,
    });

    expect(outcome.isArranged).toBe(true);
    const out = fake.state.graph.nodes.find((node) => node.id === "out");
    const second = fake.state.graph.nodes.find((node) => node.id === "second");
    expect(out?.position.x).toBeGreaterThan(second?.position.x ?? Number.POSITIVE_INFINITY);
  });
});
