import { describe, expect, it } from "vitest";
import {
  buildAgentPresenceStatus,
  resolveAgentFocus,
  summarizeDocument,
  summarizeTargetBlock,
  type AgentDocumentSummary,
  type AgentTargetSummary,
} from "./agent-presence-status";

function richText(nodes: unknown[]) {
  return { type: "text", properties: { text: { type: "doc", content: nodes } } };
}

function paragraph(text: string, href?: string) {
  return {
    type: "paragraph",
    content: [
      {
        type: "text",
        text,
        ...(href !== undefined ? { marks: [{ type: "link", attrs: { href } }] } : {}),
      },
    ],
  };
}

const HEADLINE = richText([{ type: "heading", content: [{ type: "text", text: "Spring sale" }] }]);
const SALE_PARAGRAPH = richText([
  paragraph("Our spring sale runs March 3 to March 9. Save 20% off "),
  paragraph("everything", "https://shop.example/sale"),
]);
const BUTTON = { type: "button", properties: { label: "Shop now", href: "https://shop.example" } };
const IMAGE = { type: "image", properties: { src: "hero.png", alt: "", href: "https://shop.example/hero" } };

const NO_TARGET: AgentTargetSummary = { kind: "other", linkCount: 0, dateCount: 0 };
const PLAIN_DOCUMENT: AgentDocumentSummary = { linkCount: 0, dateCount: 0, isSale: false };

describe("resolveAgentFocus", () => {
  it("maps the built-in agents and copies of them to their focus", () => {
    expect(resolveAgentFocus({ slug: "builtin/tone-police", name: "Tone Police" })).toBe("tone");
    expect(resolveAgentFocus({ slug: "builtin/styling-recommender", name: "Styling Recommender" })).toBe(
      "styling",
    );
    expect(resolveAgentFocus({ slug: "builtin/qa-reviewer", name: "QA Reviewer" })).toBe("links");
    expect(resolveAgentFocus({ slug: "user/abc/date-checker", name: "Date Checker" })).toBe("dates");
  });

  it("falls back to general for an agent with no known focus", () => {
    expect(resolveAgentFocus({ slug: "user/abc/legal-eagle", name: "Legal Eagle" })).toBe("general");
  });
});

describe("summarizeTargetBlock", () => {
  it("tells a headline from a paragraph and counts its links and dates", () => {
    expect(summarizeTargetBlock(HEADLINE)).toEqual({ kind: "headline", linkCount: 0, dateCount: 0 });
    expect(summarizeTargetBlock(SALE_PARAGRAPH)).toEqual({ kind: "paragraph", linkCount: 1, dateCount: 2 });
  });

  it("counts a button or linked image as one link", () => {
    expect(summarizeTargetBlock(BUTTON)).toMatchObject({ kind: "button", linkCount: 1 });
    expect(summarizeTargetBlock(IMAGE)).toMatchObject({ kind: "image", linkCount: 1 });
  });
});

describe("summarizeDocument", () => {
  it("adds up links and dates across the email and spots a sale", () => {
    expect(summarizeDocument([HEADLINE, SALE_PARAGRAPH, BUTTON, IMAGE])).toEqual({
      linkCount: 3,
      dateCount: 2,
      isSale: true,
    });
  });

  it("does not read ordinary words as dates", () => {
    expect(summarizeDocument([richText([paragraph("We sat in the sun and may wed soon")])]).dateCount).toBe(0);
  });
});

describe("buildAgentPresenceStatus", () => {
  it("says what each agent checks while its review is running", () => {
    const saleDocument = summarizeDocument([HEADLINE, SALE_PARAGRAPH, BUTTON, IMAGE]);
    function checking(slug: string, name: string) {
      return buildAgentPresenceStatus({
        phase: "checking",
        focus: resolveAgentFocus({ slug, name }),
        target: NO_TARGET,
        document: saleDocument,
        suggestionCount: 0,
      });
    }
    expect(checking("builtin/tone-police", "Tone Police")).toEqual({
      label: "Checking your tone",
      isWorking: true,
    });
    expect(checking("builtin/styling-recommender", "Styling Recommender").label).toBe(
      "Matching your brand colors",
    );
    expect(checking("builtin/qa-reviewer", "QA Reviewer").label).toBe("Testing 3 links");
    expect(checking("builtin/date-checker", "Date Checker").label).toBe("Checking the sale dates");
  });

  it("follows the block under the cursor while reading", () => {
    expect(
      buildAgentPresenceStatus({
        phase: "reading",
        focus: "links",
        target: summarizeTargetBlock(BUTTON),
        document: PLAIN_DOCUMENT,
        suggestionCount: 0,
      }).label,
    ).toBe("Testing 1 link");
    expect(
      buildAgentPresenceStatus({
        phase: "reading",
        focus: "dates",
        target: summarizeTargetBlock(SALE_PARAGRAPH),
        document: PLAIN_DOCUMENT,
        suggestionCount: 0,
      }).label,
    ).toBe("Checking 2 dates");
  });

  it("names the fix while hovering the block it found", () => {
    expect(
      buildAgentPresenceStatus({
        phase: "suggesting",
        focus: "tone",
        target: summarizeTargetBlock(HEADLINE),
        document: PLAIN_DOCUMENT,
        suggestionCount: 1,
      }),
    ).toEqual({ label: "Softening the headline", isWorking: true });
  });

  it("stops pulsing once the agent is done or failed", () => {
    expect(
      buildAgentPresenceStatus({
        phase: "done",
        focus: "tone",
        target: NO_TARGET,
        document: PLAIN_DOCUMENT,
        suggestionCount: 2,
      }),
    ).toEqual({ label: "Suggested 2 edits", isWorking: false });
    expect(
      buildAgentPresenceStatus({
        phase: "done",
        focus: "tone",
        target: NO_TARGET,
        document: PLAIN_DOCUMENT,
        suggestionCount: 1,
      }).label,
    ).toBe("Suggested 1 edit");
    expect(
      buildAgentPresenceStatus({
        phase: "failed",
        focus: "styling",
        target: NO_TARGET,
        document: PLAIN_DOCUMENT,
        suggestionCount: 0,
      }),
    ).toEqual({ label: "Couldn't finish", isWorking: false });
  });
});
