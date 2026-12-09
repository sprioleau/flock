import { getFunctionName } from "convex/server";
import { describe, expect, it, vi } from "vitest";
import { applyFlowPatch, dispatchFlowAction, type FlowGraph, type FlowItem } from "@flock/flows";
import type { FlowRunServices } from "@/app/api/flows/run/run-node";
import type { McpCaller } from "./caller";
import {
  createMcpRunServices,
  editFlow,
  getFlowRunOutputSchema,
  listFlowsOutputSchema,
  loadOwnedFlow,
  registerFlowTools,
  runFlow,
} from "./tools-flows";

/*
  An in-memory Convex for the flow functions these tools call. dispatch and
  recordRun apply the same @flock/flows rules the real mutations do, so a
  multi-step run sees each step's output the way it would in production.
*/
function createFakeConvex({ graph, ownedFlowIds }: { graph: FlowGraph; ownedFlowIds: string[] }) {
  const state = { graph, title: "Test flow", deleted: false };
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  async function query(reference: unknown, args: Record<string, unknown>) {
    const name = getFunctionName(reference as never);
    calls.push({ name, args });
    if (name === "flows:listMyFlows") {
      return ownedFlowIds.map((flowId, index) => ({ flowId, title: state.title, updatedAtMs: 1000 - index }));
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
    if (name === "flows:createFlow") {
      return "flow_1" as never;
    }
    if (name === "flows:deleteFlow") {
      state.deleted = true;
      return { isComplete: true, deletedNodeCount: state.graph.nodes.length, deletedRunCount: 0 };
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
      editFlow({ caller, flowId: "flow_theirs", title: "Hijacked", actions: [] }),
    ).rejects.toThrow("No flow with id flow_theirs.");
    await expect(
      runFlow({ caller, flowId: "flow_theirs", nodeId: null, shouldReuseOutputs: false }),
    ).rejects.toThrow("No flow with id flow_theirs.");

    const names = fake.calls.map((call) => call.name);
    expect(names.every((name) => name === "flows:listMyFlows")).toBe(true);
  });
});

describe("run_flow", () => {
  it("runs upstream first, charges each step before it runs and feeds each step the one before", async () => {
    const fake = createFakeConvex({ graph: twoStepGraph(), ownedFlowIds: ["flow_1"] });
    const caller = createCaller(fake.convex);
    const services = createTestServices({ convex: fake.convex });

    const outcome = await runFlow({ caller, flowId: "flow_1", nodeId: null, shouldReuseOutputs: false, services });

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

    const outcome = await runFlow({ caller, flowId: "flow_1", nodeId: null, shouldReuseOutputs: false, services });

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
    });

    expect(outcome.isArranged).toBe(true);
    const out = fake.state.graph.nodes.find((node) => node.id === "out");
    const second = fake.state.graph.nodes.find((node) => node.id === "second");
    expect(out?.position.x).toBeGreaterThan(second?.position.x ?? Number.POSITIVE_INFINITY);
  });
});

interface ToolResult {
  isError?: boolean;
  content: Array<{ type: string; text?: string }>;
  structuredContent: Record<string, unknown>;
}

function registerTools({ ownedFlowIds = ["flow_1"], graph = twoStepGraph() }: { ownedFlowIds?: string[]; graph?: FlowGraph } = {}) {
  const fake = createFakeConvex({ graph, ownedFlowIds });
  const handlers = new Map<string, (args: unknown, ctx: unknown) => Promise<ToolResult>>();
  registerFlowTools({
    server: { registerTool: (...args: unknown[]) => handlers.set(args[0] as string, args[2] as never) } as never,
    caller: createCaller(fake.convex),
    origin: "https://x.test",
  });
  const call = (name: string, args: Record<string, unknown>) =>
    handlers.get(name)!(args, { mcpReq: { _meta: {}, notify: vi.fn() } });
  return { call, fake };
}

function recordCount(fake: { calls: { name: string }[] }): number {
  return fake.calls.filter((entry) => entry.name === "flows:recordRun").length;
}

