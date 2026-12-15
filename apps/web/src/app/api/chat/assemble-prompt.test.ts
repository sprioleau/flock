import { describe, expect, test, vi } from "vitest";

vi.mock("@/lib/content-ingestion/ingest-page", () => ({ readWebPage: async () => ({}), ingestPage: async () => ({}) }));

import { createDemoDocument } from "@flock/email-sdk";
import type { ModelMessage } from "ai";
import { assembleMarkupPrompt, REFERENCE_DATA_PREAMBLE } from "./assemble-prompt";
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
    htmlImportContextLine: fixtureInput.htmlImportContextLine,
  });
  return `${withMarkupDocumentView({ documentContext: baseDocumentContext, doc })}\n\n${buildMarkupLoadedSkillsContext({ routedSkillNames: fixtureInput.routedSkillNames, toolLoadedSkillNames: fixtureInput.toolLoadedSkillNames })}`;
}

function reference(result: { messages: ModelMessage[] }): string {
  const content = result.messages[0]?.content;
  return typeof content === "string" ? content : "";
}

describe("assembleMarkupPrompt", () => {
  test("matches the old inline assembly for a fixture", () => {
    const result = assembleMarkupPrompt({ ...fixtureInput, convertedMessages: history });
    const expectedDocumentContext = buildExpectedDocumentContext();
    expect(result.system).toBe(MARKUP_STATIC_INSTRUCTIONS);
    expect(result.documentContext).toBe(expectedDocumentContext);
    expect(result.messages).toEqual([
      {
        role: "user",
        content: `${REFERENCE_DATA_PREAMBLE}\n\n## Saved brand kit\n\n${fixtureInput.brandContextBlock}\n\n## Saved sections\n\n${fixtureInput.savedSectionsContext}`,
      },
      ...history,
      { role: "user", content: expectedDocumentContext },
    ]);
    expect(result.activeToolNames).toEqual(getMarkupActiveToolNames(new Set(["images", "layout"])));
  });

  test("keeps the brand block and saved sections in a leading user message, out of the system prompt and the trailing message", () => {
    const result = assembleMarkupPrompt({ ...fixtureInput, convertedMessages: history });
    expect(result.system).toBe(MARKUP_STATIC_INSTRUCTIONS);
    expect(result.messages[0]?.role).toBe("user");
    expect(reference(result)).toContain("Brand identity");
    expect(reference(result)).toContain("Saved sections: none");
    expect(result.documentContext).not.toContain("Brand identity");
    expect(result.documentContext).not.toContain("Saved sections: none");
    expect(result.documentContext).toContain("[HTML IMPORT CONTEXT]");
  });

  test("the system prompt and the reference message do not change between turns of one conversation", () => {
    const first = assembleMarkupPrompt({ ...fixtureInput, convertedMessages: history.slice(0, 1) });
    const later = assembleMarkupPrompt({ ...fixtureInput, convertedMessages: history });
    expect(later.system).toBe(first.system);
    expect(later.messages[0]).toEqual(first.messages[0]);
  });

  test("adds the image-style document only when the images skill is routed or loaded", () => {
    const imageStyle = "Saved image-style guidance\n<brand-image-style>\nPhotos\n</brand-image-style>";
    const base = { ...fixtureInput, brandImageStyleBlock: imageStyle, convertedMessages: history };
    const none = assembleMarkupPrompt({ ...base, routedSkillNames: ["layout"], toolLoadedSkillNames: [] });
    const routed = assembleMarkupPrompt({ ...base, routedSkillNames: ["images"], toolLoadedSkillNames: [] });
    const loaded = assembleMarkupPrompt({ ...base, routedSkillNames: [], toolLoadedSkillNames: ["images"] });
    expect(reference(none)).not.toContain("<brand-image-style>");
    expect(reference(routed)).toContain("<brand-image-style>");
    expect(reference(loaded)).toContain("<brand-image-style>");
    expect(reference(routed).indexOf("<brand-image-style>")).toBeGreaterThan(reference(routed).indexOf("Brand identity"));
    expect(routed.documentContext).not.toContain("<brand-image-style>");
  });

  test("puts the document context last and leaves the history untouched", () => {
    const result = assembleMarkupPrompt({ ...fixtureInput, convertedMessages: history });
    expect(result.messages.slice(1, -1)).toEqual(history);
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
    expect(result.messages.slice(1)).toEqual(withToolResult);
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
    expect(result.system).toBe(MARKUP_STATIC_INSTRUCTIONS);
    expect(result.messages.slice(0, -1)).toEqual(history);
    expect(result.documentContext).not.toContain("Brand identity");
    expect(result.documentContext).toContain("## Loaded skills\n\nnone");
  });
});
