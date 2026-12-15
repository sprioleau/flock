import { describe, expect, test, vi } from "vitest";

vi.mock("@/lib/content-ingestion/ingest-page", () => ({ readWebPage: async () => ({}), ingestPage: async () => ({}) }));

import { createDemoDocument } from "@flock/email-sdk";
import { buildMarkupLevel2Context, compileEditScript, parseMarkupLevel, toMarkup, toMarkupLevel2 } from "@flock/markup";
import type { ModelMessage, Tool } from "ai";
import type { z } from "zod";
import { countTokens } from "@/lib/bench/count-tokens";
import { assembleMarkupPrompt } from "./assemble-prompt";
import { compactHistory } from "./compact-history";
import {
  AS_WRITTEN_KEY,
  createEditTool,
  createLevel2EditTool,
  createReadBlockTool,
  getMarkupStaticInstructions,
  MARKUP_STATIC_INSTRUCTIONS,
  presentEditHistoryForLevel2,
} from "./markup-variant";

/*
  Level 2 markup behind FLOCK_MARKUP_LEVEL. Level 1 stays the default and is
  unchanged; at level 2 the view, the edit tool and the getBlock tool agree.
*/

const doc = createDemoDocument();
const { aliases } = buildMarkupLevel2Context(doc);

function aliasOf(type: string): { id: string; alias: string } {
  const block = Object.values(doc).find((candidate) => candidate.type === type);
  if (block === undefined) throw new Error(`The demo document has no ${type}.`);
  return { id: block.id, alias: aliases.aliasById.get(block.id) ?? block.id };
}

const baseInput = {
  doc,
  brandContextBlock: null,
  savedSectionsContext: null,
  htmlImportContextLine: null,
  routedSkillNames: [],
  toolLoadedSkillNames: [],
  convertedMessages: [{ role: "user", content: "Make the button red" }] satisfies ModelMessage[],
};

function parseEditInput(editTool: Tool, script: string) {
  return (editTool.inputSchema as z.ZodType).safeParse({ script });
}

describe("markup level switch", () => {
  test("only FLOCK_MARKUP_LEVEL=2 selects level 2", () => {
    expect(parseMarkupLevel(undefined)).toBe(1);
    expect(parseMarkupLevel("")).toBe(1);
    expect(parseMarkupLevel("1")).toBe(1);
    expect(parseMarkupLevel("3")).toBe(1);
    expect(parseMarkupLevel("2")).toBe(2);
  });

  test("leaving the level out assembles exactly the level 1 prompt", () => {
    const withoutLevel = assembleMarkupPrompt(baseInput);
    const levelOne = assembleMarkupPrompt({ ...baseInput, markupLevel: 1 });
    expect(withoutLevel).toEqual(levelOne);
    expect(withoutLevel.system).toBe(MARKUP_STATIC_INSTRUCTIONS);
    expect(getMarkupStaticInstructions(1)).toBe(MARKUP_STATIC_INSTRUCTIONS);
    expect(withoutLevel.documentContext).toContain(toMarkup(doc));
  });

  test("level 2 sends the level 2 instructions and view, never longer than level 1", () => {
    const levelTwo = assembleMarkupPrompt({ ...baseInput, markupLevel: 2 });
    expect(levelTwo.system).toBe(getMarkupStaticInstructions(2));
    expect(levelTwo.system).not.toBe(MARKUP_STATIC_INSTRUCTIONS);
    expect(countTokens(levelTwo.system)).toBeLessThanOrEqual(countTokens(MARKUP_STATIC_INSTRUCTIONS));
    expect(levelTwo.documentContext).toContain(toMarkupLevel2(doc).markup);
    expect(levelTwo.documentContext).not.toContain(toMarkup(doc));
    expect(countTokens(levelTwo.documentContext)).toBeLessThan(countTokens(assembleMarkupPrompt(baseInput).documentContext));
  });
});

