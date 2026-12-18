import { describe, expect, it } from "vitest";
import { MockLanguageModelV4 } from "ai/test";
import { tool, type ModelMessage, type ToolSet } from "ai";
import { z } from "zod";
import { buildRepairToolSet, createToolCallRepairer, pickRepairTools } from "./pipeline";

/*
  Regression for the live terminal failure (owner repro, complex prompt):
  the repairer replayed a failed call's RAW STRING args verbatim inside an
  assistant tool-call part; the Google provider encoded that string into
  `function_call.args` (a protobuf Struct), the REPAIR REQUEST ITSELF was
  rejected (AI_APICallError), the repairer threw, and the SDK wrapped it in
  AI_ToolCallRepairError — one bad call became a turn-killing wall of JSON.

  Pinned here:
  1. the replayed assistant tool-call part carries an OBJECT input (never a
     string), so the repair request is always encodable;
  2. an unparseable raw input degrades to `{}` with the raw text quoted in
     the tool-result prose instead;
  3. a provider failure during the re-ask returns null (unrepaired) instead
     of throwing — the SDK then degrades the call to one failure chip and
     the turn continues.
*/

const STRINGIFIED_ENVELOPE = JSON.stringify({
  children: [{ id: "txt_ab12", type: "text" }],
  section: { id: "sec_cd34" },
  index: 0,
  name: "addSection",
});

function buildSchemaOnlyTools(): ToolSet {
  return {
    addSection: tool({
      description: "test tool",
      inputSchema: z.object({ name: z.literal("addSection") }).loose(),
    }),
  };
}

function buildCaptureThenThrowRepairer(capturedPrompts: unknown[]) {
  const model = new MockLanguageModelV4({
    doGenerate: async (options) => {
      capturedPrompts.push(options.prompt);
      throw new Error("simulated provider rejection (APICallError stand-in)");
    },
  });
  return createToolCallRepairer({
    model,
    schemaOnlyTools: buildSchemaOnlyTools(),
    staticInstructions: "test instructions",
    onRepairAttempt: () => {},
    telemetryContext: { operation: "chat.main", traceId: "test-trace", isMock: true },
  });
}

function findReplayedToolCall(prompt: unknown): { input?: unknown } | undefined {
  const messages = prompt as ModelMessage[];
  for (const message of messages) {
    if (message.role !== "assistant" || !Array.isArray(message.content)) {
      continue;
    }
    for (const part of message.content) {
      if (typeof part === "object" && part !== null && part.type === "tool-call") {
        return part as { input?: unknown };
      }
    }
  }
  return undefined;
}

describe("createToolCallRepairer (repair-request encodability + never-throw)", () => {
  it("replays stringified args as a parsed OBJECT and returns null on provider failure", async () => {
    const capturedPrompts: unknown[] = [];
    const repairer = buildCaptureThenThrowRepairer(capturedPrompts);

    const result = await repairer({
      toolCall: {
        type: "tool-call",
        toolCallId: "call_1",
        toolName: "addSection",
        input: STRINGIFIED_ENVELOPE,
      },
      tools: buildSchemaOnlyTools(),
      inputSchema: async () => ({}),
      system: "test instructions",
      messages: [],
      error: new Error("Invalid input"),
    } as never);

    /*
      Never throws; provider failure degrades to "unrepaired".
    */
    expect(result).toBeNull();

    /*
      The repair request WAS attempted, and its replayed call carried an
      object — the protobuf-encodable form.
    */
    expect(capturedPrompts.length).toBe(1);
    const replayedCall = findReplayedToolCall(capturedPrompts[0]);
    expect(replayedCall).toBeDefined();
    expect(typeof replayedCall!.input).toBe("object");
    expect(replayedCall!.input).toMatchObject({ name: "addSection", index: 0 });
  });

  it("degrades unparseable raw args to {} and quotes them in the error prose", async () => {
    const capturedPrompts: unknown[] = [];
    const repairer = buildCaptureThenThrowRepairer(capturedPrompts);

    await repairer({
      toolCall: {
        type: "tool-call",
        toolCallId: "call_2",
        toolName: "addSection",
        input: '{"truncated": tru',
      },
      tools: buildSchemaOnlyTools(),
      inputSchema: async () => ({}),
      system: "test instructions",
      messages: [],
      error: new Error("Invalid input"),
    } as never);

    const replayedCall = findReplayedToolCall(capturedPrompts[0]);
    expect(replayedCall!.input).toEqual({});
    const promptJson = JSON.stringify(capturedPrompts[0]);
    expect(promptJson).toContain("were not valid JSON");
  });
});

