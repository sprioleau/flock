import { describe, expect, it } from "vitest";
import type { Block, EmailDocument } from "@flock/email-sdk";
import { getBlockPathLabel } from "./block-display-label";

function block([id, type, parentId, childrenIds = []]: [string, string, string | null, string[]?]) {
  return { id, type, parentId, childrenIds, properties: {} };
}

const doc = Object.fromEntries(
  [
    block(["root", "root", null, ["sec_a"]]),
    block(["sec_a", "section", "root", ["row_two", "row_one"]]),
    block(["row_two", "row", "sec_a", ["col_a", "col_b"]]),
    block(["col_a", "column", "row_two"]),
    block(["col_b", "column", "row_two"]),
    block(["row_one", "row", "sec_a", ["col_c"]]),
    block(["col_c", "column", "row_one"]),
  ].map((entry) => [entry.id, entry]),
) as unknown as EmailDocument;

function labelOf(id: string): string {
  return getBlockPathLabel({ block: doc[id] as Block, doc });
}

describe("getBlockPathLabel", () => {
  it("calls the root the email", () => {
    expect(labelOf("root")).toBe("Email");
  });

  it("names a multi-column row Columns and numbers its columns by position", () => {
    expect(labelOf("row_two")).toBe("Columns");
    expect(labelOf("col_a")).toBe("Column 1");
    expect(labelOf("col_b")).toBe("Column 2");
  });

  it("keeps plain Row and Column for a single-column row", () => {
    expect(labelOf("row_one")).toBe("Row");
    expect(labelOf("col_c")).toBe("Column");
  });
});
