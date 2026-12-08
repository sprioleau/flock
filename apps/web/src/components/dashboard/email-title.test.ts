import { createStarterDocument, type EmailDocument } from "@flock/email-sdk";
import { describe, expect, it } from "vitest";
import { formatDeleteEmailDescription } from "./canvas-summary";
import { resolveEmailTitle } from "./email-title";

const DEC_7 = new Date(2026, 11, 7, 12).getTime();

function withHeading(text: string): EmailDocument {
  const doc = createStarterDocument();
  for (const block of Object.values(doc)) {
    if (block.type === "text") {
      block.properties.text = {
        type: "doc",
        content: [{ type: "heading", attrs: { level: 1 }, content: [{ type: "text", text }] }],
      };
    }
  }
  return doc;
}

describe("resolveEmailTitle", () => {
  it("dates an untitled email instead of calling it Draft 1", () => {
    expect(
      resolveEmailTitle({
        title: "Draft 1",
        isTitleDerived: true,
        createdAtMs: DEC_7,
        leadDocument: createStarterDocument(),
        locale: "en-US",
      }),
    ).toBe("Untitled email, Dec 7");
  });

  it("uses the first heading the person wrote", () => {
    expect(
      resolveEmailTitle({
        title: "Draft 1",
        isTitleDerived: true,
        createdAtMs: DEC_7,
        leadDocument: withHeading("Spring sale starts now!"),
      }),
    ).toBe("Spring sale starts now");
  });

  it("keeps a name somebody chose", () => {
    expect(
      resolveEmailTitle({
        title: "Patagonia campaign",
        isTitleDerived: false,
        createdAtMs: DEC_7,
        leadDocument: withHeading("Something else"),
      }),
    ).toBe("Patagonia campaign");
  });
});

describe("formatDeleteEmailDescription", () => {
  it("talks about the email and its drafts, never 'Draft 1 and its draft'", () => {
    expect(formatDeleteEmailDescription({ title: "Launch", draftCount: 1 })).not.toMatch(/its draft\b/);
    expect(formatDeleteEmailDescription({ title: "Launch", draftCount: 3 })).toContain(
      "“Launch” and all 3 of its drafts will be deleted for good",
    );
  });
});
