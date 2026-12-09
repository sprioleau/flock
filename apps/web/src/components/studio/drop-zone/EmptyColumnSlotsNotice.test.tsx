import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  applyOperation,
  createEmptyDocument,
  type BlockId,
  type EmailDocument,
} from "@flock/email-sdk";
import type { SendTestEmailControl } from "../use-send-test-email";
import { createDefaultColumnsPreset, createDefaultSection } from "../block-defaults";

/*
  The send dialogs' empty-slot warning: shown above the send button when the
  active draft has empty columns, absent otherwise, and never blocking.
*/

const active: { doc: EmailDocument } = vi.hoisted(() => ({ doc: {} as EmailDocument }));

vi.mock("@/lib/editor-store", () => ({
  useEditorStore: { getState: () => ({ doc: active.doc, documentId: null, selectBlock: vi.fn() }) },
}));

import { SendTestEmailForm } from "../SendTestEmailForm";
import { selectFirstEmptyColumn } from "./EmptyColumnSlotsNotice";

const CONTROL: SendTestEmailControl = {
  recipients: ["owner@example.com"],
  updateRecipientAt: vi.fn(),
  addRecipient: vi.fn(),
  removeRecipientAt: vi.fn(),
  canAddRecipient: true,
  subject: "Subject",
  updateSubject: vi.fn(),
  persistSubject: vi.fn(),
  previewText: "",
  updatePreviewText: vi.fn(),
  persistPreviewText: vi.fn(),
  sendState: { status: "idle" },
  isSending: false,
  prepareToSend: vi.fn(),
  discardInFlightSend: vi.fn(),
  submitSend: vi.fn(),
};

/*
  A section holding a 3-column row: every column an empty slot.
*/
function buildDocWithEmptySlots(): { doc: EmailDocument; columnIds: BlockId[] } {
  const sectionId = "sec_aaaa" as BlockId;
  const base = applyOperation(createEmptyDocument(), {
    name: "addSection",
    section: createDefaultSection(sectionId),
    index: 0,
  });
  if (!base.isOk) throw new Error("fixture section failed");
  const preset = createDefaultColumnsPreset({ columnCount: 3, sectionId, doc: base.doc });
  const applied = applyOperation(base.doc, {
    name: "restoreBlocks",
    blocks: preset.blocks,
    parentId: sectionId,
    index: 0,
  });
  if (!applied.isOk) throw new Error("fixture row failed");
  return { doc: applied.doc, columnIds: applied.doc[preset.rowId]!.childrenIds as BlockId[] };
}

describe("the send form's empty-slot warning", () => {
  it("warns with the slot count above a still-enabled send button", () => {
    active.doc = buildDocWithEmptySlots().doc;
    const markup = renderToStaticMarkup(<SendTestEmailForm control={CONTROL} />);
    const warningAt = markup.indexOf("This draft has 3 empty column slots. They will be left out of the email.");
    expect(warningAt).toBeGreaterThan(-1);
    expect(markup).toContain("Show first slot");
    const submitAt = markup.indexOf('data-testid="send-test-email-submit"');
    expect(warningAt).toBeLessThan(submitAt);
    const submitTag = markup.slice(markup.lastIndexOf("<button", submitAt), markup.indexOf(">", submitAt));
    expect(submitTag).not.toContain('disabled=""');
  });

  it("says nothing when the draft has no empty slots", () => {
    active.doc = createEmptyDocument();
    const markup = renderToStaticMarkup(<SendTestEmailForm control={CONTROL} />);
    expect(markup).not.toContain("empty column slot");
  });

  it("“Show first slot” selects the first empty column in document order", () => {
    const { doc, columnIds } = buildDocWithEmptySlots();
    const selectBlock = vi.fn();
    expect(selectFirstEmptyColumn({ doc, selectBlock })).toBe(columnIds[0]);
    expect(selectBlock).toHaveBeenCalledWith(columnIds[0]);
    selectBlock.mockClear();
    expect(selectFirstEmptyColumn({ doc: createEmptyDocument(), selectBlock })).toBeNull();
    expect(selectBlock).not.toHaveBeenCalled();
  });
});
