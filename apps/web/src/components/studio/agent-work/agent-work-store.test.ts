import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Operation } from "@flock/email-sdk";
import {
  beginAgentTurn,
  CURSOR_DONE_MS,
  getAgentBlockPhase,
  getAgentCursor,
  getIsAgentWorkingOnDraft,
  LAND_MS,
  landAgentOperations,
  LEAVE_MS,
  MIN_TARGET_DWELL_MS,
  setAgentStep,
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
    setAgentStep({ blockId: "btn_a", action: "restyle" });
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
    setAgentStep({ blockId: "btn_a", action: "restyle" });
    setIsAgentTurnActive(false);
    expect(getAgentBlockPhase("doc_a", "btn_a")).toBe("leaving");
    vi.advanceTimersByTime(LEAVE_MS);
    expect(getAgentBlockPhase("doc_a", "btn_a")).toBeNull();
  });

  it("holds a block briefly and skips to the latest when targets race by", () => {
    setAgentStep({ blockId: "btn_a", action: "restyle" });
    setAgentStep({ blockId: "btn_b", action: "restyle" });
    setAgentStep({ blockId: "btn_c", action: "restyle" });
    expect(getAgentBlockPhase("doc_a", "btn_a")).toBe("working");
    vi.advanceTimersByTime(MIN_TARGET_DWELL_MS);
    expect(getAgentBlockPhase("doc_a", "btn_b")).toBeNull();
    expect(getAgentBlockPhase("doc_a", "btn_c")).toBe("working");
  });

  it("drops a queued block when the turn ends first", () => {
    setAgentStep({ blockId: "btn_a", action: "restyle" });
    setAgentStep({ blockId: "btn_b", action: "restyle" });
    setIsAgentTurnActive(false);
    vi.advanceTimersByTime(MIN_TARGET_DWELL_MS * 2);
    expect(getAgentBlockPhase("doc_a", "btn_b")).toBeNull();
  });

  it("keeps the cursor on the canvas between changes, and leaves with the turn", () => {
    setAgentStep({ blockId: null, action: "add" });
    expect(getAgentCursor("doc_a")).toBeNull();
    setAgentStep({ blockId: "btn_a", action: "update" });
    setAgentStep({ blockId: "btn_a", action: "restyle" });
    expect(getAgentCursor("doc_a")).toMatchObject({ blockId: "btn_a", action: "restyle", state: "working" });
    expect(getAgentCursor("doc_b")).toBeNull();
    landAgentOperations([setButton]);
    setAgentStep(null);
    expect(getAgentCursor("doc_a")).toMatchObject({ blockId: "btn_a", state: "done", blockCount: 1 });
    vi.advanceTimersByTime(CURSOR_DONE_MS);
    expect(getAgentCursor("doc_a")?.state).toBe("thinking");
    setIsAgentTurnActive(false);
    expect(getAgentCursor("doc_a")).toBeNull();
  });

  it("finishes saying what it did when the turn ends on a change", () => {
    setAgentStep({ blockId: "btn_a", action: "restyle" });
    landAgentOperations([setButton]);
    setIsAgentTurnActive(false);
    expect(getAgentCursor("doc_a")?.state).toBe("done");
    vi.advanceTimersByTime(CURSOR_DONE_MS);
    expect(getAgentCursor("doc_a")).toBeNull();
  });

  it("never claims a change that was not applied", () => {
    setAgentStep({ blockId: "btn_a", action: "restyle" });
    setAgentStep(null);
    vi.advanceTimersByTime(MIN_TARGET_DWELL_MS);
    expect(getAgentCursor("doc_a")?.state).toBe("thinking");
    setIsAgentTurnActive(false);
    expect(getAgentCursor("doc_a")).toBeNull();
  });

  it("goes where a new block will land, without marking the neighbour as edited", () => {
    setAgentStep({ blockId: null, action: "add", nearBlockId: "sec_a" });
    expect(getAgentCursor("doc_a")).toMatchObject({ blockId: "sec_a", action: "add", state: "working" });
    expect(getAgentBlockPhase("doc_a", "sec_a")).toBeNull();
  });
});
