import { describe, expect, it } from "vitest";
import type { Operation } from "@flock/email-sdk";
import type { FlockChatMessage } from "@/lib/chat-contract";
import { describeAgentStep, getLiveStep, getOperationStep, getScriptStep } from "./agent-step";

function messageWith(part: Record<string, unknown>): FlockChatMessage {
  return { id: "m", role: "assistant", parts: [part] } as unknown as FlockChatMessage;
}

describe("getScriptStep", () => {
  it("waits for the whole id before naming a block", () => {
    expect(getScriptStep("set btn_pr")).toBeNull();
    expect(getScriptStep("set btn_prim lab")).toEqual({ blockId: "btn_prim", action: "update" });
  });

  it("says what a property change is about", () => {
    expect(getScriptStep("set btn_prim label=Go")?.action).toBe("reword");
    expect(getScriptStep("set btn_prim borderRadius=24")?.action).toBe("restyle");
    expect(getScriptStep("set img_hero src=x")?.action).toBe("swapPicture");
    expect(getScriptStep("set sec_a btn_b.label=Go")?.action).toBe("reword");
  });

  it("follows the line being written", () => {
    expect(getScriptStep("set btn_prim label=Go\ntext txt_lead <h1>Hi")).toEqual({
      blockId: "txt_lead",
      action: "reword",
    });
  });

  it("stays on the last block while the next one is still being named", () => {
    expect(getScriptStep("text txt_lead <h1>Hi</h1>\nset img_he")).toEqual({ blockId: "txt_lead", action: "reword" });
  });

  it("names no block for an insert but knows where it goes, and nothing for an email-wide change", () => {
    expect(getScriptStep("set btn_prim label=Go\ninsert after=sec_hero <section>")).toEqual({
      blockId: null,
      action: "add",
      nearBlockId: "sec_hero",
    });
    expect(getScriptStep("theme paragraphFontSize=18 ")).toBeNull();
  });
});

describe("getLiveStep", () => {
  it("reads the running step, for scripts and for single tools", () => {
    expect(
      getLiveStep(messageWith({ type: "tool-edit", state: "input-streaming", input: { script: "remove btn_prim " } })),
    ).toEqual({ blockId: "btn_prim", action: "remove" });
    expect(
      getLiveStep(messageWith({ type: "tool-updateText", state: "input-available", input: { blockId: "txt_lead" } })),
    ).toEqual({ blockId: "txt_lead", action: "reword" });
  });

  it("is silent for finished steps and for steps that only read", () => {
    expect(
      getLiveStep(messageWith({ type: "tool-updateText", state: "output-available", input: { blockId: "txt_lead" } })),
    ).toBeNull();
    expect(
      getLiveStep(messageWith({ type: "tool-getBlock", state: "input-available", input: { blockId: "txt_lead" } })),
    ).toBeNull();
  });
});

describe("getOperationStep", () => {
  it("names the reworded part when a change touches several properties", () => {
    const operation = {
      name: "updateBlockProperties",
      blockId: "btn_a",
      properties: { borderRadius: 24, label: "Go" },
    } as unknown as Operation;
    expect(getOperationStep(operation)).toEqual({ blockId: "btn_a", action: "reword" });
  });
});

describe("describeAgentStep", () => {
  const headline = {
    type: "text",
    properties: { text: { type: "doc", content: [{ type: "heading", content: [{ type: "text", text: "Hi" }] }] } },
  };

  it("names the block and changes tense once the change is in", () => {
    expect(describeAgentStep({ action: "reword", block: headline, isDone: false })).toBe("Rewriting the headline");
    expect(describeAgentStep({ action: "reword", block: headline, isDone: true })).toBe("Rewrote the headline");
    expect(describeAgentStep({ action: "swapPicture", block: { type: "image" }, isDone: false })).toBe(
      "Changing the picture",
    );
  });

  it("stays plain when the block is gone or of an unknown type", () => {
    expect(describeAgentStep({ action: "remove", block: undefined, isDone: true })).toBe("Removed a block");
    expect(describeAgentStep({ action: "update", block: { type: "code" }, isDone: false })).toBe("Updating this block");
  });

  it("does not name the neighbour of a block being added", () => {
    expect(describeAgentStep({ action: "add", block: headline, isDone: false })).toBe("Adding a block");
    expect(describeAgentStep({ action: "add", block: { type: "section" }, isDone: true })).toBe("Added the section");
  });

  it("counts the blocks when one change covered several", () => {
    expect(describeAgentStep({ action: "restyle", block: headline, isDone: true, blockCount: 3 })).toBe(
      "Updated 3 blocks",
    );
  });
});
