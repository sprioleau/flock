import {
  ROOT_BLOCK_ID,
  applyOperation,
  type Block,
  type BlockId,
  type EmailDocument,
  type Operation,
} from "@flock/email-sdk";
import { decodeHTML } from "entities";
import {
  MarkupError,
  parseAttributeList,
  parseBlocks,
  parseTextBody,
} from "./markup";
import { GLOBAL_STYLE_KINDS, PROPERTY_KINDS_BY_BLOCK_TYPE, parseAttributeValue } from "./property-types";

/*
  The edit script: a few short lines that compile to the SDK's ordinary
  operations. It is what the model writes instead of one JSON tool call per
  operation.

    set <id> name=value …          merge properties
    unset <id> name …              remove properties (back to inherited)
    text <id> <h1>…</h1><p>…</p>   replace a text block's content
    insert <where> <markup>        add new blocks; ids are made for you
    replace <id> <markup>          swap a block (and its subtree) in place
    remove <id>                    delete a block and its subtree
    move <id> <where>              move a block (and its subtree)
    theme name=value …             merge email-wide defaults (globals)

  <where> is `into=<parentId>` (appends), `into=<parentId> at=<n>`,
  `before=<id>` or `after=<id>`.

  Compilation runs against the document line by line, applying each
  operation to a scratch copy as it goes, so a later line sees an earlier
  one's result and the whole script is all-or-nothing: the first line that
  fails stops it, and nothing is returned for the caller to apply.
*/

export const EDIT_VERBS = ["set", "unset", "text", "insert", "replace", "remove", "move", "theme"] as const;

type EditVerb = (typeof EDIT_VERBS)[number];

export interface EditScriptError {
  line: number;
  source: string;
  message: string;
}

export type CompileEditScriptResult =
  | { isOk: true; operations: Operation[]; doc: EmailDocument }
  | { isOk: false; error: EditScriptError };

interface EditLine {
  line: number;
  verb: EditVerb;
  rest: string;
}

const VERB_PATTERN = new RegExp(`^(${EDIT_VERBS.join("|")})(\\s|$)`);

function countOpenTags(source: string): number {
  let depth = 0;
  for (const match of source.matchAll(/<(\/?)([a-zA-Z][\w-]*)[^>]*?(\/?)>/g)) {
    const [, isClosing, , isSelfClosing] = match;
    if (isSelfClosing === "/" || match[2] === "br") continue;
    depth += isClosing === "/" ? -1 : 1;
  }
  return depth;
}

/*
  Split a script into commands. A command may run over several lines (a
  multi-line section); a new command starts only on a line that begins with
  a verb while every tag opened so far is closed.
*/
export function splitEditScript(script: string): EditLine[] {
  const commands: EditLine[] = [];
  const lines = script.replace(/\r\n/g, "\n").split("\n");
  lines.forEach((rawLine, index) => {
    const trimmedLine = rawLine.trim();
    const current = commands.at(-1);
    const isInsideOpenMarkup = current !== undefined && countOpenTags(current.rest) > 0;
    const verbMatch = VERB_PATTERN.exec(trimmedLine);
    if (verbMatch !== null && !isInsideOpenMarkup) {
      commands.push({
        line: index + 1,
        verb: verbMatch[1] as EditVerb,
        rest: trimmedLine.slice(verbMatch[1]!.length).trim(),
      });
      return;
    }
    if (trimmedLine === "" || trimmedLine.startsWith("//") || trimmedLine.startsWith("#")) {
      if (current === undefined || !isInsideOpenMarkup) return;
    }
    if (current === undefined) {
      throw new MarkupError(
        `Line ${index + 1} does not start with a command (${EDIT_VERBS.join(", ")}).`,
      );
    }
    current.rest = `${current.rest}\n${rawLine}`;
  });
  return commands;
}

/*
  `<id> rest…` → [id, rest].
*/
function takeFirstWord(source: string): [string, string] {
  const match = /^(\S+)\s*([\s\S]*)$/.exec(source.trim());
  if (match === null) return ["", ""];
  return [match[1]!, match[2]!];
}

function requireBlock({ doc, id }: { doc: EmailDocument; id: string }): Block {
  const block = doc[id];
  if (block === undefined) throw new MarkupError(`No block has the id ${id}.`);
  return block;
}

interface Placement {
  parentId: BlockId;
  index: number;
}

