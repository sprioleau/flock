import { ConvexHttpClient } from "convex/browser";
import { z } from "zod";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import type { FlowGraph } from "@flock/flows";
import type { BrandKitContextInput } from "@/app/api/chat/brand-context";
import { resolveChatModel, selectChatProvider } from "@/app/api/chat/provider";
import { storeImageInConvex } from "@/app/api/generate-image/generation";
import { fetchAuthQuery } from "@/lib/auth/auth-server";
import { chargeCreditForRequest } from "@/lib/auth/credits";
import { hasOwnerOverride } from "@/lib/auth/owner-override";
import { MOCK_MODEL_HEADER } from "@/lib/chat-contract";
import { getSessionIdFromCookieHeader } from "@/lib/session-cookie";
import { runFlowNode, toFlowBrand, type FlowRunServices } from "./run-node";

/*
  POST /api/flows/run: one press of Run on one node, for a person at the
  canvas. A node may run several times in one press (a list on its input,
  variables in its instruction); see resolveNodeRuns in @flock/flows.

  The work itself is runFlowNode (./run-node.ts), shared with the MCP
  run_flow tool. This route only says who the person is: their cookie
  decides who pays, whose brand applies and whose library keeps the
  images. In order, runFlowNode:
    1. dispatches `runNode` through @flock/flows first, so the same rules
       that gate an agent's run gate this one.
    2. charges credits for every run BEFORE any model call (see
       convex/authCredits.ts for why there is no refund path). Mock runs
       are free.
    3. writes the results back through `flows.recordRun`, which keeps the
       previous output when every run fails.
*/

const requestBodySchema = z.object({
  flowId: z.string().min(1),
  nodeId: z.string().min(1),
});

function errorResponse({ status, error, message }: { status: number; error: string; message: string }): Response {
  return Response.json({ error, message }, { status });
}

function createCookieRunServices({ request, convex }: { request: Request; convex: ConvexHttpClient }): FlowRunServices {
  const cookieHeader = request.headers.get("cookie");
  const sessionId = getSessionIdFromCookieHeader(cookieHeader);
  const isMockForced = request.headers.get(MOCK_MODEL_HEADER) === "1";
  const isOwner = hasOwnerOverride(cookieHeader);
  return {
    convex,
    chargeCredits: ({ amount, isMockRun }) => chargeCreditForRequest({ request, isMockRun, amount }),
    readBrand: async () => {
      if (sessionId === null) {
        return null;
      }
      const kit = await fetchAuthQuery(api.brandKits.getActiveBrandKit, { sessionId }).catch(() => null);
      return kit === null ? null : toFlowBrand(kit as unknown as BrandKitContextInput);
    },
    storeImage: ({ base64, mimeType, prompt, alt, name }) =>
      storeImageInConvex({
        base64,
        mimeType,
        ...(sessionId === null
          ? {}
          : {
              registration: {
                sessionId,
                alt,
                ...(prompt === undefined ? {} : { prompt }),
                ...(name === undefined ? {} : { name }),
              },
            }),
      }),
    selectTextModel: () => {
      const selection = selectChatProvider({ requestedProviderId: undefined, hasOwnerOverride: isOwner, isMockForced });
      return {
        modelId: selection.modelId,
        isMockRun: selection.isUsingMockModel,
        model: selection.isUsingMockModel
          ? null
          : resolveChatModel({
              requestedProviderId: undefined,
              hasOwnerOverride: isOwner,
              isMockForced,
              createMockModel: () => {
                throw new Error("Mock model requested after a real provider was selected");
              },
            }).model,
      };
    },
    isImageMockForced: isMockForced,
  };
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
  /*
    getFlow only answers the flow's owner, so ask as the signed-in person
    (the auth token when there is one) with the cookie's session id as the
    pre-auth fallback, the way readBrand below asks for the brand kit.
  */
  const sessionId = getSessionIdFromCookieHeader(request.headers.get("cookie"));
  const flow = await fetchAuthQuery(api.flows.getFlow, {
    flowKey: flowId,
    ...(sessionId === null ? {} : { sessionId }),
  }).catch(() => null);
  if (flow === null) {
    return errorResponse({ status: 404, error: "not_found", message: "This flow no longer exists." });
  }
  const result = await runFlowNode({
    flowId: flow.flowId as Id<"flows">,
    graph: flow.graph as FlowGraph,
    nodeId,
    caller: { kind: "human" },
    services: createCookieRunServices({ request, convex }),
  });
  if (!result.isOk) {
    return errorResponse(result);
  }
  return Response.json({
    items: result.items,
    failedCount: result.failedCount,
    isMockRun: result.isMockRun,
    remaining: result.remaining,
  });
}
