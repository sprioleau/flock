import { beforeAll, describe, expect, test, vi } from "vitest";

vi.mock("@/lib/content-ingestion/ingest-page", () => ({ readWebPage: async () => ({}), ingestPage: async () => ({}) }));

import { toMarkup } from "@flock/markup";
import { buildConversationRequests, CONVERSATION_PAGE_CHARACTER_COUNT } from "./conversation-fixture";
import { countTokens } from "./count-tokens";
import { buildBenchBrands, buildBenchDocuments } from "./fixtures";
import { breakDownMarkupTokens, labelMarkupCharacters } from "./markup-breakdown";
import { computeScoreboard, type Scoreboard } from "./scoreboard";

describe("token scoreboard", () => {
  let scoreboard: Scoreboard;
  beforeAll(async () => {
    scoreboard = await computeScoreboard();
  });

  test("counts tokens with one stable function", () => {
    expect(countTokens("")).toBe(0);
    expect(countTokens("hello world")).toBeGreaterThan(0);
    expect(countTokens("hello world hello world")).toBeGreaterThan(countTokens("hello world"));
  });

  test("is deterministic", async () => {
    expect(await computeScoreboard()).toEqual(scoreboard);
  });

  test("covers the ten fixture documents and three kits", () => {
    expect(buildBenchDocuments()).toHaveLength(10);
    expect(buildBenchBrands()).toHaveLength(3);
    expect(scoreboard.documentTokens.perDocument).toHaveLength(10);
    expect(Object.keys(scoreboard.brandBlockTokens.perKit)).toHaveLength(3);
  });

  test("markup is smaller than the JSON document and the outline is smaller than markup", () => {
    const { mean } = scoreboard.documentTokens;
    expect(mean.markup).toBeLessThan(mean.json);
    expect(mean.outline).toBeLessThan(mean.markup);
  });

  test("the markup breakdown sums to the total, up to rounding", () => {
    const parts = Object.values(scoreboard.markupBreakdown.mean);
    const sum = parts.reduce((total, value) => total + value, 0);
    expect(Math.abs(sum - scoreboard.documentTokens.mean.markup)).toBeLessThanOrEqual(parts.length);
    for (const { doc } of buildBenchDocuments()) {
      const markup = toMarkup(doc);
      const breakdown = breakDownMarkupTokens(markup);
      expect(Object.values(breakdown).reduce((total, value) => total + value, 0)).toBe(countTokens(markup));
    }
  });

  test("labels ids, urls, copy and the theme line", () => {
    const markup = '<email buttonBackgroundColor=#111>\n  <section id=sec_ab12>\n    <image id=img_ab12 src="https://x.test/a.png" alt="A" />\n    <text id=txt_ab12><p>Hi</p></text>\n  </section>\n</email>';
    const labels = labelMarkupCharacters(markup);
    const labelOf = (needle: string): string | undefined => labels[markup.indexOf(needle)];
    expect(labelOf("buttonBackgroundColor")).toBe("themeLine");
    expect(labelOf("id=sec_ab12")).toBe("ids");
    expect(labelOf('src="https')).toBe("urls");
    expect(labelOf("Hi")).toBe("copy");
    expect(labelOf("alt=")).toBe("other");
  });

  test("the conversation has six requests that grow and sum to the total", () => {
    const { requests, cumulativeInputTokens } = scoreboard.conversation;
    expect(requests).toHaveLength(6);
    expect(requests.reduce((sum, request) => sum + request.inputTokens, 0)).toBe(cumulativeInputTokens);
    expect(requests[0]?.stablePrefixShare).toBeNull();
    for (const request of requests.slice(1)) {
      expect(request.stablePrefixShare).toBeGreaterThan(0);
      expect(request.stablePrefixShare).toBeLessThan(1);
    }
  });

  test("the scripted conversation resembles a real session", () => {
    expect(CONVERSATION_PAGE_CHARACTER_COUNT).toBeGreaterThan(5_500);
    expect(CONVERSATION_PAGE_CHARACTER_COUNT).toBeLessThan(6_500);
    const requests = buildConversationRequests();
    expect(requests).toHaveLength(6);
    for (const request of requests) {
      expect(request.messages.at(-1)).toMatchObject({ role: "user" });
      expect(String(request.messages.at(-1)?.content)).toContain("[DOCUMENT CONTEXT");
    }
    /*
      Each edit turn changed the document the next request is built on.
    */
    expect(toMarkup(requests[5]!.doc)).not.toBe(toMarkup(requests[1]!.doc));
  });

  /*
    Gemini compares tool declarations before the system text, so a request
    whose active tool set changed shares at most the leading tools with the
    one before it, while a request with the same tools shares the system
    text and the conversation too.
  */
  test("the tools-first cache count loses the whole prefix when the active tools change", () => {
    const { requests, cumulativeUncachedInputTokens, cumulativeUncachedInputTokensToolsFirst } = scoreboard.conversation;
    const changed = requests.slice(1).filter((request, index) => request.activeToolCount !== requests[index]!.activeToolCount);
    const unchanged = requests.slice(1).filter((request, index) => request.activeToolCount === requests[index]!.activeToolCount);
    expect(changed.length).toBeGreaterThan(0);
    expect(unchanged.length).toBeGreaterThan(0);
    for (const request of changed) expect(request.stablePrefixTokensToolsFirst).toBeLessThan(request.toolTokens);
    for (const request of unchanged) expect(request.stablePrefixTokensToolsFirst).toBeGreaterThan(request.systemTokens + request.toolTokens);
    expect(cumulativeUncachedInputTokensToolsFirst).toBeGreaterThan(cumulativeUncachedInputTokens);
  });
});