describe("level 2 edit tool", () => {
  test("declares the same input schema as the level 1 edit tool", () => {
    const levelOne = createEditTool();
    const levelTwo = createLevel2EditTool(doc);
    expect(levelTwo.description).toBe(levelOne.description);
    expect(parseEditInput(levelTwo, "").success).toBe(false);
  });

  test("translates short ids and shorthand into the level 1 script the browser compiles", () => {
    const button = aliasOf("button");
    const parsed = parseEditInput(createLevel2EditTool(doc), `set ${button.alias} pad="1 2 3 4"`);
    expect(parsed.success).toBe(true);
    const output = parsed.data as { script: string; asWritten?: string };
    expect(output[AS_WRITTEN_KEY as "asWritten"]).toBe(`set ${button.alias} pad="1 2 3 4"`);
    const compiled = compileEditScript({ doc, script: output.script });
    const expected = compileEditScript({
      doc,
      script: `set ${button.id} paddingTop=1 paddingRight=2 paddingBottom=3 paddingLeft=4`,
    });
    expect(compiled.isOk && expected.isOk).toBe(true);
    if (compiled.isOk && expected.isOk) expect(compiled.operations).toEqual(expected.operations);
  });

  test("still accepts the long forms and stored ids", () => {
    const button = aliasOf("button");
    const editTool = createLevel2EditTool(doc);
    for (const script of [`set ${button.alias} paddingTop=7`, `set ${button.id} paddingTop=7`]) {
      const parsed = parseEditInput(editTool, script);
      expect(parsed.success).toBe(true);
      expect((parsed.data as { script: string }).script).toBe(`set ${button.id} paddingTop=7`);
    }
  });

  test("a script that is already level 1 passes through without an asWritten copy", () => {
    const button = aliasOf("button");
    const parsed = parseEditInput(createLevel2EditTool(doc), `set ${button.id} paddingTop=7`);
    expect(parsed.data).toEqual({ script: `set ${button.id} paddingTop=7` });
  });

  test("refuses an unknown style or handle with a message the model can act on", () => {
    const button = aliasOf("button");
    const parsed = parseEditInput(createLevel2EditTool(doc), `set ${button.alias} s=nope`);
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map((issue) => issue.message).join(" ")).toMatch(/nope/);
  });

  test("translates calls of one response in order, against the document the earlier ones leave", () => {
    const section = aliasOf("section");
    const editTool = createLevel2EditTool(doc);
    const inserted = parseEditInput(editTool, `insert after=${section.alias} <section id=s_new pad="10 20"></section>`);
    expect(inserted.success).toBe(true);
    const followUp = parseEditInput(editTool, `set s_new pad=5`);
    expect(followUp.success).toBe(true);
    expect((followUp.data as { script: string }).script).toContain("s_new");
  });
});

describe("level 2 history and getBlock", () => {
  test("history replays an edit call as the model wrote it", () => {
    const messages: ModelMessage[] = [
      { role: "user", content: "pad it" },
      {
        role: "assistant",
        content: [
          {
            type: "tool-call",
            toolCallId: "call_1",
            toolName: "edit",
            input: { script: "set btn_x paddingTop=1", [AS_WRITTEN_KEY]: "set b123 pad=1" },
          },
        ],
      },
      { role: "assistant", content: "Done." },
    ];
    const presented = presentEditHistoryForLevel2(messages);
    expect(presented[0]).toBe(messages[0]);
    expect(presented[2]).toBe(messages[2]);
    expect(presented[1]).toEqual({
      role: "assistant",
      content: [{ type: "tool-call", toolCallId: "call_1", toolName: "edit", input: { script: "set b123 pad=1" } }],
    });
  });

  test("compacting history cuts the as-written script too", () => {
    const longScript = `insert after=s1 <section>${"<p>long</p>".repeat(200)}</section>`;
    const [message] = compactHistory([
      {
        role: "assistant",
        content: [
          {
            type: "tool-call",
            toolCallId: "call_1",
            toolName: "edit",
            input: { script: longScript, [AS_WRITTEN_KEY]: longScript },
          },
        ],
      },
      { role: "user", content: "next" },
      { role: "assistant", content: "ok" },
      { role: "user", content: "next" },
      { role: "assistant", content: "ok" },
      { role: "user", content: "next" },
    ]);
    const part = (message?.content as Array<{ input: Record<string, string> }>)[0]!;
    expect(part.input.script!.length).toBeLessThan(longScript.length);
    expect(part.input[AS_WRITTEN_KEY]).toBe(part.input.script);
  });

  test("getBlock reads a block by its short id at level 2 and by its stored id at level 1", async () => {
    const button = aliasOf("button");
    const execute = async (readBlockTool: Tool, blockId: string) =>
      (await readBlockTool.execute!({ blockId }, { toolCallId: "call", messages: [], context: {} } as never)) as Record<string, string>;
    const levelTwo = await execute(createReadBlockTool(doc, 2), button.alias);
    expect(levelTwo.markup).toContain(`id=${button.alias}`);
    const levelOne = await execute(createReadBlockTool(doc), button.id);
    expect(levelOne.markup).toContain(`id=${button.id}`);
    expect((await execute(createReadBlockTool(doc), button.alias)).error).toBeDefined();
  });
});
