import { describe, expect, it, vi } from "vitest";
import {
  createFullBucket,
  decideModelCall,
  MINUTE_MS,
  MODEL_BUDGET_CONFIG,
  refillBucket,
  type BucketState,
} from "@convex/model/modelBudget";
import { createModelBudgetMiddleware, ModelBudgetExceededError } from "./model-budget";

const NOW_MS = 1_800_000_000_000;

function bucketWith(tokens: Partial<BucketState>): BucketState {
  return { ...createFullBucket({ nowMs: NOW_MS }), ...tokens };
}

describe("model budget refill", () => {
  it("refills the minute bucket at its rate and never past capacity", () => {
    const halfMinuteLater = refillBucket({
      state: bucketWith({ minuteTokens: 0 }),
      nowMs: NOW_MS + MINUTE_MS / 2,
    });
    expect(halfMinuteLater.minuteTokens).toBeCloseTo(MODEL_BUDGET_CONFIG.minuteCapacity / 2);

    const muchLater = refillBucket({ state: bucketWith({ minuteTokens: 0 }), nowMs: NOW_MS + 10 * MINUTE_MS });
    expect(muchLater.minuteTokens).toBe(MODEL_BUDGET_CONFIG.minuteCapacity);
  });

  it("lets a chat call through again once the minute bucket refills", () => {
    const empty = bucketWith({ minuteTokens: 0 });
    expect(decideModelCall({ state: empty, nowMs: NOW_MS, priority: "chat" }).decision.isAllowed).toBe(false);
    expect(
      decideModelCall({ state: empty, nowMs: NOW_MS + MINUTE_MS / 10, priority: "chat" }).decision.isAllowed,
    ).toBe(true);
  });

  it("spends one token from both buckets on a granted call", () => {
    const { nextState } = decideModelCall({ state: bucketWith({}), nowMs: NOW_MS, priority: "chat" });
    expect(nextState.minuteTokens).toBe(MODEL_BUDGET_CONFIG.minuteCapacity - 1);
    expect(nextState.dayTokens).toBe(MODEL_BUDGET_CONFIG.dayCapacity - 1);
  });
});

describe("model budget priority", () => {
  it("lets chat spend the reserve that agents may not touch", () => {
    const atReserve = bucketWith({ minuteTokens: MODEL_BUDGET_CONFIG.chatMinuteReserve });
    expect(decideModelCall({ state: atReserve, nowMs: NOW_MS, priority: "chat" }).decision).toEqual({
      isAllowed: true,
    });
    expect(decideModelCall({ state: atReserve, nowMs: NOW_MS, priority: "agent" }).decision).toMatchObject({
      isAllowed: false,
      reason: "budget-low",
    });
  });

  it("skips agents when the day is down to chat's reserve, even for a manual check", () => {
    const lowDay = bucketWith({ dayTokens: MODEL_BUDGET_CONFIG.chatDayReserve });
    const decision = decideModelCall({ state: lowDay, nowMs: NOW_MS, priority: "agent", isManual: true }).decision;
    expect(decision).toMatchObject({ isAllowed: false, reason: "budget-low" });
  });

  it("tells chat the day is used up when the day bucket is empty", () => {
    const emptyDay = bucketWith({ dayTokens: 0 });
    expect(decideModelCall({ state: emptyDay, nowMs: NOW_MS, priority: "chat" }).decision).toMatchObject({
      isAllowed: false,
      reason: "daily-limit",
    });
  });
});

describe("model budget per-email agent limit", () => {
  it("runs agents at most once a minute per email", () => {
    const decision = decideModelCall({
      state: bucketWith({}),
      nowMs: NOW_MS,
      priority: "agent",
      lastAgentRunAtMs: NOW_MS - 20_000,
    }).decision;
    expect(decision).toEqual({ isAllowed: false, reason: "email-minute-limit", retryAfterMs: 40_000 });
  });

  it("allows the next agent run once the minute has passed", () => {
    const decision = decideModelCall({
      state: bucketWith({}),
      nowMs: NOW_MS,
      priority: "agent",
      lastAgentRunAtMs: NOW_MS - MINUTE_MS,
    }).decision;
    expect(decision.isAllowed).toBe(true);
  });

  it("lets a person's Try again skip the minute rule", () => {
    const decision = decideModelCall({
      state: bucketWith({}),
      nowMs: NOW_MS,
      priority: "agent",
      lastAgentRunAtMs: NOW_MS - 5_000,
      isManual: true,
    }).decision;
    expect(decision.isAllowed).toBe(true);
  });

  it("keeps a denied call from spending a token", () => {
    const state = bucketWith({ minuteTokens: 9 });
    const { nextState } = decideModelCall({
      state,
      nowMs: NOW_MS,
      priority: "agent",
      lastAgentRunAtMs: NOW_MS - 1_000,
    });
    expect(nextState.minuteTokens).toBe(9);
  });
});

describe("model budget middleware", () => {
  it("throws a rate-limit error without calling the model when the budget says no", async () => {
    const middleware = createModelBudgetMiddleware({
      priority: "chat",
      reserve: async () => ({ isAllowed: false, reason: "minute-limit", retryAfterMs: 4_000 }),
    });
    const doGenerate = vi.fn();
    await expect(
      middleware.wrapGenerate!({ doGenerate, doStream: vi.fn(), params: {} as never, model: {} as never }),
    ).rejects.toBeInstanceOf(ModelBudgetExceededError);
    expect(doGenerate).not.toHaveBeenCalled();
  });

  it("uses the rate-limit wording the chat error bubble already recognizes", () => {
    const error = new ModelBudgetExceededError({ reason: "minute-limit", retryAfterMs: 4_000 });
    expect(error.message).toMatch(/rate limit/i);
  });
});
