import { checkDocumentIntegrity, ROOT_BLOCK_ID } from "@flock/email-sdk";
import { createUIMessageStream, createUIMessageStreamResponse } from "ai";
import {
  chatRequestBodySchema,
  MOCK_MODEL_HEADER,
  MODEL_RESPONSE_HEADER,
  type ChatRequestErrorResponse,
  type FlockChatMessage,
} from "@/lib/chat-contract";
import { getSessionIdFromCookieHeader } from "@/lib/session-cookie";
import { chargeCreditForRequest } from "@/lib/auth/credits";
import { hasOwnerOverride } from "@/lib/auth/owner-override";
import { selectIsMockForced } from "@/lib/demo/mock-authority";
import { createTraceId } from "@/lib/observability/log";
import { resolveIsDemoDocument } from "./demo-document";
import { createChatErrorLogger } from "./errors";
import { createMockChatModel, readMockIntentText } from "./mock-model";
import { runChatPipeline } from "./pipeline";
import { resolveChatModel } from "./provider";
import { buildTurnKey, isContinuationRequest, turnCreditLedger } from "./turn-credit-ledger";

/*
  POST /api/chat — Phase 3.2/3.3: natural language in, streamed validated
  operations out (AI SDK v7 UI-message stream over SSE).

  Wire contract: src/lib/chat-contract.ts (request body, part types, error
  payloads — the chat UI imports the same module).

  Model selection lives entirely in ./provider.ts — this route makes no
  provider decision of its own. In one line: Gemini by default, OpenRouter
  when the deployment (FLOCK_CHAT_PROVIDER) or an OWNER-OVERRIDDEN request
  asks for it and its key is set, and the deterministic mock whenever the
  request carries `x-flock-mock: 1` or no provider key exists at all (so CI
  and tests never need a key). A request's `providerId` from an ordinary
  visitor is ignored — see the security rule in ./provider.ts.

  One decision this route does NOT delegate to provider.ts: a turn about a
  document whose row says `isDemo` is forced to the mock, resolved server-side
  from the row rather than from anything the request said (./demo-document.ts,
  lib/demo/mock-authority.ts). /demo is a public unauthenticated link onto a
  Gemini free tier shared with production, and provider.ts is deliberately
  pure — it makes no network calls — so the lookup belongs here.
*/

/*
  People-facing copy the chat card shows for a refused request (the issues
  beside it are for logs and "Copy error details").
*/
const BAD_REQUEST_MESSAGE = "Flock couldn't read that request. Reload the page, then try again.";
const INVALID_DOCUMENT_MESSAGE =
  "This email has a structure problem Flock can't edit safely. Reload the page, then try again.";

function badRequest(body: ChatRequestErrorResponse): Response {
  return Response.json(body, { status: 400 });
}

