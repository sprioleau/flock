import { describe, expect, test, vi } from "vitest";

vi.mock("@/lib/content-ingestion/ingest-page", () => ({ readWebPage: async () => ({}), ingestPage: async () => ({}) }));

import type { ModelMessage } from "ai";
import { compactHistory, MAX_HISTORY_USER_TURNS, STUB_PREFIX } from "./compact-history";
import { getMarkupSkillsLoadedByToolCalls } from "./markup-variant";

const LONG_MARKUP = `<section id=sec_new1 paddingTop=48>${'<text id=txt_new2><p><span fontSize=14px>Lorem ipsum dolor sit amet</span></p></text>'.repeat(8)}</section>`;
const SCRIPT = `insert after=sec_abc ${LONG_MARKUP}\nmove sec_xyz before=sec_abc\nset txt_q1 color=#fff`;
const BIG_BLOCK_RESULT = {
  markup: `<section id=sec_one><image id=img_hero src=https://cdn.example.com/hero.png alt="x"/>${"filler text ".repeat(60)}</section>`,
};

function assistant(...parts: Array<{ id: string; name: string; input: unknown } | string>): ModelMessage {
  return {
    role: "assistant",
    content: parts.map((part) =>
      typeof part === "string"
        ? { type: "text" as const, text: part }
        : {
            type: "tool-call" as const,
            toolCallId: part.id,
            toolName: part.name,
            input: part.input,
            providerOptions: { google: { thoughtSignature: `sig_${part.id}` } },
          },
    ),
  } as ModelMessage;
}

function result({ id, name, output }: { id: string; name: string; output: { type: string; value: unknown } }): ModelMessage {
  return { role: "tool", content: [{ type: "tool-result", toolCallId: id, toolName: name, output }] } as ModelMessage;
}

function buildHistory(): ModelMessage[] {
  return [
    { role: "user", content: "Never use the word cheap. Make the hero bolder." },
    assistant("Reading the hero.", { id: "c1", name: "getBlock", input: { blockId: "sec_one" } }),
    result({ id: "c1", name: "getBlock", output: { type: "json", value: BIG_BLOCK_RESULT } }),
    assistant({ id: "c2", name: "loadSkill", input: { names: ["images"] } }),
    result({ id: "c2", name: "loadSkill", output: { type: "json", value: { loaded: ["images"], instructions: "long skill body ".repeat(100) } } }),
    assistant({ id: "c3", name: "edit", input: { script: SCRIPT } }),
    result({ id: "c3", name: "edit", output: { type: "json", value: { status: "applied", changeCount: 3 } } }),
    assistant({ id: "c4", name: "edit", input: { script: "set sec_one bogus=1" } }),
    result({ id: "c4", name: "edit", output: { type: "error-text", value: "Applied 0 of 1 changes; unknown attribute bogus on sec_one" } }),
    assistant("Done, the hero is bolder."),
    { role: "user", content: "Now change the footer." },
    assistant("On it.", { id: "c5", name: "edit", input: { script: SCRIPT } }),
    result({ id: "c5", name: "edit", output: { type: "json", value: { status: "applied", changeCount: 3 } } }),
  ];
}

function pairs(messages: ModelMessage[]): Array<[string, string]> {
  const calls: string[] = [];
  const results: string[] = [];
  for (const message of messages) {
    if (typeof message.content === "string") continue;
    for (const part of message.content) {
      if (part.type === "tool-call") calls.push(part.toolCallId);
      if (part.type === "tool-result") results.push(part.toolCallId);
    }
  }
  return calls.map((id, index) => [id, results[index]]);
}

