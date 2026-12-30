/*
  The text editor's ProseMirror schema for the Convex backend, built from
  plain data instead of the editor's extensions.

  editorSchema.ts builds the schema from the editor's Tiptap extensions,
  which pull in the whole email rendering stack (about 5 MB). Loading that
  in every Convex module made module evaluation slow enough to hit Convex's
  2 second limit. The server only reads and transforms JSON documents, so it
  needs the node and mark rules but none of the DOM code.

  editor-schema-spec.json is generated from editorSchema.ts.
  editorSchemaServer.test.ts fails when the two drift apart; regenerate with
  UPDATE_EDITOR_SCHEMA_SPEC=1.
*/
import { Schema, type MarkSpec, type NodeSpec } from "@tiptap/pm/model";
import spec from "./editor-schema-spec.json";

let cachedSchema: Schema | null = null;

export function buildEditorSchema() {
  if (!cachedSchema) {
    cachedSchema = new Schema({
      nodes: Object.fromEntries(spec.nodes as [string, NodeSpec][]),
      marks: Object.fromEntries(spec.marks as [string, MarkSpec][]),
    });
  }
  return cachedSchema;
}

export { Transform } from "@tiptap/pm/transform";
