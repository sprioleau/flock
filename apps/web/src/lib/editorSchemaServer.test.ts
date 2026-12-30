import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Step } from "@tiptap/pm/transform";
import { describe, expect, it } from "vitest";
import { buildEditorSchema as buildClientSchema } from "./editorSchema";
import { toPlainSchemaSpec } from "./editor-schema-spec";
import { buildEditorSchema as buildServerSchema, Transform } from "./editorSchemaServer";

const SPEC_PATH = fileURLToPath(new URL("./editor-schema-spec.json", import.meta.url));

const SAMPLE_DOC = {
  type: "doc",
  content: [
    {
      type: "heading",
      attrs: { level: 2, textAlign: "center" },
      content: [
        { type: "text", text: "Your next email", marks: [{ type: "bold" }] },
        { type: "hardBreak" },
        { type: "text", text: "in minutes", marks: [{ type: "textStyle", attrs: { color: "#dc2626" } }] },
      ],
    },
    {
      type: "paragraph",
      content: [
        { type: "text", text: "Read ", marks: [{ type: "italic" }] },
        { type: "text", text: "more", marks: [{ type: "link", attrs: { href: "https://example.com" } }] },
      ],
    },
  ],
};

describe("server editor schema", () => {
  it("matches the editor's own schema", () => {
    const current = toPlainSchemaSpec(buildClientSchema());
    if (process.env.UPDATE_EDITOR_SCHEMA_SPEC) {
      writeFileSync(SPEC_PATH, `${JSON.stringify(current, null, 2)}\n`);
    }
    expect(JSON.parse(readFileSync(SPEC_PATH, "utf8"))).toEqual(current);
  });

  it("reads a document into the same JSON the editor's schema does", () => {
    const fromClient = buildClientSchema().nodeFromJSON(SAMPLE_DOC).toJSON();
    const fromServer = buildServerSchema().nodeFromJSON(SAMPLE_DOC).toJSON();
    expect(fromServer).toEqual(fromClient);
  });

  it("produces steps the editor's schema can replay", () => {
    const server = buildServerSchema();
    const client = buildClientSchema();
    const transform = new Transform(server.nodeFromJSON(SAMPLE_DOC));
    transform.addMark(1, 5, server.marks.underline.create());
    transform.insert(18, server.text(" today"));
    let clientDoc = client.nodeFromJSON(SAMPLE_DOC);
    for (const step of transform.steps) {
      const result = Step.fromJSON(client, step.toJSON()).apply(clientDoc);
      expect(result.failed).toBeNull();
      clientDoc = result.doc!;
    }
    expect(clientDoc.toJSON()).toEqual(transform.doc.toJSON());
  });
});