/*
  Read `into=… at=…`, `before=…` or `after=…` from the front of a command,
  returning the placement and whatever follows it (the markup, for insert).
*/
function readPlacement({
  doc,
  source,
  movingId,
}: {
  doc: EmailDocument;
  source: string;
  movingId?: BlockId;
}): { placement: Placement; remainder: string } {
  const markupStart = source.indexOf("<");
  const head = markupStart === -1 ? source : source.slice(0, markupStart);
  const remainder = markupStart === -1 ? "" : source.slice(markupStart);
  const options = parseAttributeList(head.trim());
  const siblingsWithout = (parentId: BlockId) =>
    requireBlock({ doc, id: parentId }).childrenIds.filter((childId) => childId !== movingId);

  const anchorId = options.before ?? options.after;
  if (anchorId !== undefined) {
    const anchor = requireBlock({ doc, id: anchorId });
    if (anchor.parentId === null) throw new MarkupError("Nothing can sit before or after the email root.");
    const siblings = siblingsWithout(anchor.parentId);
    const anchorIndex = siblings.indexOf(anchorId);
    return {
      placement: {
        parentId: anchor.parentId,
        index: options.before === undefined ? anchorIndex + 1 : anchorIndex,
      },
      remainder,
    };
  }
  const parentId = options.into ?? (head.trim() === "" ? undefined : head.trim().split(/\s+/)[0]);
  if (parentId === undefined || parentId.includes("=")) {
    throw new MarkupError("Say where: into=<parentId> (optionally at=<n>), before=<id> or after=<id>.");
  }
  const childCount = siblingsWithout(parentId).length;
  const requestedIndex = options.at === undefined ? childCount : Number(options.at);
  if (!Number.isInteger(requestedIndex) || requestedIndex < 0) {
    throw new MarkupError(`at= must be a whole number from 0 to ${childCount}.`);
  }
  return { placement: { parentId, index: Math.min(requestedIndex, childCount) }, remainder };
}

function collectDescendants({ blocks, id }: { blocks: Record<BlockId, Block>; id: BlockId }): Block[] {
  const block = blocks[id]!;
  return block.childrenIds.flatMap((childId) => [blocks[childId]!, ...collectDescendants({ blocks, id: childId })]);
}

/*
  Operations that insert parsed markup at a placement: a section under the
  root goes in as ONE addSection (block plus subtree, one undo step); any
  other block goes in as addBlock, parent before children.
*/
function buildInsertOperations({
  doc,
  placement,
  markup,
}: {
  doc: EmailDocument;
  placement: Placement;
  markup: string;
}): Operation[] {
  if (markup.trim() === "") throw new MarkupError("Expected block markup after the position.");
  const { topLevelIds, blocks } = parseBlocks({
    source: markup,
    parentId: placement.parentId,
    takenIds: new Set(Object.keys(doc)),
  });
  const operations: Operation[] = [];
  topLevelIds.forEach((topLevelId, offset) => {
    const block = blocks[topLevelId]!;
    const index = placement.index + offset;
    if (block.type === "section" && placement.parentId === ROOT_BLOCK_ID) {
      operations.push({
        name: "addSection",
        section: block,
        index,
        children: collectDescendants({ blocks, id: topLevelId }),
      } as Operation);
      return;
    }
    const addSubtree = ({ id, parentId, childIndex }: { id: BlockId; parentId: BlockId; childIndex: number }) => {
      const subtreeBlock = blocks[id]!;
      operations.push({
        name: "addBlock",
        block: { ...subtreeBlock, childrenIds: [] },
        parentId,
        index: childIndex,
      } as Operation);
      subtreeBlock.childrenIds.forEach((childId, position) =>
        addSubtree({ id: childId, parentId: id, childIndex: position }),
      );
    };
    addSubtree({ id: topLevelId, parentId: placement.parentId, childIndex: index });
  });
  return operations;
}

function readTypedSettings({
  source,
  kinds,
}: {
  source: string;
  kinds: ReadonlyMap<string, string> | undefined;
}): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  for (const [name, rawValue] of Object.entries(parseAttributeList(source))) {
    values[name] = parseAttributeValue({
      rawValue: decodeHTML(rawValue),
      kind: kinds?.get(name) as "number" | "boolean" | "string" | "object" | undefined,
    });
  }
  if (Object.keys(values).length === 0) throw new MarkupError("Expected name=value pairs.");
  return values;
}

