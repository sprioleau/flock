import type { ModelMessage } from "ai";
import { describe, expect, it } from "vitest";
import {
  buildRetryMessages,
  getHasActedSinceUserMessage,
  getIsClaimingChange,
  guardFalseClaims,
  NOTHING_CHANGED_REPLY,
  RETRY_NUDGE,
} from "./false-claim-guard";

interface Part {
  type: string;
  id?: string;
  text?: string;
  toolName?: string;
  input?: unknown;
}

function reply(text: string, { tools = [], input = { script: "set btn color=red" } }: { tools?: string[]; input?: unknown } = {}): Part[] {
  return [
    { type: "start" },
    { type: "start-step" },
    { type: "text-start", id: "0" },
    ...text.match(/[\s\S]{1,12}/g)!.map((chunk) => ({ type: "text-delta", id: "0", text: chunk })),
    { type: "text-end", id: "0" },
    ...tools.flatMap((toolName) => [
      { type: "tool-input-start", id: toolName, toolName },
      { type: "tool-call", id: toolName, toolName, input },
    ]),
    { type: "finish-step" },
    { type: "finish" },
  ];
}

async function* streamOf(parts: Part[]): AsyncGenerator<Part> {
  yield* parts;
}

async function run({ first, second }: { first: Part[]; second?: Part[] }) {
  const retried: string[] = [];
  const out: Part[] = [];
  for await (const part of guardFalseClaims({
    stream: streamOf(first),
    retry:
      second === undefined
        ? null
        : (held) => {
            retried.push(held);
            return streamOf(second);
          },
  })) {
    out.push(part);
  }
  const text = out.filter((part) => part.type === "text-delta").map((part) => part.text).join("");
  return { out, text, retried, finishes: out.filter((part) => part.type === "finish").length };
}

describe("getIsClaimingChange", () => {
  it.each([
    "I've updated the button to say Start free and made it bright red.",
    "I’ve shortened the headline.",
    "Done! The button is green now.",
    "Sure, I changed the text color to green.",
    "I made the heading shorter and punchier.",
    "The button now says Start free.",
    "Your headline is now shorter.",
  ])("reads %j as a report of a change", (text) => {
    expect(getIsClaimingChange(text)).toBe(true);
  });

  it.each([
    "Which button do you mean, the one in the hero or the footer?",
    "Yes, this section reads well on a phone. The button is easy to tap.",
    "I can only help with editing this email.",
    "I'd suggest a shorter headline, something like Spring has landed. Want me to make it?",
    "I will make the button green.",
  ])("does not read %j as a report of a change", (text) => {
    expect(getIsClaimingChange(text)).toBe(false);
  });
});

describe("guardFalseClaims", () => {
  it("drops a report with no tool call and shows the second try instead", async () => {
    const { text, retried, finishes } = await run({
      first: reply("I've updated the button to say Start free."),
      second: reply("Changing it now.", { tools: ["edit"] }),
    });
    expect(retried).toEqual(["I've updated the button to say Start free."]);
    expect(text).toBe("Changing it now.");
    expect(finishes).toBe(1);
  });

  it("says nothing changed when the second try claims again", async () => {
    const { text, finishes } = await run({
      first: reply("I've updated the button."),
      second: reply("Done, the button is red now."),
    });
    expect(text).toBe(NOTHING_CHANGED_REPLY);
    expect(finishes).toBe(1);
  });

  it("keeps a reply written before an edit that does what it says", async () => {
    const parts = reply('I\'ve changed the button to say "Start free".', { tools: ["edit"], input: { script: "set btn label=Start free" } });
    const { out } = await run({ first: parts });
    expect(out.filter((part) => part.type === "text-delta").map((part) => part.text).join("")).toBe('I\'ve changed the button to say "Start free".');
  });

  it("drops a reply that promises words the edit leaves out, even when its end comes after the call", async () => {
    const parts = reply('I\'ve updated the button to say "Start free" and made it red.', { tools: ["edit"], input: { script: "set btn backgroundColor=#dc2626" } });
    const end = parts.findIndex((part) => part.type === "text-end");
    const [textEnd] = parts.splice(end, 1);
    parts.splice(parts.findIndex((part) => part.type === "finish-step"), 0, textEnd!);
    const { out, retried } = await run({ first: parts, second: reply("x") });
    expect(retried).toEqual([]);
    expect(out.filter((part) => part.type.startsWith("text-"))).toEqual([]);
    expect(out.filter((part) => part.type === "tool-call")).toHaveLength(1);
  });

  it("keeps ordinary words written before an edit", async () => {
    const { out, text } = await run({ first: reply("Making the button red now.", { tools: ["edit"] }) });
    expect(text).toBe("Making the button red now.");
    expect(out.filter((part) => part.type === "tool-call")).toHaveLength(1);
    expect(out).toHaveLength(reply("Making the button red now.", { tools: ["edit"] }).length);
  });

  it("still guards when the only tool call only read a block", async () => {
    const read: Part[] = [{ type: "start" }, { type: "start-step" }, { type: "tool-input-start", id: "r", toolName: "getBlock" }, { type: "tool-call", id: "r", toolName: "getBlock" }, { type: "finish-step" }];
    const { retried, text } = await run({ first: [...read, ...reply("I've made the button green.").slice(1)], second: reply("Making it green now.", { tools: ["edit"] }) });
    expect(text).toBe("Making it green now.");
    expect(retried).toHaveLength(1);
  });

  it("lets an ordinary answer through untouched and early", async () => {
    const answer = "Yes, this section reads well on a phone. The button is easy to tap and the subtitle has room to breathe around it on a small screen.";
    const parts = reply(answer);
    const seen: string[] = [];
    let isEnded = false;
    async function* slow() {
      for (const part of parts) {
        if (part.type === "text-end") {
          isEnded = true;
        }
        yield part;
      }
    }
    for await (const part of guardFalseClaims({ stream: slow(), retry: () => streamOf([]) })) {
      if (part.type === "text-delta" && !isEnded) {
        seen.push(part.text!);
      }
    }
    expect(seen.join("")).toBe(answer);
  });

  it("never retries when retry is off", async () => {
    const { text } = await run({ first: reply("I've updated the button.") });
    expect(text).toBe(NOTHING_CHANGED_REPLY);
  });
});

describe("getHasActedSinceUserMessage", () => {
  const user: ModelMessage = { role: "user", content: "make it green" };
  it("is false for a fresh request", () => {
    expect(getHasActedSinceUserMessage([user])).toBe(false);
  });
  it("is true after an edit came back", () => {
    expect(
      getHasActedSinceUserMessage([
        user,
        { role: "assistant", content: [{ type: "tool-call", toolCallId: "1", toolName: "edit", input: {} }] },
        { role: "tool", content: [] },
      ]),
    ).toBe(true);
  });
  it("is false when only a block was read", () => {
    expect(
      getHasActedSinceUserMessage([
        user,
        { role: "assistant", content: [{ type: "tool-call", toolCallId: "1", toolName: "getBlock", input: {} }] },
      ]),
    ).toBe(false);
  });
});

it("asks the second try with the false reply and the nudge last", () => {
  const messages = buildRetryMessages({ messages: [{ role: "user", content: "go" }], heldText: "Done." });
  expect(messages.slice(1)).toEqual([
    { role: "assistant", content: "Done." },
    { role: "user", content: RETRY_NUDGE },
  ]);
});
