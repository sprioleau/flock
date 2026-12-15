import { describe, expect, test, vi } from "vitest";

vi.mock("@/lib/content-ingestion/ingest-page", () => ({ readWebPage: async () => ({}), ingestPage: async () => ({}) }));

import { createDemoDocument, isComponentInstancesEnabled } from "@flock/email-sdk";
import { COMPONENT_GRAMMAR, COMPONENT_GRAMMAR_LEVEL_2, toMarkup } from "@flock/markup";
import type { ModelMessage, Tool } from "ai";
import type { z } from "zod";
import { buildInstancesDocument } from "@/lib/bench/component-fixture";
import { assembleMarkupPrompt } from "./assemble-prompt";
import {
  createLevel2EditTool,
  getMarkupStaticInstructions,
  MARKUP_STATIC_INSTRUCTIONS,
  MARKUP_STATIC_INSTRUCTIONS_LEVEL_2,
} from "./markup-variant";

/*
  Component instances behind FLOCK_COMPONENT_INSTANCES: off, the prompt is
  the one every request already sends; on, the grammar also teaches
  components. The document view needs no flag: it shows components only
  for a document that has them.
*/

const baseInput = {
  doc: createDemoDocument(),
  brandContextBlock: null,
  savedSectionsContext: null,
  htmlImportContextLine: null,
  routedSkillNames: [],
  toolLoadedSkillNames: [],
  convertedMessages: [{ role: "user", content: "Make the button red" }] satisfies ModelMessage[],
};

describe("FLOCK_COMPONENT_INSTANCES", () => {
  test("only 1 or true turns it on", () => {
    expect(isComponentInstancesEnabled(undefined)).toBe(false);
    expect(isComponentInstancesEnabled("")).toBe(false);
    expect(isComponentInstancesEnabled("0")).toBe(false);
    expect(isComponentInstancesEnabled("1")).toBe(true);
    expect(isComponentInstancesEnabled("true")).toBe(true);
  });

  test("off, both levels assemble exactly the prompt they did before", () => {
    for (const markupLevel of [1, 2] as const) {
      const withoutFlag = assembleMarkupPrompt({ ...baseInput, markupLevel });
      const flagOff = assembleMarkupPrompt({ ...baseInput, markupLevel, isComponentInstancesEnabled: false });
      expect(flagOff).toEqual(withoutFlag);
    }
    expect(getMarkupStaticInstructions(1, { isComponentInstancesEnabled: false })).toBe(MARKUP_STATIC_INSTRUCTIONS);
    expect(getMarkupStaticInstructions(2, { isComponentInstancesEnabled: false })).toBe(MARKUP_STATIC_INSTRUCTIONS_LEVEL_2);
  });

  test("on, the system prompt teaches components at the matching level", () => {
    const levelOne = assembleMarkupPrompt({ ...baseInput, isComponentInstancesEnabled: true });
    const levelTwo = assembleMarkupPrompt({ ...baseInput, markupLevel: 2, isComponentInstancesEnabled: true });
    expect(levelOne.system).toContain(COMPONENT_GRAMMAR);
    expect(levelTwo.system).toContain(COMPONENT_GRAMMAR_LEVEL_2);
    expect(levelOne.system).not.toBe(MARKUP_STATIC_INSTRUCTIONS);
    expect(levelOne.documentContext).toBe(assembleMarkupPrompt(baseInput).documentContext);
  });

  test("a document holding components is shown with them whatever the flag", () => {
    const doc = buildInstancesDocument();
    const { documentContext } = assembleMarkupPrompt({ ...baseInput, doc });
    expect(documentContext).toContain(toMarkup(doc));
    expect(documentContext).toContain("<use id=sec_pr02 component=cmp_prod");
  });

  test("the level 2 edit tool translates instance paths to the level 1 script the browser compiles", () => {
    const doc = buildInstancesDocument();
    const editTool = createLevel2EditTool(doc) as Tool;
    const parsed = (editTool.inputSchema as z.ZodType).safeParse({ script: "set cmp_prod/btn_a001 label=Buy" });
    expect(parsed.success).toBe(true);
    expect((parsed.data as { script: string }).script).toBe("set cmp_prod/btn_a001 label=Buy");
  });
});
