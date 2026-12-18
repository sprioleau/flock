import { describe, expect, it } from "vitest";
import { applyOperation, createDemoDocument, ROOT_BLOCK_ID, type BlockId, type EmailDocument } from "@flock/email-sdk";
import { planBlockCommand } from "./block-commands";

function firstBlockOfType(doc: EmailDocument, type: string): BlockId {
  const block = Object.values(doc).find(
    (candidate) => candidate.type === type && doc[candidate.parentId as BlockId]?.type === "section",
  );
  if (block === undefined) {
    throw new Error(`no ${type} directly in a section`);
  }
  return block.id as BlockId;
}

function apply(doc: EmailDocument, plan: ReturnType<typeof planBlockCommand>): EmailDocument {
  if (plan.kind !== "op") {
    throw new Error(`expected an op, got ${plan.kind}`);
  }
  const result = applyOperation(doc, plan.op);
  if (!result.isOk) {
    throw new Error(result.errors.map((error) => error.message).join("; "));
  }
  return result.doc;
}

describe("planBlockCommand", () => {
  it("moves a section up and down by one place", () => {
    const doc = createDemoDocument();
    const sections = doc[ROOT_BLOCK_ID]!.childrenIds;
    const second = sections[1]!;
    const movedUp = apply(doc, planBlockCommand({ doc, blockId: second, command: "moveUp" }));
    expect(movedUp[ROOT_BLOCK_ID]!.childrenIds[0]).toBe(second);
    expect(planBlockCommand({ doc: movedUp, blockId: second, command: "moveUp" })).toEqual({
      kind: "nothing",
      reason: "It's already at the top",
    });
    const movedDown = apply(doc, planBlockCommand({ doc, blockId: second, command: "moveDown" }));
    expect(movedDown[ROOT_BLOCK_ID]!.childrenIds[2]).toBe(second);
  });

  it("duplicates a block right after itself", () => {
    const doc = createDemoDocument();
    const second = doc[ROOT_BLOCK_ID]!.childrenIds[1]!;
    const duplicated = apply(doc, planBlockCommand({ doc, blockId: second, command: "duplicateTarget" }));
    expect(duplicated[ROOT_BLOCK_ID]!.childrenIds).toHaveLength(doc[ROOT_BLOCK_ID]!.childrenIds.length + 1);
  });

  it("puts a copy of an image beside it in a new two-column row", () => {
    const doc = createDemoDocument();
    const imageId = firstBlockOfType(doc, "image");
    const next = apply(doc, planBlockCommand({ doc, blockId: imageId, command: "twoColumns" }));
    const column = next[next[imageId]!.parentId as BlockId]!;
    expect(column.type).toBe("column");
    const row = next[column.parentId as BlockId]!;
    expect(row.type).toBe("row");
    expect(row.childrenIds).toHaveLength(2);
    const copyId = next[row.childrenIds[1]!]!.childrenIds[0]!;
    expect(next[copyId]!.type).toBe("image");
    expect(copyId).not.toBe(imageId);
  });

  it("leaves a section split to the agent", () => {
    const doc = createDemoDocument();
    const section = doc[ROOT_BLOCK_ID]!.childrenIds[0]!;
    expect(planBlockCommand({ doc, blockId: section, command: "twoColumns" })).toEqual({ kind: "needs-agent" });
  });
});
