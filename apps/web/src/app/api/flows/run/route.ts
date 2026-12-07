import { generateText } from "ai";
import { ConvexHttpClient } from "convex/browser";
import { z } from "zod";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import {
  dispatchFlowAction,
  findNode,
  FLOW_RUN_CREDIT_COST,
  resolveNodeRuns,
  type FlowGraph,
  type FlowItem,
} from "@flock/flows";
import { resolveChatModel, selectChatProvider } from "@/app/api/chat/provider";
import { fetchAuthQuery } from "@/lib/auth/auth-server";
import { chargeCreditForRequest } from "@/lib/auth/credits";
import { hasOwnerOverride } from "@/lib/auth/owner-override";
import { formatBrandVoiceContextLine } from "@/lib/brand-voice";
import { MOCK_MODEL_HEADER } from "@/lib/chat-contract";
import { joinRunLabels, mapSettledWithLimit } from "@/lib/flows/run-batch";
import { buildMockTextOutput, buildTextRunPrompt, parseListOutput } from "@/lib/flows/text-run-prompt";
import { getSessionIdFromCookieHeader } from "@/lib/session-cookie";
import { runEditNode } from "./run-edit-node";
import { runImageNode } from "./run-image-node";

/*
  POST /api/flows/run: one press of Run on one node, for a person at the
  canvas. A node may run several times in one press (a list on its input,
  variables in its instruction); see resolveNodeRuns in @flock/flows.

  The order is the point of this file:
    1. `runNode` is dispatched through @flock/flows first, so the same rules
       that gate an agent's run (runnable node, upstream output present,
       the 16-run cap, approval for agents) gate this one.
    2. Credits for every run are charged BEFORE any model call (see
       convex/authCredits.ts for why there is no refund path). Mock runs
       are free.
    3. The results are written back through `flows.recordRun`, which keeps
       the previous output when every run fails.

  Prompt nodes are handled here; Generate image goes to run-image-node.ts
  and the free image steps (Resize and crop, Compose) to run-edit-node.ts.
*/

const requestBodySchema = z.object({
  flowId: z.string().min(1),
  nodeId: z.string().min(1),
});

const RUN_CONCURRENCY = 4;

function errorResponse({ status, error, message }: { status: number; error: string; message: string }): Response {
  return Response.json({ error, message }, { status });
}