export async function POST(request: Request) {
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return badRequest({
      error: "invalid_json",
      message: BAD_REQUEST_MESSAGE,
      issues: [{ code: "invalid_json", message: "Request body is not valid JSON.", path: "" }],
    });
  }

  const parsedBody = chatRequestBodySchema.safeParse(json);
  if (!parsedBody.success) {
    return badRequest({
      error: "invalid_request",
      message: BAD_REQUEST_MESSAGE,
      issues: parsedBody.error.issues.map((issue) => ({
        code: issue.code,
        message: issue.message,
        path: issue.path.map(String).join("."),
      })),
    });
  }

  const {
    id: threadId,
    messages,
    document,
    documentId,
    selectedBlockId,
    spokenReferences,
    pointedContext,
    inputMode,
    voicePromptVariant,
    canvasDrafts,
    providerId,
  } = parsedBody.data;
  /*
    The anonymous session id rides the same-origin cookie (lib/session.ts
    mirrors localStorage into it) — the generateImage executor registers
    every generation under this session's library (Content Studio Stage S).
  */
  const sessionId = getSessionIdFromCookieHeader(request.headers.get("cookie"));
  /*
    One id for the whole turn. Minted here rather than in the pipeline so the
    route-level error funnel below shares it with everything the pipeline logs.
  */
  const traceId = createTraceId();

  /*
    Schema-valid but structurally broken documents (orphans, cycles, pointer
    disagreements) are rejected before any model call — integrity failures
    are terminal in the action taxonomy.
  */
  const integrity = checkDocumentIntegrity(document);
  if (!integrity.isValid) {
    return badRequest({
      error: "invalid_document",
      message: INVALID_DOCUMENT_MESSAGE,
      issues: integrity.errors.map((error) => ({
        code: error.code,
        message: error.message,
        path: error.blockId ?? "",
      })),
    });
  }

  /*
    MAY THIS TURN SPEND REAL INFERENCE? Two inputs, and only one of them is a
    guard (the whole argument lives in lib/demo/mock-authority.ts): the client
    MAY ask for the mock with a header, and the DOCUMENT ROW may force it. The
    row is why /demo is safe to publish — a visitor on a public demo link
    cannot turn the mock off by editing a request, because the answer is not
    in the request.
  */
  //
  const isMockRequestedByClient = request.headers.get(MOCK_MODEL_HEADER) === "1";
  const isMockForced = selectIsMockForced({
    isMockRequestedByClient,
    /*
      The lookup is skipped when the client already asked for the mock: the
      answer could not change the outcome, so a turn that was never going to
      call a model does not pay for a Convex round trip either.
    */
    isDemoDocument: isMockRequestedByClient
      ? false
      : await resolveIsDemoDocument({ documentId }),
  });

  /*
    The whole provider decision, in one call. Resolved BEFORE the charge
    because `isUsingMockModel` decides whether this turn is billable at all —
    which is also what keeps a demo turn from spending a visitor's credits.
  */
  const { model, modelId, isUsingMockModel } = resolveChatModel({
    requestedProviderId: providerId,
    /*
      A client-supplied providerId is honoured only for the owner; everyone
      else gets the deployment default no matter what they send.
    */
    hasOwnerOverride: hasOwnerOverride(request.headers.get("cookie")),
    isMockForced,
    createMockModel: () =>
      createMockChatModel({
        lastUserText: readMockIntentText(messages),
        selectedBlockId,
        /*
          A trailing assistant message means this request is a continuation
          round (tool results coming back) — the mock must close, not re-plan.
        */
        isContinuationRequest: messages[messages.length - 1]?.role === "assistant",
        /*
          Where a composed Phase 7.4 section is appended (the mock has no
          document of its own — it only ever appends to the end).
        */
        rootSectionCount: document[ROOT_BLOCK_ID]?.childrenIds.length ?? 0,
      }),
  });

  /*
    A chat turn is the primary inference path — it costs a credit. Charged
    here, AFTER the request is known to be well-formed and BEFORE any stream
    opens, so a rejected turn never bills and a billed turn always runs. Mock
    runs spend no provider quota and are free (see lib/auth/credits.ts).
  */
  /*
    One turn, one credit: a continuation POST of a turn this instance already
    charged (tool results coming back, an approval resubmit) rides on that
    charge. See turn-credit-ledger.ts for the bounds.
  */
  const turnKey = buildTurnKey({ sessionId, threadId, messages });
  const isFreeContinuation =
    turnKey !== null && isContinuationRequest(messages) && turnCreditLedger.consumeFreeContinuation(turnKey);
  const charge = isFreeContinuation
    ? ({ isAllowed: true, isUnlimited: false, remaining: null, message: "" } as const)
    : await chargeCreditForRequest({ request, isMockRun: isUsingMockModel });
  if (charge.isAllowed && !isFreeContinuation && !isUsingMockModel && turnKey !== null) {
    turnCreditLedger.recordChargedTurn(turnKey);
  }
  if (!charge.isAllowed) {
    /*
      resetAt (ISO) lets the chat card say when the allowance refills.
    */
    return Response.json(
      {
        error: "out_of_credits",
        message: charge.message,
        ...(charge.resetsAtMs === undefined ? {} : { resetAt: new Date(charge.resetsAtMs).toISOString() }),
      },
      { status: 429 },
    );
  }

  const stream = createUIMessageStream<FlockChatMessage>({
    /*
      Reusing the incoming message history lets continuation rounds (tool
      results, approval responses) merge into the SAME assistant message id
      instead of replaying prior tool parts as a fresh message — without
      this, every approve/deny re-renders duplicate chips client-side.
    */
    originalMessages: messages,
    execute: ({ writer }) =>
      runChatPipeline({
        model,
        modelId,
        isUsingMockModel,
        messages,
        doc: document,
        selectedBlockId,
        spokenReferences,
        pointedContext,
        inputMode,
        voicePromptVariant,
        canvasDrafts,
        threadId,
        sessionId,
        documentId,
        traceId,
        writer,
        chargeImageCredits: (amount) => chargeCreditForRequest({ request, amount }),
      }),
    onError: createChatErrorLogger({ traceId, source: "pipeline" }),
  });

  /*
    `modelId` is the REAL id in play (provider.ts guarantees it is never ""),
    so the header is the turn's model verdict, readable by the caller.
  */
  return createUIMessageStreamResponse({
    stream,
    headers: { [MODEL_RESPONSE_HEADER]: modelId },
  });
}
