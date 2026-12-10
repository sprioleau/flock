import { describe, expect, it, vi } from "vitest";
import { createUIMessageStream, type UIMessageChunk } from "ai";
import { Chat } from "@ai-sdk/react";
import type { FlockChatMessage } from "@/lib/chat-contract";
import {
  createUserChatMessage,
  getChatMessageText,
  getVisibleThreadProvisioningError,
  isChatLifecycleCurrent,
  isInterruptedTurnRetrySafe,
  getSettledTurnParts,
  mergePersistedChatMessages,
  readCachedTurnParts,
  restoreCachedTurnParts,
  shouldApplyChatHydration,
  toPersistedChatMessages,
  writeCachedTurnParts,
} from "./durable-chat";

function message(
  input: { id: string; role: "user" | "assistant"; text: string },
): FlockChatMessage {
  return { id: input.id, role: input.role, parts: [{ type: "text", text: input.text }] } as FlockChatMessage;
}

describe("durable canvas chat mapping", () => {
  it("keeps a stable custom id on a new user message without entering replacement mode", async () => {
    const requests: FlockChatMessage[][] = [];
    const transport = {
      sendMessages: ({ messages }: { messages: FlockChatMessage[] }) => {
        requests.push(messages);
        return Promise.resolve(createAssistantStream("received"));
      },
      reconnectToStream: async (): Promise<ReadableStream<UIMessageChunk> | null> => null,
    };
    const chat = new Chat<FlockChatMessage>({ id: "thread-1", transport });
    const userMessageId = "user:turn-1";

    await expect(
      chat.sendMessage(createUserChatMessage({ id: userMessageId, text: "Make a draft" })),
    ).resolves.toBeUndefined();

    expect(requests[0]?.[0]).toMatchObject({
      id: userMessageId,
      role: "user",
      parts: [{ type: "text", text: "Make a draft" }],
    });
    expect(chat.messages.some((message) => message.role === "assistant")).toBe(true);
  });

  it("preserves generation metadata on the first message and streams repeated turns", async () => {
    const requests: FlockChatMessage[][] = [];
    const transport = {
      sendMessages: ({ messages }: { messages: FlockChatMessage[] }) => {
        requests.push(messages);
        return Promise.resolve(createAssistantStream(`reply-${requests.length}`));
      },
      reconnectToStream: async (): Promise<ReadableStream<UIMessageChunk> | null> => null,
    };
    const chat = new Chat<FlockChatMessage>({ id: "thread-2", transport });
    const firstId = "user:turn-1";
    const secondId = "user:turn-2";

    await expect(
      chat.sendMessage(
        createUserChatMessage({
          id: firstId,
          text: "Create from this source",
          generationRequest: {
            kind: "ideate",
            sourceDocumentId: "doc-source",
            direction: "Keep the visual language",
          },
        }),
      ),
    ).resolves.toBeUndefined();
    await expect(
      chat.sendMessage(createUserChatMessage({ id: secondId, text: "Now make another version" })),
    ).resolves.toBeUndefined();

    expect(requests).toHaveLength(2);
    expect(requests[0]?.[0]).toMatchObject({ id: firstId, role: "user" });
    expect(requests[0]?.[0]?.parts[1]).toMatchObject({
      type: "data-generation-request",
      data: { sourceDocumentId: "doc-source" },
    });
    expect(requests[1]?.at(-1)).toMatchObject({ id: secondId, role: "user" });
    expect(chat.messages.filter((message) => message.role === "assistant")).toHaveLength(2);
    expect(chat.messages.map((message) => message.id)).toContain(firstId);
    expect(chat.messages.map((message) => message.id)).toContain(secondId);
  });

  it("uses replacement mode only when retrying an existing user message", async () => {
    const requests: FlockChatMessage[][] = [];
    const transport = {
      sendMessages: ({ messages }: { messages: FlockChatMessage[] }) => {
        requests.push(messages);
        return Promise.resolve(createAssistantStream("retry response"));
      },
      reconnectToStream: async (): Promise<ReadableStream<UIMessageChunk> | null> => null,
    };
    const chat = new Chat<FlockChatMessage>({ id: "thread-3", transport });
    const userMessageId = "user:turn-1";

    await chat.sendMessage(createUserChatMessage({ id: userMessageId, text: "Try this" }));
    await expect(chat.sendMessage({ text: "Try this again", messageId: userMessageId })).resolves
      .toBeUndefined();

    expect(requests).toHaveLength(2);
    expect(requests[1]?.filter((message) => message.role === "user")).toHaveLength(1);
    expect(requests[1]?.find((message) => message.role === "user")).toMatchObject({
      id: userMessageId,
      parts: [{ type: "text", text: "Try this again" }],
    });
  });

  it("hydrates ordered persisted turns as text parts", () => {
    const messages = toPersistedChatMessages([
      { turnId: "assistant-1", role: "assistant", content: "Done", sequence: 2 },
      { turnId: "user-1", role: "user", content: "Make it bold", sequence: 1 },
    ]);

    expect(messages).toEqual([
      message({ id: "user-1", role: "user", text: "Make it bold" }),
      message({ id: "assistant-1", role: "assistant", text: "Done" }),
    ]);
    expect(getChatMessageText(messages[1]!)).toBe("Done");
  });

  it("keeps each step's prose as its own paragraph when saving a turn", () => {
    const text = getChatMessageText({
      parts: [
        { type: "text", text: "Updating the selected block." },
        { type: "step-start" },
        { type: "text", text: "" },
        { type: "text", text: "Done." },
      ],
    } as Pick<FlockChatMessage, "parts">);

    expect(text).toBe("Updating the selected block.\n\nDone.");
  });

  it("merges server hydration without duplicating live messages", () => {
    const persisted = [
      message({ id: "user-1", role: "user", text: "Hello" }),
      message({ id: "assistant-1", role: "assistant", text: "Hi" }),
    ];
    const live = [
      message({ id: "user-1", role: "user", text: "Hello" }),
      message({ id: "assistant-2", role: "assistant", text: "New" }),
    ];

    expect(mergePersistedChatMessages(persisted, live).map((item) => item.id)).toEqual([
      "user-1",
      "assistant-1",
      "assistant-2",
    ]);
  });

  it("keeps a live clarification in its original turn when persisted turns omit it", () => {
    const persisted = [
      message({ id: "user-1", role: "user", text: "Create a draft from this page." }),
      message({ id: "user-2", role: "user", text: "Use the source page style." }),
      message({ id: "assistant-2", role: "assistant", text: "I created the draft." }),
    ];
    const live = [
      persisted[0]!,
      {
        id: "assistant-1",
        role: "assistant",
        parts: [
          {
            type: "tool-askForClarification",
            toolCallId: "clarification-1",
            state: "input-available",
            input: {
              question: "Which visual style should the new draft use?",
              options: ["Use the current brand kit", "Use the source page style"],
            },
          },
        ],
      },
      persisted[1]!,
      persisted[2]!,
    ] as FlockChatMessage[];

    expect(mergePersistedChatMessages(persisted, live).map((item) => item.id)).toEqual([
      "user-1",
      "assistant-1",
      "user-2",
      "assistant-2",
    ]);
  });

  it("does not move a stale clarification after the newest assistant turn", () => {
    const persisted = [
      message({ id: "user-1", role: "user", text: "Create a draft." }),
      message({ id: "assistant-2", role: "assistant", text: "Done." }),
    ];
    const clarification = {
      id: "assistant-1",
      role: "assistant" as const,
      parts: [
        {
          type: "tool-askForClarification" as const,
          toolCallId: "clarification-1",
          state: "input-available" as const,
          input: {
            question: "Which style?",
            options: ["Brand kit", "Source page"],
          },
        },
      ],
    } as FlockChatMessage;
    const live = [persisted[0]!, clarification, persisted[1]!] as FlockChatMessage[];

    const merged = mergePersistedChatMessages(persisted, live);
    expect(merged.findIndex((item) => item.id === clarification.id)).toBeLessThan(
      merged.findIndex((item) => item.id === "assistant-2"),
    );
  });

  it("applies one hydration snapshot once, then allows a changed snapshot", () => {
    const persistedTurns = [
      { turnId: "user-1", role: "user" as const, content: "Hello", sequence: 1 },
    ];

    expect(
      shouldApplyChatHydration({
        currentThreadKey: "canvas-1:thread-1",
        hydratedThreadKey: null,
        persistedTurns,
        isSamePersistedSnapshot: false,
      }),
    ).toBe(true);
    expect(
      shouldApplyChatHydration({
        currentThreadKey: "canvas-1:thread-1",
        hydratedThreadKey: "canvas-1:thread-1",
        persistedTurns,
        isSamePersistedSnapshot: true,
      }),
    ).toBe(false);
    expect(
      shouldApplyChatHydration({
        currentThreadKey: "canvas-1:thread-1",
        hydratedThreadKey: "canvas-1:thread-1",
        persistedTurns: [...persistedTurns],
        isSamePersistedSnapshot: false,
      }),
    ).toBe(true);
  });

  it("rejects lifecycle callbacks from a previous canvas or thread", () => {
    expect(
      isChatLifecycleCurrent({
        originCanvasId: "canvas-1",
        originSessionId: "session-1",
        originThreadKey: "canvas-1:thread-1",
        currentCanvasId: "canvas-2",
        currentSessionId: "session-1",
        currentThreadKey: "canvas-2:thread-2",
      }),
    ).toBe(false);
    expect(
      isChatLifecycleCurrent({
        originCanvasId: "canvas-1",
        originSessionId: "session-1",
        originThreadKey: "canvas-1:thread-1",
        currentCanvasId: "canvas-1",
        currentSessionId: "session-1",
        currentThreadKey: "canvas-1:thread-1",
      }),
    ).toBe(true);
  });

  it("shows provisioning retry only for the current canvas without a thread", () => {
    expect(
      getVisibleThreadProvisioningError({
        error: "Retry me",
        errorKey: "canvas-1",
        currentCanvasKey: "canvas-1",
        hasThread: false,
      }),
    ).toBe("Retry me");
    expect(
      getVisibleThreadProvisioningError({
        error: "Stale",
        errorKey: "canvas-1",
        currentCanvasKey: "canvas-2",
        hasThread: false,
      }),
    ).toBeUndefined();
    expect(
      getVisibleThreadProvisioningError({
        error: "Already loaded",
        errorKey: "canvas-1",
        currentCanvasKey: "canvas-1",
        hasThread: true,
      }),
    ).toBeUndefined();
  });

  it("defers tool persistence only while a continuation can still settle", async () => {
    const { shouldDeferAssistantPersistence, MAX_AUTO_CONTINUATIONS_PER_TURN } = await import(
      "./use-flock-chat"
    );
    const completedToolMessage = {
      id: "assistant-1",
      role: "assistant" as const,
      parts: [
        {
          type: "tool-updateBlockProperties",
          toolCallId: "call-1",
          state: "output-available",
          input: {},
          output: { status: "applied" },
        },
      ],
    } as FlockChatMessage;
    expect(
      shouldDeferAssistantPersistence({
        message: completedToolMessage,
        messages: [completedToolMessage],
        finishReason: "tool-calls",
        isMockEnabled: false,
        autoContinuationCount: 0,
      }),
    ).toBe(true);
    expect(
      shouldDeferAssistantPersistence({
        message: completedToolMessage,
        messages: [completedToolMessage],
        finishReason: "tool-calls",
        isMockEnabled: false,
        autoContinuationCount: MAX_AUTO_CONTINUATIONS_PER_TURN,
      }),
    ).toBe(false);
  });

  /*
    The reported redesign turn ended after its second client-applied call.
    A turn must be able to load a skill, edit, and still confirm.
  */
  it("allows several automatic continuations in one turn", async () => {
    const { MAX_AUTO_CONTINUATIONS_PER_TURN } = await import("./use-flock-chat");
    expect(MAX_AUTO_CONTINUATIONS_PER_TURN).toBeGreaterThanOrEqual(3);
  });

  it("settles a rejected client executor with one safe terminal error", async () => {
    const { settleClientToolCall } = await import("./use-flock-chat");
    const outputs: unknown[] = [];

    settleClientToolCall({
      tool: "createDraft",
      toolCallId: "call-rejected",
      execute: async () => {
        throw new Error("provider secret should not reach the model");
      },
      toOutput: () => ({ status: "created" }),
      addToolOutput: (output) => {
        outputs.push(output);
      },
    });

    await vi.waitFor(() => expect(outputs).toHaveLength(1));
    expect(outputs[0]).toMatchObject({
      state: "output-error",
      tool: "createDraft",
      toolCallId: "call-rejected",
    });
    expect(JSON.parse(String((outputs[0] as { errorText: string }).errorText))).toEqual({
      kind: "flock-chat-error",
      failureKind: "retryable",
      errors: [
        {
          code: "client_executor_failed",
          message: "Flock couldn't complete that action. Try again.",
        },
      ],
    });
  });

  it("turns a successful executor formatting failure into one terminal error", async () => {
    const { settleClientToolCall } = await import("./use-flock-chat");
    const outputs: unknown[] = [];

    settleClientToolCall({
      tool: "applyThemeToDraft",
      toolCallId: "call-format-failed",
      execute: async () => ({ status: "applied" }),
      toOutput: () => {
        throw new Error("formatter secret should not escape");
      },
      addToolOutput: (output) => {
        outputs.push(output);
      },
    });

    await vi.waitFor(() => expect(outputs).toHaveLength(1));
    expect(outputs[0]).toMatchObject({
      state: "output-error",
      tool: "applyThemeToDraft",
      toolCallId: "call-format-failed",
    });
  });

  it("allows replay only when the interrupted turn is proven tool-free", () => {
    expect(
      isInterruptedTurnRetrySafe({
        userMessageId: "user-1",
        messages: [message({ id: "user-1", role: "user", text: "Make it warmer." })],
      }),
    ).toBe(true);
  });

  it.each([
    "tool-updateBlockProperties",
    "tool-createDraft",
    "tool-sendTestEmail",
    "tool-generateImage",
  ])("blocks replay after a %s signal", (toolType) => {
    expect(
      isInterruptedTurnRetrySafe({
        userMessageId: "user-1",
        messages: [
          message({ id: "user-1", role: "user", text: "Do the requested change." }),
          {
            id: "assistant-1",
            role: "assistant",
            parts: [
              {
                type: toolType,
                toolCallId: "call-1",
                state: "output-available",
                input: {},
                output: { status: "applied" },
              },
            ],
          },
        ] as FlockChatMessage[],
      }),
    ).toBe(false);
  });

  it("blocks replay when an approval or editor command may have run", () => {
    expect(
      isInterruptedTurnRetrySafe({
        userMessageId: "user-1",
        messages: [
          message({ id: "user-1", role: "user", text: "Send a test email." }),
          {
            id: "assistant-1",
            role: "assistant",
            parts: [
              {
                type: "tool-sendTestEmail",
                toolCallId: "call-1",
                state: "approval-requested",
                input: { to: "person@example.com" },
                approval: { id: "approval-1" },
              },
              {
                type: "data-editor-command",
                id: "command-1",
                data: {
                  type: "data-editor-command",
                  toolCallId: "call-1",
                  command: { type: "sendTestEmail", to: "person@example.com" },
                },
              },
            ],
          },
        ] as FlockChatMessage[],
      }),
    ).toBe(false);
  });

  it("blocks replay even when a tool only streamed partial input", () => {
    expect(
      isInterruptedTurnRetrySafe({
        userMessageId: "user-1",
        messages: [
          message({ id: "user-1", role: "user", text: "Make it warmer." }),
          {
            id: "assistant-1",
            role: "assistant",
            parts: [
              {
                type: "tool-updateBlockProperties",
                toolCallId: "call-1",
                state: "input-streaming",
                input: {},
              },
            ],
          },
        ] as FlockChatMessage[],
      }),
    ).toBe(false);
  });
});

