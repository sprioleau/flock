import { describe, expect, it } from "vitest";
import { ROOT_BLOCK_ID, type EmailDocument } from "@flock/email-sdk";
import type { SpokenReference } from "@/lib/voice-references/spoken-references-context";
import { attachOtherDraftMarkup, pickVoiceTurnDocumentId } from "./voice-turn-target";

function reference(input: Partial<SpokenReference> & Pick<SpokenReference, "documentId">): SpokenReference {
  return { phrase: "this", level: "block", label: "Image", title: "Mug", draftName: "Draft", ...input };
}

const SOURCE_DOC = {
  [ROOT_BLOCK_ID]: {
    id: ROOT_BLOCK_ID,
    type: "root",
    parentId: null,
    childrenIds: ["sec_a"],
    properties: { globals: { emailBackgroundColor: "#111111", fontFamily: "Georgia" } },
  },
  sec_a: { id: "sec_a", type: "section", parentId: ROOT_BLOCK_ID, childrenIds: ["img_mug"], properties: {} },
  img_mug: {
    id: "img_mug",
    type: "image",
    parentId: "sec_a",
    childrenIds: [],
    properties: { src: "https://example.test/mug.png", alt: "A mug" },
  },
} as unknown as EmailDocument;

describe("pickVoiceTurnDocumentId", () => {
  it("edits the draft the last reference points into", () => {
    expect(
      pickVoiceTurnDocumentId({
        references: [reference({ documentId: "doc_a" }), reference({ documentId: "doc_b", level: "draft" })],
        activeDocumentId: "doc_a",
      }),
    ).toBe("doc_b");
  });

  it("stays on the active draft when nothing was pointed at", () => {
    expect(pickVoiceTurnDocumentId({ references: [], activeDocumentId: "doc_a" })).toBe("doc_a");
  });
});

describe("attachOtherDraftMarkup", () => {
  const readStoredDoc = (documentId: string) => (documentId === "doc_a" ? SOURCE_DOC : null);

  it("gives a block in another draft its markup", () => {
    const [attached] = attachOtherDraftMarkup({
      references: [reference({ documentId: "doc_a", blockId: "img_mug" })],
      activeDocumentId: "doc_b",
      readStoredDoc,
    });
    expect(attached?.markup).toContain('src="https://example.test/mug.png"');
    expect(attached?.markup).not.toContain("img_mug");
  });

  it("gives a whole other draft all its content and its look, without ids", () => {
    const [attached] = attachOtherDraftMarkup({
      references: [reference({ documentId: "doc_a", level: "draft" })],
      activeDocumentId: "doc_b",
      readStoredDoc,
    });
    expect(attached?.markup).toMatch(/^<email /);
    expect(attached?.markup).toContain("#111111");
    expect(attached?.markup).toContain('src="https://example.test/mug.png"');
    expect(attached?.markup).not.toContain("img_mug");
  });

  it("sends the same thing once when it is named twice", () => {
    const attached = attachOtherDraftMarkup({
      references: [
        reference({ documentId: "doc_a", level: "draft" }),
        reference({ phrase: "it", documentId: "doc_a", level: "draft" }),
        reference({ documentId: "doc_a", blockId: "img_mug" }),
      ],
      activeDocumentId: "doc_b",
      readStoredDoc,
    });
    expect(attached.map((item) => item.markup !== undefined)).toEqual([true, false, false]);
  });

  it("leaves references in the edited draft alone", () => {
    const references = [reference({ documentId: "doc_a", blockId: "img_mug" })];
    expect(attachOtherDraftMarkup({ references, activeDocumentId: "doc_a", readStoredDoc })).toEqual(references);
  });
});