export async function POST(request: Request) {
  const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL;
  if (convexUrl === undefined) {
    return errorResponse({ status: 500, error: "not_configured", message: "Flows aren't configured here." });
  }
  const parsedBody = requestBodySchema.safeParse(await request.json().catch(() => null));
  if (!parsedBody.success) {
    return errorResponse({ status: 400, error: "invalid_request", message: "Send a flowId and a nodeId." });
  }
  const { flowId, nodeId } = parsedBody.data;
  const convex = new ConvexHttpClient(convexUrl);
  const flow = await convex.query(api.flows.getFlow, { flowKey: flowId });
  if (flow === null) {
    return errorResponse({ status: 404, error: "not_found", message: "This flow no longer exists." });
  }
  const graph = flow.graph as FlowGraph;

  const gate = dispatchFlowAction({ graph, name: "runNode", input: { nodeId }, caller: { kind: "human" } });
  if (!gate.isOk) {
    return errorResponse({ status: 409, error: gate.code, message: gate.message });
  }
  const node = findNode({ graph, nodeId });
  const plan = resolveNodeRuns({ graph, nodeId });
  if (node === undefined || !plan.isReady) {
    return errorResponse({ status: 409, error: "refused", message: "This node has nothing to run." });
  }
  if (node.kind === "generate") {
    return runImageNode({
      request,
      context: { convex, flowId: flow.flowId as Id<"flows">, nodeId, runs: plan.runs, variations: node.data.variations ?? 1 },
    });
  }
  if (node.kind === "resize" || node.kind === "compose") {
    const base = { convex, flowId: flow.flowId as Id<"flows">, nodeId, runs: plan.runs };
    return runEditNode({
      request,
      context: node.kind === "resize" ? { ...base, kind: "resize", data: node.data } : { ...base, kind: "compose", data: node.data },
    });
  }
  if (node.kind !== "prompt") {
    return errorResponse({ status: 409, error: "refused", message: "This node has nothing to run." });
  }

  const cookieHeader = request.headers.get("cookie");
  let brandVoiceLine: string | null = null;
  if (plan.runs.some((run) => run.hasBrand)) {
    const sessionId = getSessionIdFromCookieHeader(cookieHeader);
    const brandKit =
      sessionId === null
        ? null
        : await fetchAuthQuery(api.brandKits.getActiveBrandKit, { sessionId }).catch(() => null);
    brandVoiceLine =
      brandKit === null
        ? null
        : formatBrandVoiceContextLine({ brandName: brandKit.name, toneOfVoice: brandKit.toneOfVoice });
  }
  const listCount = node.data.listCount ?? 1;
  const prompts = plan.runs.map((run) =>
    buildTextRunPrompt({
      instruction: run.instruction,
      inputTexts: run.texts,
      brandVoiceLine: run.hasBrand ? brandVoiceLine : null,
      listCount,
    }),
  );

  const isMockForced = request.headers.get(MOCK_MODEL_HEADER) === "1";
  const selection = selectChatProvider({
    requestedProviderId: undefined,
    hasOwnerOverride: hasOwnerOverride(cookieHeader),
    isMockForced,
  });
  const totalCost = plan.runs.length * FLOW_RUN_CREDIT_COST.prompt;
  const charge = await chargeCreditForRequest({
    request,
    isMockRun: selection.isUsingMockModel,
    amount: totalCost,
  });
  if (!charge.isAllowed) {
    return errorResponse({ status: 429, error: "out_of_credits", message: charge.message });
  }

  const firstPrompt = prompts[0] as { system: string; prompt: string };
  const runRecord = {
    flowId: flow.flowId as Id<"flows">,
    nodeId,
    resolvedPrompt:
      `${firstPrompt.system}\n\n${firstPrompt.prompt}` +
      (prompts.length > 1 ? `\n\n(First of ${prompts.length} runs, one per combination.)` : ""),
    modelId: selection.modelId,
    isMockRun: selection.isUsingMockModel,
    creditCost: selection.isUsingMockModel || charge.isUnlimited ? 0 : totalCost,
  };

  const model = selection.isUsingMockModel
    ? null
    : resolveChatModel({
        requestedProviderId: undefined,
        hasOwnerOverride: hasOwnerOverride(cookieHeader),
        isMockForced,
        createMockModel: () => {
          throw new Error("Mock model requested after a real provider was selected");
        },
      }).model;

  const results = await mapSettledWithLimit({
    items: plan.runs,
    limit: RUN_CONCURRENCY,
    work: async (run, index): Promise<FlowItem[]> => {
      const { system, prompt } = prompts[index] as { system: string; prompt: string };
      const text =
        model === null
          ? buildMockTextOutput({ inputTexts: run.texts, instruction: run.instruction, listCount })
          : (await generateText({ model, system, prompt, maxOutputTokens: listCount > 1 ? 1200 : 800 })).text.trim();
      const values = listCount > 1 ? parseListOutput({ text, listCount }) : [text];
      /*
        List items keep only the label of the run that made them; the copy
        itself names each one further down the flow.
      */
      const label = joinRunLabels(run.labels);
      return values.map((value) => (label === undefined ? { value } : { value, label }));
    },
  });

  const items = results.flatMap((result) => (result.isOk ? result.value : []));
  const failedCount = results.filter((result) => !result.isOk).length;
  if (items.length === 0) {
    const firstError = results.find((result) => !result.isOk);
    const message =
      firstError !== undefined && !firstError.isOk && firstError.error instanceof Error
        ? firstError.error.message
        : "The model didn't answer.";
    await convex
      .mutation(api.flows.recordRun, { ...runRecord, status: "failed", errorMessage: message.slice(0, 500) })
      .catch(() => undefined);
    return errorResponse({ status: 502, error: "generation_failed", message: "The run didn't finish. Try again." });
  }
  await convex.mutation(api.flows.recordRun, {
    ...runRecord,
    status: "succeeded",
    outputItems: items,
    ...(failedCount === 0 ? {} : { errorMessage: `${failedCount} of ${plan.runs.length} runs didn't finish.` }),
  });
  return Response.json({
    items,
    failedCount,
    isMockRun: selection.isUsingMockModel,
    remaining: charge.remaining,
  });
}
