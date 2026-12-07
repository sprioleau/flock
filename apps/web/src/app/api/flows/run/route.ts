import { generateText } from "ai";
import { ConvexHttpClient } from "convex/browser";
import { z } from "zod";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import {
  dispatchFlowAction,
  findNode,
  FLOW_RUN_CREDIT_COST,
  resolveNodeInputs,
  type FlowGraph,
} from "@flock/flows";
import { resolveChatModel, selectChatProvider } from "@/app/api/chat/provider";
import { fetchAuthQuery } from "@/lib/auth/auth-server";
import { chargeCreditForRequest } from "@/lib/auth/credits";
import { hasOwnerOverride } from "@/lib/auth/owner-override";
import { formatBrandVoiceContextLine } from "@/lib/brand-voice";
import { MOCK_MODEL_HEADER } from "@/lib/chat-contract";
import { buildMockTextOutput, buildTextRunPrompt } from "@/lib/flows/text-run-prompt";
import { getSessionIdFromCookieHeader } from "@/lib/session-cookie";
import { runImageNode } from "./run-image-node";

/*
  POST /api/flows/run: one ▶ on one node, for a person at the canvas.

  The order is the point of this file:
    1. `runNode` is dispatched through @flock/flows first, so the same rules
       that gate an agent's run (runnable node, upstream output present,
       approval for agents) gate this one.
    2. Credits are charged BEFORE the model call (see convex/authCredits.ts
       for why there is no refund path). Mock runs are free.
    3. The result is written back through `flows.recordRun`, which keeps the
       previous output when a run fails.

  Text nodes are handled here; image nodes go to run-image-node.ts.
*/

const requestBodySchema = z.object({
  flowId: z.string().min(1),
  nodeId: z.string().min(1),
});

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
  if (node?.kind === "image") {
    return runImageNode({ request, context: { convex, flowId: flow.flowId as Id<"flows">, graph, nodeId } });
  }
  if (node === undefined || node.kind !== "text") {
    return errorResponse({ status: 409, error: "refused", message: "This node has nothing to run." });
  }

  const cookieHeader = request.headers.get("cookie");
  const inputs = resolveNodeInputs({ graph, nodeId });
  let brandVoiceLine: string | null = null;
  if (inputs.hasBrand) {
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
  const { system, prompt } = buildTextRunPrompt({
    instruction: node.data.text,
    inputTexts: inputs.texts,
    brandVoiceLine,
  });

  const isMockForced = request.headers.get(MOCK_MODEL_HEADER) === "1";
  const selection = selectChatProvider({
    requestedProviderId: undefined,
    hasOwnerOverride: hasOwnerOverride(cookieHeader),
    isMockForced,
  });
  const creditCost = selection.isUsingMockModel ? 0 : FLOW_RUN_CREDIT_COST.text;
  const charge = await chargeCreditForRequest({
    request,
    isMockRun: selection.isUsingMockModel,
    amount: FLOW_RUN_CREDIT_COST.text,
  });
  if (!charge.isAllowed) {
    return errorResponse({ status: 429, error: "out_of_credits", message: charge.message });
  }

  const runRecord = {
    flowId: flow.flowId as Id<"flows">,
    nodeId,
    resolvedPrompt: `${system}\n\n${prompt}`,
    modelId: selection.modelId,
    isMockRun: selection.isUsingMockModel,
    creditCost: charge.isUnlimited ? 0 : creditCost,
  };
  try {
    let outputText: string;
    if (selection.isUsingMockModel) {
      outputText = buildMockTextOutput({ inputTexts: inputs.texts });
    } else {
      const { model } = resolveChatModel({
        requestedProviderId: undefined,
        hasOwnerOverride: hasOwnerOverride(cookieHeader),
        isMockForced,
        createMockModel: () => {
          throw new Error("Mock model requested after a real provider was selected");
        },
      });
      const result = await generateText({ model, system, prompt, maxOutputTokens: 800 });
      outputText = result.text.trim();
    }
    await convex.mutation(api.flows.recordRun, { ...runRecord, status: "succeeded", outputText });
    return Response.json({ text: outputText, isMockRun: selection.isUsingMockModel, remaining: charge.remaining });
  } catch (error) {
    const message = error instanceof Error ? error.message : "The model didn't answer.";
    await convex
      .mutation(api.flows.recordRun, { ...runRecord, status: "failed", errorMessage: message.slice(0, 500) })
      .catch(() => undefined);
    return errorResponse({ status: 502, error: "generation_failed", message: "The run didn't finish. Try again." });
  }
}
