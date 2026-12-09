import { describe, expect, test } from "vitest";
import { applyOperations, createDemoDocument, type EmailDocument } from "@flock/email-sdk";
import { compileEditScript, formatEditScriptError } from "./index";

function compileOk({ doc, script }: { doc: EmailDocument; script: string }) {
  const result = compileEditScript({ doc, script });
  if (!result.isOk) throw new Error(formatEditScriptError(result.error));
  return result;
}

function props(doc: EmailDocument, id: string): Record<string, unknown> {
  return doc[id]!.properties as Record<string, unknown>;
}

describe("compileEditScript", () => {
  test("set merges typed properties", () => {
    const doc = createDemoDocument();
    const result = compileOk({ doc, script: "set btn_prim backgroundColor=#000000 borderRadius=0 label=\"Shop now\"" });
    expect(result.operations).toHaveLength(1);
    expect(props(result.doc, "btn_prim")).toMatchObject({ backgroundColor: "#000000", borderRadius: 0, label: "Shop now" });
  });

  test("the operations replay to the same document the compiler predicted", () => {
    const doc = createDemoDocument();
    const result = compileOk({
      doc,
      script: [
        "set btn_prim borderRadius=12",
        "text txt_lead <h1>New lot</h1><p>Hi <b>there</b></p>",
        "insert after=img_hero <divider />",
        "remove img_logo",
        "theme buttonBackgroundColor=#1f6f5c contentWidth=640",
      ].join("\n"),
    });
    const replay = applyOperations(doc, result.operations);
    expect(replay.isOk && replay.doc).toEqual(result.doc);
  });

  test("unset removes a property", () => {
    const doc = createDemoDocument();
    const result = compileOk({ doc, script: "unset btn_prim backgroundColor textColor" });
    expect(props(result.doc, "btn_prim").backgroundColor).toBeUndefined();
    expect(props(result.doc, "btn_prim").label).toBe("Reserve your bag");
  });

  test("text replaces rich text with marks", () => {
    const doc = createDemoDocument();
    const result = compileOk({ doc, script: "text txt_lead <h2>Hello</h2><p>A <a href=\"https://x.com\">link</a> and <strong>bold</strong></p>" });
    expect(props(result.doc, "txt_lead").text).toEqual({
      type: "doc",
      content: [
        { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Hello" }] },
        {
          type: "paragraph",
          content: [
            { type: "text", text: "A " },
            { type: "text", text: "link", marks: [{ type: "link", attrs: { href: "https://x.com" } }] },
            { type: "text", text: " and " },
            { type: "text", text: "bold", marks: [{ type: "bold" }] },
          ],
        },
      ],
    });
  });

  test("insert a multi-line two-column section after another, as one addSection", () => {
    const doc = createDemoDocument();
    const script = `insert after=sec_hero <section paddingTop=24>
  <row>
    <column><image src="https://example.com/a.png" alt="A mug" width=240 /></column>
    <column>
      <text><h3>Our mug</h3><p>Holds 12 oz.</p></text>
      <button href="https://example.com/mug">Buy</button>
    </column>
  </row>
</section>
set btn_prim borderRadius=2`;
    const result = compileOk({ doc, script });
    expect(result.operations.map((operation) => operation.name)).toEqual(["addSection", "updateBlockProperties"]);
    const rootChildren = result.doc.root!.childrenIds as readonly string[];
    const newSectionId = rootChildren[rootChildren.indexOf("sec_hero") + 1]!;
    expect(newSectionId).toMatch(/^sec_[a-z0-9]{4}$/);
    const row = result.doc[result.doc[newSectionId]!.childrenIds[0]!]!;
    expect(row.type).toBe("row");
    expect(row.childrenIds).toHaveLength(2);
  });

  test("insert a row into an existing section builds parent before children", () => {
    const doc = createDemoDocument();
    const result = compileOk({
      doc,
      script: "insert into=sec_urge at=0 <row><column><text><p>Left</p></text></column><column><text><p>Right</p></text></column></row>",
    });
    expect(result.operations.every((operation) => operation.name === "addBlock")).toBe(true);
    expect(result.doc.sec_urge!.childrenIds[0]).toMatch(/^row_/);
  });

  test("replace swaps a block in place", () => {
    const doc = createDemoDocument();
    const result = compileOk({ doc, script: "replace btn_prim <link href=\"https://x.com\">Read more</link>" });
    const index = (doc.sec_hero!.childrenIds as readonly string[]).indexOf("btn_prim");
    const newId = result.doc.sec_hero!.childrenIds[index]!;
    expect(result.doc[newId]!.type).toBe("link");
    expect(result.doc.btn_prim).toBeUndefined();
  });

  test("move before another block", () => {
    const doc = createDemoDocument();
    const result = compileOk({ doc, script: "move btn_prim before=txt_lead" });
    expect(result.doc.sec_hero!.childrenIds[0]).toBe("btn_prim");
  });

  test("move after the next sibling counts positions without the moving block", () => {
    const doc = createDemoDocument();
    const result = compileOk({ doc, script: "move txt_lead after=img_hero" });
    expect(result.doc.sec_hero!.childrenIds).toEqual(["img_hero", "txt_lead", "btn_prim"]);
  });

  test("set email merges globals", () => {
    const doc = createDemoDocument();
    const result = compileOk({ doc, script: "set email paragraphTextColor=#333333" });
    expect((result.doc.root!.properties as { globals: Record<string, unknown> }).globals.paragraphTextColor).toBe("#333333");
  });

  describe("failures are all-or-nothing and name the line", () => {
    test("unknown id", () => {
      const result = compileEditScript({ doc: createDemoDocument(), script: "set btn_prim borderRadius=4\nset btn_nope label=x" });
      expect(result.isOk).toBe(false);
      if (!result.isOk) {
        expect(result.error.line).toBe(2);
        expect(formatEditScriptError(result.error)).toMatch(/No block has the id btn_nope.*Nothing was applied/);
      }
    });

    test("a property the block does not have is rejected by the SDK schema", () => {
      const result = compileEditScript({ doc: createDemoDocument(), script: "set btn_prim colour=#fff" });
      expect(result.isOk).toBe(false);
      if (!result.isOk) expect(result.error.message.length).toBeGreaterThan(0);
    });

    test("a block nested where it cannot go is rejected", () => {
      const result = compileEditScript({ doc: createDemoDocument(), script: "insert into=root <text><p>loose</p></text>" });
      expect(result.isOk).toBe(false);
    });

    test("a line that is not a command", () => {
      const result = compileEditScript({ doc: createDemoDocument(), script: "make the button red" });
      expect(result.isOk).toBe(false);
    });
  });
});
