/*
  Turns a ProseMirror schema spec into plain data: node and mark order,
  content rules, groups, flags and attribute defaults. DOM parsing and
  rendering functions are dropped, since the server only reads and transforms
  JSON documents.
*/
import type { Schema } from "@tiptap/pm/model";

export type PlainSchemaSpec = {
  nodes: [string, Record<string, unknown>][];
  marks: [string, Record<string, unknown>][];
};

function toPlain(value: unknown): unknown {
  if (typeof value === "function") {
    return undefined;
  }
  if (Array.isArray(value)) {
    return value.map(toPlain);
  }
  if (value !== null && typeof value === "object") {
    const plain: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      const plainEntry = toPlain(entry);
      if (plainEntry !== undefined) {
        plain[key] = plainEntry;
      }
    }
    return plain;
  }
  return value;
}

export function toPlainSchemaSpec(schema: Schema): PlainSchemaSpec {
  const nodes: PlainSchemaSpec["nodes"] = [];
  const marks: PlainSchemaSpec["marks"] = [];
  schema.spec.nodes.forEach((name, spec) => {
    nodes.push([name, toPlain(spec) as Record<string, unknown>]);
  });
  schema.spec.marks.forEach((name, spec) => {
    marks.push([name, toPlain(spec) as Record<string, unknown>]);
  });
  return { nodes, marks };
}