describe("repair rounds send only the failed tool's schema", () => {
  function buildManyTools(): ToolSet {
    const names = ["addSection", "updateText", "generateImage", "readWebPage"];
    return Object.fromEntries(
      names.map((name) => [name, tool({ description: name, inputSchema: z.object({ name: z.string() }) })]),
    );
  }

  it("pickRepairTools keeps exactly the failed tool, or null when undeclared", () => {
    const tools = buildManyTools();
    expect(Object.keys(pickRepairTools(tools, "generateImage")!)).toEqual(["generateImage"]);
    expect(pickRepairTools(tools, "doesNotExist")).toBeNull();
  });

  it("the repair request declares one tool out of many", async () => {
    const capturedTools: unknown[] = [];
    const model = new MockLanguageModelV4({
      doGenerate: async (options) => {
        capturedTools.push(options.tools);
        throw new Error("stop after capture");
      },
    });
    const repairer = createToolCallRepairer({
      model,
      schemaOnlyTools: buildManyTools(),
      staticInstructions: "x",
      onRepairAttempt: () => {},
      telemetryContext: { operation: "chat.main", traceId: "t", isMock: true },
    });
    await repairer({
      toolCall: { type: "tool-call", toolCallId: "c1", toolName: "updateText", input: "{}" },
      tools: buildManyTools(),
      inputSchema: async () => ({}),
      system: "x",
      messages: [],
      error: new Error("Invalid input"),
    } as never);
    expect(capturedTools).toHaveLength(1);
    const declared = capturedTools[0] as Array<{ name: string }>;
    expect(declared.map((entry) => entry.name)).toEqual(["updateText"]);
  });

  it("does not spend a repair round on an undeclared tool", async () => {
    let calls = 0;
    const model = new MockLanguageModelV4({
      doGenerate: async () => {
        calls += 1;
        throw new Error("should not be called");
      },
    });
    let attempts = 0;
    const repairer = createToolCallRepairer({
      model,
      schemaOnlyTools: buildManyTools(),
      staticInstructions: "x",
      onRepairAttempt: () => {
        attempts += 1;
      },
      telemetryContext: { operation: "chat.main", traceId: "t", isMock: true },
    });
    const result = await repairer({
      toolCall: { type: "tool-call", toolCallId: "c2", toolName: "ghost", input: "{}" },
      tools: buildManyTools(),
      inputSchema: async () => ({}),
      system: "x",
      messages: [],
      error: new Error("Invalid input"),
    } as never);
    expect(result).toBeNull();
    expect(calls).toBe(0);
    expect(attempts).toBe(0);
  });

  it("buildRepairToolSet adds the markup-only tools without their execute", () => {
    const registrySchemaOnly = buildManyTools();
    const executed = tool({
      description: "getBlock",
      inputSchema: z.object({ blockId: z.string() }),
      execute: async () => ({}),
    });
    const edit = tool({ description: "edit", inputSchema: z.object({ script: z.string() }) });
    const repairSet = buildRepairToolSet(registrySchemaOnly, { ...registrySchemaOnly, edit, getBlock: executed });
    expect(Object.keys(repairSet)).toEqual(expect.arrayContaining(["edit", "getBlock", "addSection"]));
    expect(repairSet.getBlock!.execute).toBeUndefined();
    expect(repairSet.addSection).toBe(registrySchemaOnly.addSection);
  });
});

describe("repaired calls keep the original thought signature", () => {
  const signature = { google: { thoughtSignature: "original-signature" } };

  function buildRepairingModel(capturedPrompts: unknown[]) {
    return new MockLanguageModelV4({
      doGenerate: async (options) => {
        capturedPrompts.push(options.prompt);
        return {
          content: [
            {
              type: "tool-call",
              toolCallId: "repair_call",
              toolName: "addSection",
              input: JSON.stringify({ name: "addSection" }),
              providerMetadata: { google: { thoughtSignature: "repair-signature" } },
            },
          ],
          finishReason: { unified: "tool-calls", raw: "STOP" },
          usage: {
            inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
            outputTokens: { total: 1, text: 1, reasoning: 0 },
          },
          warnings: [],
        } as never;
      },
    });
  }

  it("returns the repaired call with the failed call's providerMetadata and replays it in the re-ask", async () => {
    const capturedPrompts: unknown[] = [];
    const repairer = createToolCallRepairer({
      model: buildRepairingModel(capturedPrompts),
      schemaOnlyTools: buildSchemaOnlyTools(),
      staticInstructions: "x",
      onRepairAttempt: () => {},
      telemetryContext: { operation: "chat.main", traceId: "t", isMock: true },
    });
    const repaired = await repairer({
      toolCall: {
        type: "tool-call",
        toolCallId: "call_sig",
        toolName: "addSection",
        input: JSON.stringify({ name: "wrong" }),
        providerMetadata: signature,
      },
      tools: buildSchemaOnlyTools(),
      inputSchema: async () => ({}),
      system: "x",
      messages: [],
      error: new Error("Invalid input"),
    } as never);
    expect(repaired).not.toBeNull();
    expect(repaired!.providerMetadata).toEqual(signature);
    expect(JSON.parse(repaired!.input)).toEqual({ name: "addSection" });
    const replayedCall = findReplayedToolCall(capturedPrompts[0]) as { providerOptions?: unknown } | undefined;
    expect(replayedCall?.providerOptions).toEqual(signature);
  });
});
