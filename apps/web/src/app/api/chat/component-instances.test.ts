import { describe, expect, test, vi } from "vitest";

vi.mock("@/lib/content-ingestion/ingest-page", () => ({ readWebPage: async () => ({}), ingestPage: async () => ({}) }));

import { createDemoDocument } from "@flock/email-sdk";
import { COMPONENT_GRAMMAR, COMPONENT_GRAMMAR_LEVEL_2, toMarkup } from "@flock/markup";
import type { ModelMessage, Tool } from "ai";
import type { z } from "zod";
import { buildInstancesDocument, buildRepeatedDocument } from "@/lib/bench/component-fixture";
import { buildBenchDocuments } from "@/lib/bench/fixtures";
import { assembleMarkupPrompt } from "./assemble-prompt";
import {
  createLevel2EditTool,
  getMarkupStaticInstructions,
  MARKUP_STATIC_INSTRUCTIONS,
  MARKUP_STATIC_INSTRUCTIONS_LEVEL_2,
} from "./markup-variant";

/*
  Component instances have no flag. The component grammar reaches the model
  only for a document that already uses components or repeats a section
  worth converting; every other request is byte-identical to one sent
  before components existed.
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

describe("component grammar auto-inclusion", () => {
  test("every bench document gets exactly the static instructions it always did, at both levels", () => {
    const benchDocuments = buildBenchDocuments();
    expect(benchDocuments.length).toBeGreaterThan(5);
    for (const { doc } of benchDocuments) {
      expect(assembleMarkupPrompt({ ...baseInput, doc }).system).toBe(MARKUP_STATIC_INSTRUCTIONS);
      expect(assembleMarkupPrompt({ ...baseInput, doc, markupLevel: 2 }).system).toBe(MARKUP_STATIC_INSTRUCTIONS_LEVEL_2);
    }
  });

  test("a document with sections repeated worth converting is taught components at the matching level", () => {
    const doc = buildRepeatedDocument();
    const levelOne = assembleMarkupPrompt({ ...baseInput, doc });
    const levelTwo = assembleMarkupPrompt({ ...baseInput, doc, markupLevel: 2 });
    expect(levelOne.system).toContain(COMPONENT_GRAMMAR);
    expect(levelTwo.system).toContain(COMPONENT_GRAMMAR_LEVEL_2);
    expect(levelOne.system).toBe(getMarkupStaticInstructions(1, { shouldTeachComponents: true }));
  });

  test("a document that already holds components is taught them", () => {
    const { system } = assembleMarkupPrompt({ ...baseInput, doc: buildInstancesDocument() });
    expect(system).toContain(COMPONENT_GRAMMAR);
  });

  test("without the option the static instructions are the plain constants", () => {
    expect(getMarkupStaticInstructions(1)).toBe(MARKUP_STATIC_INSTRUCTIONS);
    expect(getMarkupStaticInstructions(2)).toBe(MARKUP_STATIC_INSTRUCTIONS_LEVEL_2);
  });

  test("a document holding components is shown with them", () => {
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
