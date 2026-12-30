import { describe, expect, it } from "vitest";
import type { FlockChatMessage } from "@/lib/chat-contract";
import { getLiveTargetBlockId, getScriptTargetId } from "./live-target-block";

function messageWith(part: Record<string, unknown>): FlockChatMessage {
  return { id: "m", role: "assistant", parts: [part] } as unknown as FlockChatMessage;
}

describe("getScriptTargetId", () => {
  it("waits for the whole id before naming a block", () => {
    expect(getScriptTargetId("set btn_pr")).toBeNull();
    expect(getScriptTargetId("set btn_prim lab")).toBe("btn_prim");
  });

  it("follows the line being written", () => {
    expect(getScriptTargetId("set btn_prim label=Go\ntext txt_lead <h1>Hi")).toBe("txt_lead");
  });

  it("names no block for an insert or an email-wide change", () => {
    expect(getScriptTargetId("set btn_prim label=Go\ninsert after=sec_hero <section>")).toBeNull();
    expect(getScriptTargetId("theme paragraphFontSize=18 ")).toBeNull();
  });
});

describe("getLiveTargetBlockId", () => {
  it("reads the running step's block, for scripts and for single tools", () => {
    expect(
      getLiveTargetBlockId(messageWith({ type: "tool-edit", state: "input-streaming", input: { script: "remove btn_prim " } })),
    ).toBe("btn_prim");
    expect(
      getLiveTargetBlockId(
        messageWith({ type: "tool-updateText", state: "input-available", input: { blockId: "txt_lead" } }),
      ),
    ).toBe("txt_lead");
  });

  it("is silent for finished steps and for steps that only read", () => {
    expect(
      getLiveTargetBlockId(messageWith({ type: "tool-updateText", state: "output-available", input: { blockId: "txt_lead" } })),
    ).toBeNull();
    expect(
      getLiveTargetBlockId(messageWith({ type: "tool-getBlock", state: "input-available", input: { blockId: "txt_lead" } })),
    ).toBeNull();
  });
});
