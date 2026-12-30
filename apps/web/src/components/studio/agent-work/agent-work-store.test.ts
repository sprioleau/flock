import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Operation } from "@flock/email-sdk";
import {
  beginAgentTurn,
  getAgentBlockPhase,
  getIsAgentWorkingOnDraft,
  LAND_MS,
  landAgentOperations,
  LEAVE_MS,
  MIN_TARGET_DWELL_MS,
  setAgentTargetBlock,
  setIsAgentTurnActive,
  SETTLED_MS,
} from "./agent-work-store";

const setButton = { name: "updateBlockProperties", blockId: "btn_a", properties: {} } as unknown as Operation;

describe("agent work store", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    beginAgentTurn("doc_a");
    setIsAgentTurnActive(true);
  });
  afterEach(() => {
    setIsAgentTurnActive(false);
    vi.runAllTimers();
    vi.useRealTimers();
  });

  it("marks only the draft the turn began in, and only while it runs", () => {
    expect(getIsAgentWorkingOnDraft("doc_a")).toBe(true);
    expect(getIsAgentWorkingOnDraft("doc_b")).toBe(false);
    setIsAgentTurnActive(false);
    expect(getIsAgentWorkingOnDraft("doc_a")).toBe(false);
  });

  it("works on a block, lands it, then stays quiet through the server's echo", () => {
    setAgentTargetBlock("btn_a");
    expect(getAgentBlockPhase("doc_a", "btn_a")).toBe("working");
    expect(getAgentBlockPhase("doc_b", "btn_a")).toBeNull();
    landAgentOperations([setButton]);
    setIsAgentTurnActive(false);
    expect(getAgentBlockPhase("doc_a", "btn_a")).toBe("landing");
    vi.advanceTimersByTime(LAND_MS);
    expect(getAgentBlockPhase("doc_a", "btn_a")).toBe("settled");
    vi.advanceTimersByTime(SETTLED_MS);
    expect(getAgentBlockPhase("doc_a", "btn_a")).toBeNull();
  });

  it("never lands a block when the turn stops with nothing applied", () => {
    setAgentTargetBlock("btn_a");
    setIsAgentTurnActive(false);
    expect(getAgentBlockPhase("doc_a", "btn_a")).toBe("leaving");
    vi.advanceTimersByTime(LEAVE_MS);
    expect(getAgentBlockPhase("doc_a", "btn_a")).toBeNull();
  });

  it("holds a block briefly and skips to the latest when targets race by", () => {
    setAgentTargetBlock("btn_a");
    setAgentTargetBlock("btn_b");
    setAgentTargetBlock("btn_c");
    expect(getAgentBlockPhase("doc_a", "btn_a")).toBe("working");
    vi.advanceTimersByTime(MIN_TARGET_DWELL_MS);
    expect(getAgentBlockPhase("doc_a", "btn_b")).toBeNull();
    expect(getAgentBlockPhase("doc_a", "btn_c")).toBe("working");
  });

  it("drops a queued block when the turn ends first", () => {
    setAgentTargetBlock("btn_a");
    setAgentTargetBlock("btn_b");
    setIsAgentTurnActive(false);
    vi.advanceTimersByTime(MIN_TARGET_DWELL_MS * 2);
    expect(getAgentBlockPhase("doc_a", "btn_b")).toBeNull();
  });
});
