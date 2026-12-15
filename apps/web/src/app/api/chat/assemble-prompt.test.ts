import { describe, expect, test, vi } from "vitest";

vi.mock("@/lib/content-ingestion/ingest-page", () => ({ readWebPage: async () => ({}), ingestPage: async () => ({}) }));

import { createDemoDocument } from "@flock/email-sdk";
import type { ModelMessage } from "ai";
import { assembleMarkupPrompt } from "./assemble-prompt";
import {
  buildMarkupLoadedSkillsContext,
  getMarkupActiveToolNames,
  MARKUP_STATIC_INSTRUCTIONS,
  withMarkupDocumentView,
} from "./markup-variant";
import { buildSystemContext } from "./system-context";

/*
  The seam must produce exactly what pipeline.ts used to build inline for the
  markup variant. The expected values below are composed from the same
  building blocks, in the order the old inline code applied them.
*/

const doc = createDemoDocument();
const history: ModelMessage[] = [
  { role: "user", content: "Make the headline bolder" },
  { role: "assistant", content: "Done." },
  { role: "user", content: "Now add a footer" },
];
const fixtureInput = {
  doc,
  brandContextBlock: 'Brand identity for "Acme" (fresh data from the saved kit):\nFonts: heading=Inter; body=Inter',
  savedSectionsContext: "Saved sections: none",
  htmlImportContextLine: "[HTML IMPORT CONTEXT] converted",
  routedSkillNames: ["layout"],
  toolLoadedSkillNames: ["images"],
};

function buildExpectedDocumentContext(): string {
  const { documentContext: baseDocumentContext } = buildSystemContext({
    doc,
    selectedBlockId: undefined,
    brandContextLine: fixtureInput.brandContextBlock,
    savedSectionsContext: fixtureInput.savedSectionsContext,
    htmlImportContextLine: fixtureInput.htmlImportContextLine,
  });
  return `${withMarkupDocumentView({ documentContext: baseDocumentContext, doc })}\n\n${buildMarkupLoadedSkillsContext({ routedSkillNames: fixtureInput.routedSkillNames, toolLoadedSkillNames: fixtureInput.toolLoadedSkillNames })}`;
}

describe("assembleMarkupPrompt", () => {
  test("matches the old inline assembly for a fixture", () => {
    const result = assembleMarkupPrompt({ ...fixtureInput, convertedMessages: history });
    const expectedDocumentContext = buildExpectedDocumentContext();
    expect(result.system).toBe(MARKUP_STATIC_INSTRUCTIONS);
    expect(result.documentContext).toBe(expectedDocumentContext);
    expect(result.messages).toEqual([...history, { role: "user", content: expectedDocumentContext }]);
    expect(result.activeToolNames).toEqual(getMarkupActiveToolNames(new Set(["images", "layout"])));
  });

  test("puts the document context last and leaves the history untouched", () => {
    const result = assembleMarkupPrompt({ ...fixtureInput, convertedMessages: history });
    expect(result.messages.slice(0, -1)).toEqual(history);
    expect(history).toHaveLength(3);
    expect(result.messages.at(-1)?.content).toContain("[DOCUMENT CONTEXT");
  });

  test("appends no context after a trailing tool message", () => {
    const withToolResult: ModelMessage[] = [
      ...history,
      {
        role: "tool",
        content: [{ type: "tool-result", toolCallId: "call_1", toolName: "edit", output: { type: "json", value: { status: "applied" } } }],
      },
    ];
    const result = assembleMarkupPrompt({ ...fixtureInput, convertedMessages: withToolResult });
    expect(result.messages).toEqual(withToolResult);
    expect(result.documentContext).toBe(buildExpectedDocumentContext());
  });

  test("omits optional fresh-layer blocks when they are null", () => {
    const result = assembleMarkupPrompt({
      doc,
      convertedMessages: history,
      brandContextBlock: null,
      savedSectionsContext: null,
      htmlImportContextLine: null,
      routedSkillNames: [],
      toolLoadedSkillNames: [],
    });
    expect(result.documentContext).not.toContain("Brand identity");
    expect(result.documentContext).toContain("## Loaded skills\n\nnone");
  });
});