function compileCommand({ doc, command }: { doc: EmailDocument; command: EditLine }): Operation[] {
  switch (command.verb) {
    case "set": {
      const [id, settings] = takeFirstWord(command.rest);
      if (id === ROOT_BLOCK_ID || id === "email") {
        return [{ name: "updateDocumentSettings", globals: readTypedSettings({ source: settings, kinds: GLOBAL_STYLE_KINDS }) } as Operation];
      }
      const block = requireBlock({ doc, id });
      return [
        {
          name: "updateBlockProperties",
          blockId: id,
          properties: readTypedSettings({ source: settings, kinds: PROPERTY_KINDS_BY_BLOCK_TYPE.get(block.type) }),
        } as Operation,
      ];
    }
    case "unset": {
      const [id, names] = takeFirstWord(command.rest);
      const block = requireBlock({ doc, id });
      const namesToRemove = new Set(names.split(/[\s,]+/).filter(Boolean));
      if (namesToRemove.size === 0) throw new MarkupError("Name the properties to remove.");
      const properties = Object.fromEntries(
        Object.entries(block.properties as Record<string, unknown>).filter(([name]) => !namesToRemove.has(name)),
      );
      return [{ name: "replaceBlockProperties", blockId: id, properties } as Operation];
    }
    case "theme":
      return [{ name: "updateDocumentSettings", globals: readTypedSettings({ source: command.rest, kinds: GLOBAL_STYLE_KINDS }) } as Operation];
    case "text": {
      const [id, body] = takeFirstWord(command.rest);
      const block = requireBlock({ doc, id });
      if (block.type !== "text") throw new MarkupError(`${id} is a ${block.type}, not a text block. Use set to change it.`);
      return [{ name: "updateText", blockId: id, text: parseTextBody(body) } as Operation];
    }
    case "insert": {
      const { placement, remainder } = readPlacement({ doc, source: command.rest });
      return buildInsertOperations({ doc, placement, markup: remainder });
    }
    case "replace": {
      const [id, markup] = takeFirstWord(command.rest);
      const block = requireBlock({ doc, id });
      if (block.parentId === null) throw new MarkupError("The email root cannot be replaced; use theme or set email.");
      const index = (requireBlock({ doc, id: block.parentId }).childrenIds as readonly string[]).indexOf(id);
      const remove = { name: "removeBlock", blockId: id } as Operation;
      const afterRemoval = applyOperation(doc, remove);
      if (!afterRemoval.isOk) throw new MarkupError(afterRemoval.errors.map((error) => error.message).join("; "));
      return [
        remove,
        ...buildInsertOperations({
          doc: afterRemoval.doc,
          placement: { parentId: block.parentId, index },
          markup,
        }),
      ];
    }
    case "remove": {
      const [id] = takeFirstWord(command.rest);
      requireBlock({ doc, id });
      return [{ name: "removeBlock", blockId: id, shouldRemoveEmptyAncestors: true } as Operation];
    }
    case "move": {
      const [id, where] = takeFirstWord(command.rest);
      requireBlock({ doc, id });
      const { placement } = readPlacement({ doc, source: where, movingId: id });
      return [{ name: "moveBlock", blockId: id, newParentId: placement.parentId, index: placement.index } as Operation];
    }
  }
}

/*
  Compile a whole script against a document. On success, `operations` is
  the ordered list to dispatch and `doc` the document they produce.
*/
export function compileEditScript({
  doc,
  script,
}: {
  doc: EmailDocument;
  script: string;
}): CompileEditScriptResult {
  let commands: EditLine[];
  try {
    commands = splitEditScript(script);
  } catch (error) {
    return { isOk: false, error: { line: 0, source: "", message: (error as Error).message } };
  }
  if (commands.length === 0) {
    return { isOk: false, error: { line: 0, source: "", message: "The script has no commands." } };
  }
  let currentDoc = doc;
  const operations: Operation[] = [];
  for (const command of commands) {
    const lineSource = `${command.verb} ${command.rest}`.split("\n")[0]!.slice(0, 160);
    try {
      for (const operation of compileCommand({ doc: currentDoc, command })) {
        const result = applyOperation(currentDoc, operation);
        if (!result.isOk) {
          return {
            isOk: false,
            error: {
              line: command.line,
              source: lineSource,
              message: result.errors.map((error) => error.message).join("; "),
            },
          };
        }
        currentDoc = result.doc;
        operations.push(operation);
      }
    } catch (error) {
      return { isOk: false, error: { line: command.line, source: lineSource, message: (error as Error).message } };
    }
  }
  return { isOk: true, operations, doc: currentDoc };
}

/*
  The failure, phrased for the model: which line, what it said, and why.
  Nothing from the script was applied.
*/
export function formatEditScriptError(error: EditScriptError): string {
  const where = error.line > 0 ? `Line ${error.line} (${error.source}): ` : "";
  return `${where}${error.message} Nothing was applied; fix the script and call edit again.`;
}