describe("run_flow confirmation", () => {
  it("quotes each step's price and spends nothing until the person confirms, then runs once", async () => {
    const { call, fake } = registerTools();

    const preview = await call("run_flow", { flowId: "flow_1" });
    expect(preview.isError).toBeUndefined();
    expect(preview.structuredContent).toMatchObject({
      status: "confirmation_required",
      preview: { plan: ["first", "second"], totalCredits: 2 },
    });
    expect(preview.structuredContent.description).toContain("first Prompt: 1 run, 1 credit");
    expect(preview.structuredContent.description).toContain("Total 2 credits");
    expect(recordCount(fake)).toBe(0);
    expect(fake.calls.some((entry) => entry.name === "authCredits:spend")).toBe(false);

    const confirmationId = preview.structuredContent.confirmationId as string;
    const done = await call("run_flow", { flowId: "flow_1", confirmationId });
    expect(done.structuredContent).toMatchObject({ status: "succeeded" });
    expect(recordCount(fake)).toBe(2);

    const reused = await call("run_flow", { flowId: "flow_1", confirmationId });
    expect(reused.structuredContent).toMatchObject({ error: { code: "CONFIRMATION_EXPIRED" } });
    expect(recordCount(fake)).toBe(2);
  });

  it("refuses an id issued for a different run", async () => {
    const { call, fake } = registerTools();
    const preview = await call("run_flow", { flowId: "flow_1" });
    const result = await call("run_flow", {
      flowId: "flow_1",
      nodeId: "first",
      confirmationId: preview.structuredContent.confirmationId,
    });
    expect(result.structuredContent).toMatchObject({ error: { code: "CONFIRMATION_EXPIRED" } });
    expect(recordCount(fake)).toBe(0);
  });

  it("does not ask when the run is free", async () => {
    const freeGraph: FlowGraph = {
      nodes: [
        { id: "pic", kind: "image", position: { x: 0, y: 0 }, data: { source: { kind: "none" } } },
        { id: "small", kind: "resize", position: { x: 300, y: 0 }, data: { preset: "hero", focus: "center" } },
      ],
      edges: [{ id: "e1", source: "pic", sourceHandle: "image", target: "small", targetHandle: "image", portType: "image" }],
    };
    const { call } = registerTools({ graph: freeGraph });
    const result = await call("run_flow", { flowId: "flow_1" });
    expect(result.structuredContent.status).not.toBe("confirmation_required");
    expect(result.structuredContent.confirmationId).toBeUndefined();
  });

  it("answers a retry with the same idempotencyKey from the first run instead of running again", async () => {
    const { call, fake } = registerTools();
    const preview = await call("run_flow", { flowId: "flow_1", idempotencyKey: "run-1" });
    const confirmationId = preview.structuredContent.confirmationId as string;
    const first = await call("run_flow", { flowId: "flow_1", idempotencyKey: "run-1", confirmationId });
    expect(first.structuredContent.isReplay).toBeUndefined();
    const retry = await call("run_flow", { flowId: "flow_1", idempotencyKey: "run-1", confirmationId });
    expect(retry.structuredContent).toMatchObject({ isReplay: true, status: "succeeded" });
    expect(recordCount(fake)).toBe(2);
  });

  it("names a missing node with a code and a next step", async () => {
    const { call } = registerTools();
    const result = await call("run_flow", { flowId: "flow_1", nodeId: "nope" });
    expect(result.structuredContent).toMatchObject({ error: { code: "NOT_FOUND" } });
    expect(result.content[0]?.text).toContain("Next: Call get_flow");
  });
});

describe("edit_flow confirmation", () => {
  const removeSecond = { flowId: "flow_1", actions: [{ name: "removeNodes", input: { ids: ["second"] } }] };

  it("previews what removeNodes would take away and removes nothing until confirmed", async () => {
    const { call, fake } = registerTools();
    const preview = await call("edit_flow", removeSecond);
    expect(preview.structuredContent).toMatchObject({ status: "confirmation_required" });
    expect(preview.structuredContent.description).toContain("second Prompt");
    expect(preview.structuredContent.description).toContain("1 wire");
    expect(fake.calls.some((entry) => entry.name === "flows:dispatch")).toBe(false);

    await call("edit_flow", { ...removeSecond, confirmationId: preview.structuredContent.confirmationId });
    const dispatched = fake.calls.filter((entry) => entry.name === "flows:dispatch");
    expect(dispatched.map((entry) => entry.args.name)).toEqual(["removeNodes"]);
    expect(fake.state.graph.nodes.map((node) => node.id)).toEqual(["brief", "first"]);
  });

  it("refuses an id when the removed nodes changed", async () => {
    const { call, fake } = registerTools();
    const preview = await call("edit_flow", removeSecond);
    const result = await call("edit_flow", {
      flowId: "flow_1",
      actions: [{ name: "removeNodes", input: { ids: ["brief"] } }],
      confirmationId: preview.structuredContent.confirmationId,
    });
    expect(result.structuredContent).toMatchObject({ error: { code: "CONFIRMATION_EXPIRED" } });
    expect(fake.state.graph.nodes).toHaveLength(3);
  });

  it("applies non-destructive edits without asking", async () => {
    const { call, fake } = registerTools();
    const result = await call("edit_flow", {
      flowId: "flow_1",
      actions: [{ name: "renameNode", input: { id: "first", title: "Headline" } }],
    });
    expect(result.structuredContent.status).toBeUndefined();
    expect(fake.state.graph.nodes.find((node) => node.id === "first")?.title).toBe("Headline");
  });
});

