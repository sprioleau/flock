import { v } from "convex/values";
import { mutation, query, type MutationCtx } from "./_generated/server";
import {
  decideModelCall,
  MODEL_BUDGET_CONFIG,
  refillBucket,
  type BucketState,
} from "./model/modelBudget";

/*
  The shared model budget, persisted. Every real model call in the web app
  reserves one token here first (apps/web/src/lib/model-budget.ts wraps the
  model so each provider round trip asks). The rules live in
  convex/model/modelBudget.ts; this module only loads and saves the rows.

  Public on purpose, the same posture as authCredits.spend and
  personas.setPersonaStatus: the Next routes call it through an
  unauthenticated ConvexHttpClient. The worst a direct caller can do is spend
  tokens and make the app skip its own agent runs sooner; it can never
  unlock a model call, because the call itself happens in the route.

  One mutation, one row: Convex serializes writes to the bucket row, so two
  concurrent reservations can never both take the last token.
*/

const BUCKET_KEY = "bucket:gemini";

function buildAgentEmailKey(documentId: string): string {
  return `agent-email:${documentId}`;
}

async function readRow(ctx: MutationCtx, key: string) {
  return await ctx.db
    .query("modelBudget")
    .withIndex("by_key", (q) => q.eq("key", key))
    .unique();
}

function toBucketState(row: {
  minuteTokens?: number;
  dayTokens?: number;
  refilledAtMs?: number;
} | null): BucketState | null {
  if (
    row === null ||
    row.minuteTokens === undefined ||
    row.dayTokens === undefined ||
    row.refilledAtMs === undefined
  ) {
    return null;
  }
  return { minuteTokens: row.minuteTokens, dayTokens: row.dayTokens, refilledAtMs: row.refilledAtMs };
}

export const reserveModelCall = mutation({
  args: {
    priority: v.union(v.literal("chat"), v.literal("agent")),
    /*
      Agent runs only: the email the run reviews (the per-email minute rule).
    */
    documentId: v.optional(v.string()),
    /*
      A person asked for this run (Check now, Try again).
    */
    isManual: v.optional(v.boolean()),
  },
  returns: v.union(
    v.object({ isAllowed: v.literal(true) }),
    v.object({
      isAllowed: v.literal(false),
      reason: v.union(
        v.literal("minute-limit"),
        v.literal("daily-limit"),
        v.literal("budget-low"),
        v.literal("email-minute-limit"),
      ),
      retryAfterMs: v.number(),
    }),
  ),
  handler: async (ctx, args) => {
    const nowMs = Date.now();
    const bucketRow = await readRow(ctx, BUCKET_KEY);
    const emailRow =
      args.priority === "agent" && args.documentId !== undefined
        ? await readRow(ctx, buildAgentEmailKey(args.documentId))
        : null;

    const { decision, nextState } = decideModelCall({
      state: toBucketState(bucketRow),
      nowMs,
      priority: args.priority,
      lastAgentRunAtMs: emailRow?.lastAgentRunAtMs ?? null,
      isManual: args.isManual === true,
    });

    if (bucketRow === null) {
      await ctx.db.insert("modelBudget", { key: BUCKET_KEY, ...nextState });
    } else {
      await ctx.db.patch(bucketRow._id, nextState);
    }

    if (decision.isAllowed && args.priority === "agent" && args.documentId !== undefined) {
      if (emailRow === null) {
        await ctx.db.insert("modelBudget", {
          key: buildAgentEmailKey(args.documentId),
          lastAgentRunAtMs: nowMs,
        });
      } else {
        await ctx.db.patch(emailRow._id, { lastAgentRunAtMs: nowMs });
      }
    }
    return decision;
  },
});

/*
  Read-only view of the bucket for operators (dashboard or `npx convex run`).
*/
export const getModelBudget = query({
  args: {},
  returns: v.object({
    minuteTokens: v.number(),
    dayTokens: v.number(),
    minuteCapacity: v.number(),
    dayCapacity: v.number(),
  }),
  handler: async (ctx) => {
    const row = await ctx.db
      .query("modelBudget")
      .withIndex("by_key", (q) => q.eq("key", BUCKET_KEY))
      .unique();
    const state = toBucketState(row);
    const nowMs = Date.now();
    const refilled =
      state === null
        ? { minuteTokens: MODEL_BUDGET_CONFIG.minuteCapacity, dayTokens: MODEL_BUDGET_CONFIG.dayCapacity }
        : refillBucket({ state, nowMs });
    return {
      minuteTokens: Math.floor(refilled.minuteTokens),
      dayTokens: Math.floor(refilled.dayTokens),
      minuteCapacity: MODEL_BUDGET_CONFIG.minuteCapacity,
      dayCapacity: MODEL_BUDGET_CONFIG.dayCapacity,
    };
  },
});
