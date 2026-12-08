import "server-only";
import { wrapLanguageModel, type LanguageModel, type LanguageModelMiddleware } from "ai";
import { ConvexHttpClient } from "convex/browser";
import { api } from "@convex/_generated/api";
import type { ModelBudgetDecision, ModelCallPriority } from "@convex/model/modelBudget";
import { logRecord } from "@/lib/observability/log";

/*
  The web half of the shared model budget (convex/modelBudget.ts holds the
  bucket, convex/model/modelBudget.ts the rules). Every real model call goes
  through here:

  - Chat, chat repair rounds and the page classifier wrap their model with
    wrapModelWithBudget({ priority: "chat" }). The middleware reserves one
    token per provider round trip, so a multi-step chat turn pays per step,
    which is what the provider counts.
  - The agent runner (/api/personas) calls reserveModelBudget({ priority:
    "agent" }) once before its single call, because a skipped agent run has
    to be answered differently from a thrown one (it is a quiet skip, not a
    failure).

  Mock runs never reach this module: they spend nothing.

  FAILS OPEN, like lib/auth/credits.ts. If the bucket cannot be reached the
  call proceeds: the provider's own limit is still behind it, and "chat broke
  because the meter broke" is the worse failure.
*/

export type { ModelBudgetDecision, ModelCallPriority };

/*
  The error a denied chat call throws. The message says "rate limit" on
  purpose: the chat UI and classifyModelError both read that phrase and show
  the friendly "over its usage limit, wait a moment" copy.
*/
export class ModelBudgetExceededError extends Error {
  readonly reason: string;
  readonly retryAfterMs: number;

  constructor({ reason, retryAfterMs }: { reason: string; retryAfterMs: number }) {
    super(
      `Flock's shared model rate limit is used up for now (${reason}). Try again in about ${Math.max(
        1,
        Math.ceil(retryAfterMs / 1000),
      )} seconds.`,
    );
    this.name = "ModelBudgetExceededError";
    this.reason = reason;
    this.retryAfterMs = retryAfterMs;
  }
}

let cachedClient: ConvexHttpClient | null = null;

function getConvexClient(): ConvexHttpClient | null {
  const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL;
  if (convexUrl === undefined) {
    return null;
  }
  cachedClient ??= new ConvexHttpClient(convexUrl);
  return cachedClient;
}

export async function reserveModelBudget({
  priority,
  documentId,
  isManual = false,
}: {
  priority: ModelCallPriority;
  documentId?: string;
  isManual?: boolean;
}): Promise<ModelBudgetDecision> {
  const client = getConvexClient();
  if (client === null) {
    return { isAllowed: true };
  }
  try {
    const decision = await client.mutation(api.modelBudget.reserveModelCall, {
      priority,
      ...(documentId !== undefined ? { documentId } : {}),
      ...(isManual ? { isManual } : {}),
    });
    if (!decision.isAllowed) {
      logRecord({
        tag: "flock.modelBudget.denied",
        priority,
        reason: decision.reason,
        retryAfterMs: decision.retryAfterMs,
        isManual,
      });
    }
    return decision;
  } catch (error) {
    logRecord({
      tag: "flock.modelBudget.unreachable",
      priority,
      message: error instanceof Error ? error.message : String(error),
    });
    return { isAllowed: true };
  }
}

/*
  Reserve before each provider round trip; throw instead of calling when the
  bucket says no. No retry and no wait: a denied chat call fails the turn
  with the rate-limit message and the person retries by hand.
*/
export function createModelBudgetMiddleware({
  priority,
  reserve = reserveModelBudget,
}: {
  priority: ModelCallPriority;
  reserve?: typeof reserveModelBudget;
}): LanguageModelMiddleware {
  async function assertBudget(): Promise<void> {
    const decision = await reserve({ priority });
    if (!decision.isAllowed) {
      throw new ModelBudgetExceededError({
        reason: decision.reason,
        retryAfterMs: decision.retryAfterMs,
      });
    }
  }
  return {
    wrapGenerate: async ({ doGenerate }) => {
      await assertBudget();
      return doGenerate();
    },
    wrapStream: async ({ doStream }) => {
      await assertBudget();
      return doStream();
    },
  };
}

export function wrapModelWithBudget(
  model: LanguageModel,
  { priority }: { priority: ModelCallPriority },
): LanguageModel {
  if (typeof model === "string") {
    return model;
  }
  return wrapLanguageModel({ model, middleware: createModelBudgetMiddleware({ priority }) });
}