describe("delete_flow", () => {
  it("previews the title and node count, deletes once confirmed and not twice", async () => {
    const { call, fake } = registerTools();
    const preview = await call("delete_flow", { flowId: "flow_1" });
    expect(preview.structuredContent).toMatchObject({
      status: "confirmation_required",
      preview: { title: "Test flow", nodeCount: 3 },
    });
    expect(fake.calls.some((entry) => entry.name === "flows:deleteFlow")).toBe(false);

    const confirmationId = preview.structuredContent.confirmationId as string;
    const done = await call("delete_flow", { flowId: "flow_1", confirmationId });
    expect(done.isError).toBeUndefined();
    expect(fake.calls.filter((entry) => entry.name === "flows:deleteFlow")).toHaveLength(1);
    expect(fake.calls.find((entry) => entry.name === "flows:deleteFlow")?.args).toMatchObject({ flowId: "flow_1" });

    const again = await call("delete_flow", { flowId: "flow_1", confirmationId });
    expect(again.structuredContent).toMatchObject({ error: { code: "CONFIRMATION_EXPIRED" } });
    expect(fake.calls.filter((entry) => entry.name === "flows:deleteFlow")).toHaveLength(1);
  });

  it("reads someone else's flow as not found and never asks to confirm or deletes", async () => {
    const { call, fake } = registerTools();
    const result = await call("delete_flow", { flowId: "flow_theirs" });
    expect(result.structuredContent).toMatchObject({ error: { code: "NOT_FOUND" } });
    expect(result.structuredContent.status).toBeUndefined();
    expect(fake.calls.some((entry) => entry.name === "flows:deleteFlow")).toBe(false);
  });
});

describe("list_flows paging and typed results", () => {
  it("pages through every flow with the cursor and ends with null", async () => {
    const { call } = registerTools({ ownedFlowIds: ["f1", "f2", "f3"] });
    const first = await call("list_flows", { limit: 2 });
    expect(first.structuredContent.nextCursor).toEqual(expect.any(String));
    const second = await call("list_flows", { limit: 2, cursor: first.structuredContent.nextCursor });
    const ids = [first, second].flatMap((page) => (page.structuredContent.flows as Array<{ flowId: string }>).map((flow) => flow.flowId));
    expect(ids).toEqual(["f1", "f2", "f3"]);
    expect(second.structuredContent.nextCursor).toBeNull();
    expect(listFlowsOutputSchema.safeParse(first.structuredContent).success).toBe(true);
  });

  it("refuses a tampered cursor", async () => {
    const { call } = registerTools();
    const result = await call("list_flows", { cursor: "cur_garbage" });
    expect(result.structuredContent).toMatchObject({ error: { code: "INVALID_INPUT" } });
  });

  it("returns get_flow_run content that satisfies its outputSchema", async () => {
    const { call } = registerTools();
    const result = await call("get_flow_run", { flowId: "flow_1" });
    expect(getFlowRunOutputSchema.safeParse(result.structuredContent).success).toBe(true);
  });
});

describe("create_flow idempotency", () => {
  it("creates one flow however many times the same idempotencyKey is sent", async () => {
    const { call, fake } = registerTools();
    await call("create_flow", { idempotencyKey: "make-1" });
    const retry = await call("create_flow", { idempotencyKey: "make-1" });
    expect(retry.structuredContent.isReplay).toBe(true);
    expect(fake.calls.filter((entry) => entry.name === "flows:createFlow")).toHaveLength(1);
  });
});