describe("compactHistory", () => {
  test("keeps the user constraint and assistant text from the first turn", () => {
    const compacted = compactHistory(buildHistory());
    expect(compacted[0]).toEqual({ role: "user", content: "Never use the word cheap. Make the hero bolder." });
    expect(compacted[9]).toEqual(buildHistory()[9]);
    expect(JSON.stringify(compacted[1])).toContain("Reading the hero.");
  });

  test("leaves the current turn untouched, by reference", () => {
    const history = buildHistory();
    const compacted = compactHistory(history);
    expect(compacted.slice(10)).toEqual(history.slice(10));
    compacted.slice(10).forEach((message, index) => expect(message).toBe(history[10 + index]));
  });

  test("stubs a large old result and keeps the ids and urls of the original", () => {
    const stub = compactHistory(buildHistory())[2] as { content: Array<{ output: { type: string; value: string } }> };
    const output = stub.content[0].output;
    expect(output.type).toBe("text");
    expect(output.value.startsWith(STUB_PREFIX)).toBe(true);
    expect(output.value).toContain("getBlock ok");
    expect(output.value).toContain("sec_one");
    expect(output.value).toContain("img_hero");
    expect(output.value).toContain("https://cdn.example.com/hero.png");
    expect(output.value.length).toBeLessThan(JSON.stringify(BIG_BLOCK_RESULT).length / 2);
  });

  test("keeps a failed result's error text in full", () => {
    const compacted = compactHistory(buildHistory());
    expect(compacted[8]).toEqual(buildHistory()[8]);
  });

  test("a large result that carries an error keeps the error in full", () => {
    const error = `No block has the id sec_missing. ${"detail ".repeat(60)}`;
    const history: ModelMessage[] = [
      { role: "user", content: "a" },
      assistant({ id: "e1", name: "getBlock", input: { blockId: "sec_missing" } }),
      result({ id: "e1", name: "getBlock", output: { type: "json", value: { error } } }),
      { role: "user", content: "b" },
    ];
    const output = ((compactHistory(history)[2] as { content: Array<{ output: { value: string } }> }).content[0]).output;
    expect(output.value).toContain("getBlock error");
    expect(output.value).toContain(error);
  });

  test("cuts long inserted markup in an old edit call and keeps verbs and targets", () => {
    const call = (compactHistory(buildHistory())[5] as { content: Array<{ input: { script: string }; providerOptions: unknown }> })
      .content[0];
    const lines = call.input.script.split("\n");
    expect(lines[0].startsWith("insert after=sec_abc <section id=sec_new1")).toBe(true);
    expect(lines[0]).toMatch(/\[…\d+ chars omitted\]$/);
    expect(lines[1]).toBe("move sec_xyz before=sec_abc");
    expect(lines[2]).toBe("set txt_q1 color=#fff");
    expect(call.providerOptions).toEqual({ google: { thoughtSignature: "sig_c3" } });
  });

  test("keeps every call paired with its result, ids and order", () => {
    const history = buildHistory();
    expect(pairs(compactHistory(history))).toEqual(pairs(history));
    expect(compactHistory(history)).toHaveLength(history.length);
  });

  test("small results are left alone", () => {
    const history = buildHistory();
    expect(compactHistory(history)[6]).toBe(history[6]);
  });

  test("is idempotent", () => {
    const once = compactHistory(buildHistory());
    const twice = compactHistory(once);
    expect(twice).toEqual(once);
    expect(JSON.stringify(twice)).toBe(JSON.stringify(once));
  });

  test("is pure: the input is not mutated", () => {
    const history = buildHistory();
    const snapshot = JSON.stringify(history);
    compactHistory(history);
    expect(JSON.stringify(history)).toBe(snapshot);
  });

  test("loaded skills are still detected after stubbing", () => {
    const history = buildHistory();
    const compacted = compactHistory(history);
    const stub = (compacted[4] as { content: Array<{ output: { value: string } }> }).content[0].output.value;
    expect(stub).toBe(`${STUB_PREFIX}skill images was loaded earlier; call loadSkill again if needed`);
    expect(getMarkupSkillsLoadedByToolCalls(compacted)).toEqual(getMarkupSkillsLoadedByToolCalls(history));
    expect(getMarkupSkillsLoadedByToolCalls(compacted)).toEqual(["images"]);
  });

  test("the turn cap drops whole oldest turns and never splits a call from its result", () => {
    const history: ModelMessage[] = [];
    for (let turn = 0; turn < MAX_HISTORY_USER_TURNS + 5; turn += 1) {
      history.push(
        { role: "user", content: `turn ${turn}` },
        assistant({ id: `t${turn}`, name: "edit", input: { script: "set a b=1" } }),
        result({ id: `t${turn}`, name: "edit", output: { type: "json", value: { status: "applied", changeCount: 1 } } }),
        assistant(`reply ${turn}`),
      );
    }
    const compacted = compactHistory(history);
    const users = compacted.filter((message) => message.role === "user");
    expect(users).toHaveLength(MAX_HISTORY_USER_TURNS);
    expect(users[0].content).toBe("turn 5");
    expect(compacted[0].role).toBe("user");
    const kept = pairs(compacted);
    expect(kept).toHaveLength(MAX_HISTORY_USER_TURNS);
    for (const [callId, resultId] of kept) expect(callId).toBe(resultId);
    expect(compactHistory(compacted)).toEqual(compacted);
  });

  test("a history with no user message is returned as is", () => {
    const history: ModelMessage[] = [assistant("hi")];
    expect(compactHistory(history)).toEqual(history);
  });
});