describe("settled turn parts across a reload", () => {
  function createMemoryStorage(): Storage {
    const values = new Map<string, string>();
    return {
      get length() {
        return values.size;
      },
      clear: () => values.clear(),
      getItem: (key) => values.get(key) ?? null,
      key: (index) => Array.from(values.keys())[index] ?? null,
      removeItem: (key) => {
        values.delete(key);
      },
      setItem: (key, value) => {
        values.set(key, value);
      },
    };
  }

  const settledAssistantMessage = {
    id: "assistant-1",
    role: "assistant",
    parts: [
      {
        type: "tool-getBlock",
        toolCallId: "call-look",
        state: "output-available",
        input: { blockId: "block-1" },
        output: { status: "ok" },
      },
      {
        type: "tool-updateBlockProperties",
        toolCallId: "call-edit",
        state: "output-available",
        input: { blockId: "block-1" },
        output: { status: "applied", batchId: "batch-1" },
      },
      {
        type: "tool-sendTestEmail",
        toolCallId: "call-send",
        state: "approval-requested",
        input: {},
        approval: { id: "approval-1" },
      },
      { type: "text", text: "I tightened the headline." },
    ],
  } as FlockChatMessage;

  it("brings back a settled turn's step chips and revert batch after a reload", () => {
    vi.stubGlobal("window", { localStorage: createMemoryStorage() });
    try {
      const settledParts = getSettledTurnParts(settledAssistantMessage);
      expect(settledParts).not.toBeNull();
      writeCachedTurnParts({ threadKey: "canvas-1:thread-1", turnId: "assistant-1", parts: settledParts! });

      const reloaded = restoreCachedTurnParts(
        toPersistedChatMessages([
          { turnId: "user-1", role: "user", content: "Tighten it", sequence: 1 },
          { turnId: "assistant-1", role: "assistant", content: "I tightened the headline.", sequence: 2 },
        ]),
        readCachedTurnParts("canvas-1:thread-1"),
      );

      expect(reloaded[1]!.parts).toEqual([
        settledAssistantMessage.parts[0],
        settledAssistantMessage.parts[1],
        { type: "text", text: "I tightened the headline." },
      ]);
      /*
        An approval prompt must never come back as something to act on again.
      */
      expect(reloaded[1]!.parts.some((part) => part.type === "tool-sendTestEmail")).toBe(false);
      expect(readCachedTurnParts("canvas-1:thread-2")).toEqual({});
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("keeps the persisted text when the cached copy belongs to a different version of the turn", () => {
    const persisted = toPersistedChatMessages([
      { turnId: "assistant-1", role: "assistant", content: "A different reply", sequence: 1 },
    ]);

    expect(
      restoreCachedTurnParts(persisted, { "assistant-1": getSettledTurnParts(settledAssistantMessage)! }),
    ).toEqual(persisted);
  });
});

function createAssistantStream(text: string): ReadableStream<UIMessageChunk> {
  return createUIMessageStream<FlockChatMessage>({
    execute: ({ writer }) => {
      writer.write({ type: "text-start", id: "text-1" });
      writer.write({ type: "text-delta", id: "text-1", delta: text });
      writer.write({ type: "text-end", id: "text-1" });
      writer.write({ type: "finish", finishReason: "stop" });
    },
  });
}
