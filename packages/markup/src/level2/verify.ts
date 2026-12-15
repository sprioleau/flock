import { ROOT_BLOCK_ID, renderToHTML, type Block, type EmailDocument, type Operation } from "@flock/email-sdk";
import { compileEditScript } from "../edit-script";
import { blockToMarkup, formatAttributeValue, serializeTextDoc } from "../markup";
import { buildRenderContexts, resolveRenderedStyles } from "./defaults";
import { getGutterSpacerId, PADDING_NAMES } from "./shorthand";
import { liftTextRunStyle, type TextDocLike } from "./text-runs";
import { compileEditScriptLevel2, fromMarkupLevel2 } from "./translate";
import { blockToMarkupLevel2, toMarkupLevel2, type MarkupLevel2Context } from "./view";

/*
  The level 2 guarantees, checked on one document. Used by the tests over
  every bench fixture and every section template; it returns what failed
  (empty when everything holds) so a test can print the exact case.

  1. Omitted equals effective default: the level 2 view parsed back renders
     to the same HTML as the stored document, keeps every block (same ids,
     types and nesting), and every stored property it did not omit or
     rewrite comes back with the same value.
  2. Same power as level 1: for every block and every attribute the view
     prints, a script written against the view (short id, shorthand, style
     name, handle) compiles to exactly the operations of the level 1 script
     that sets the same stored values. Text bodies, unset, remove, move and
     insert are checked the same way, and a different value for each
     shorthand too.
*/

interface CheckInput {
  doc: EmailDocument;
  context: MarkupLevel2Context;
  failures: string[];
  /*
    The view's line for each block (its opening tag).
  */
  lineByAlias: Map<string, string>;
  renderContexts: ReturnType<typeof buildRenderContexts>;
}

/*
  Blocks a script adds get fresh random ids; number them in order of
  appearance so two compiles can be compared.
*/
function renumberNewIds({ operations, doc }: { operations: readonly Operation[]; doc: EmailDocument }): string {
  const fresh = new Map<string, string>();
  return JSON.stringify(normalize(operations)).replace(/"([a-z]{3}_[a-z0-9]{4,})"/g, (match, id: string) => {
    if (doc[id] !== undefined) return match;
    if (!fresh.has(id)) fresh.set(id, `new${fresh.size + 1}`);
    return `"${fresh.get(id)!}"`;
  });
}

/*
  Key order is not meaning.
*/
function normalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalize);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, entry]) => entry !== undefined)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, entry]) => [key, normalize(entry)]),
  );
}

function expectSameCompile({
  input,
  level2Script,
  level1Script,
  label,
}: {
  input: CheckInput;
  level2Script: string;
  level1Script: string;
  label: string;
}): void {
  const level2 = compileEditScriptLevel2({ doc: input.doc, script: level2Script, context: input.context });
  const level1 = compileEditScript({ doc: input.doc, script: level1Script });
  if (!level1.isOk) {
    /*
      A change level 1 refuses (unsetting a required property) must be
      refused at level 2 too.
    */
    if (level2.isOk) input.failures.push(`${label}: level 1 refuses (${level1.error.message}) but level 2 applied`);
    return;
  }
  if (!level2.isOk) {
    input.failures.push(`${label}: the level 2 script failed: ${level2.error.message} (${level2Script.slice(0, 200)})`);
    return;
  }
  if (
    renumberNewIds({ operations: level2.operations, doc: input.doc }) !==
    renumberNewIds({ operations: level1.operations, doc: input.doc })
  ) {
    input.failures.push(
      `${label}: operations differ\n  level 2: ${JSON.stringify(level2.operations).slice(0, 400)}\n  level 1: ${JSON.stringify(level1.operations).slice(0, 400)}`,
    );
  }
}

/*
  The attributes of a block's tag in a level 2 view line.
*/
function readViewAttributes(line: string): [string, string][] {
  const tagEnd = findTagEnd(line);
  const tag = line.slice(0, tagEnd);
  const attributes: [string, string][] = [];
  for (const match of tag.matchAll(/\s([A-Za-z][\w-]*)(?:=("[^"]*"|'[^']*'|[^\s>]+))?/g)) {
    const raw = match[2];
    attributes.push([match[1]!, raw === undefined ? "" : raw.replace(/^["']|["']$/g, "")]);
  }
  return attributes.slice(1);
}

function findTagEnd(line: string): number {
  let quote: string | null = null;
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index]!;
    if (quote !== null) {
      if (character === quote) quote = null;
    } else if (character === '"' || character === "'") {
      quote = character;
    } else if (character === ">") {
      return index;
    }
  }
  return line.length;
}

function storedSetScript({ block, names }: { block: Block; names: readonly string[] }): string {
  const properties = block.properties as Record<string, unknown>;
  return `set ${block.id}${names.map((name) => ` ${name}=${formatAttributeValue(properties[name])}`).join("")}`;
}

function textBodyLevel1(block: Block): string {
  return serializeTextDoc((block.properties as { text: Parameters<typeof serializeTextDoc>[0] }).text);
}

const TEXT_PSEUDO = new Set(["fontSize", "fontFamily", "bold"]);

function checkBlockAttributes({ input, block, alias }: { input: CheckInput; block: Block; alias: string }): void {
  const { doc, context } = input;
  const firstLine = input.lineByAlias.get(alias) ?? blockToMarkupLevel2(doc, block.id).split("\n")[0]!;
  const attributes = readViewAttributes(firstLine).filter(([name]) => name !== "gutter");
  const renderContext = input.renderContexts.get(block.id);
  const effectivePadding = () => {
    const resolved = renderContext === undefined ? {} : resolveRenderedStyles({ block, context: renderContext });
    return PADDING_NAMES.map((side) => ` ${side}=${String(resolved[side])}`).join("");
  };
  const textLine = () => `text ${block.id} ${textBodyLevel1(block)}`;
  for (const [name, value] of attributes) {
    const label = `${block.id} (${alias}) ${name}=${value}`;
    const level2Script = `set ${alias} ${name}=${formatAttributeValue(value)}`;
    if (name === "pad") {
      expectSameCompile({ input, level2Script, level1Script: `set ${block.id}${effectivePadding()}`, label });
      expectSameCompile({
        input,
        level2Script: `set ${alias} pad="1 2 3 4"`,
        level1Script: `set ${block.id} paddingTop=1 paddingRight=2 paddingBottom=3 paddingLeft=4`,
        label: `${label} (new value)`,
      });
      expectSameCompile({
        input,
        level2Script: `unset ${alias} pad`,
        level1Script: `unset ${block.id} paddingTop paddingRight paddingBottom paddingLeft`,
        label: `${label} (unset)`,
      });
      continue;
    }
    if (name === "bgimg") {
      const names = ["backgroundImageUrl", "backgroundSize", "backgroundPosition", "backgroundRepeat"].filter(
        (backgroundName) => (block.properties as Record<string, unknown>)[backgroundName] !== undefined,
      );
      expectSameCompile({ input, level2Script, level1Script: storedSetScript({ block, names }), label });
      continue;
    }
    if (name === "overlay") {
      expectSameCompile({ input, level2Script, level1Script: storedSetScript({ block, names: ["backgroundOverlay"] }), label });
      expectSameCompile({
        input,
        level2Script: `set ${alias} overlay="#000000 0.4"`,
        level1Script: `set ${block.id} backgroundOverlay='{"color":"#000000","opacity":0.4}'`,
        label: `${label} (new value)`,
      });
      continue;
    }
    if (name === "s") {
      const style = context.stylesByName.get(value);
      if (style === undefined) {
        input.failures.push(`${label}: the view names an undeclared style`);
        continue;
      }
      const styleNames = style.attributes.map(([styleName]) => styleName);
      const plainNames = styleNames.filter(
        (styleName) => styleName !== "pad" && !(block.type === "text" && TEXT_PSEUDO.has(styleName)),
      );
      const hasPad = styleNames.includes("pad");
      const setLine = `set ${block.id}${plainNames.map((plainName) => ` ${plainName}=${formatAttributeValue((block.properties as Record<string, unknown>)[plainName])}`).join("")}${hasPad ? effectivePadding() : ""}`;
      const hasPseudo = block.type === "text" && styleNames.some((styleName) => TEXT_PSEUDO.has(styleName));
      const lines = [...(plainNames.length > 0 || hasPad ? [setLine] : []), ...(hasPseudo ? [textLine()] : [])];
      expectSameCompile({ input, level2Script, level1Script: lines.join("\n"), label });
      continue;
    }
    if (block.type === "text" && TEXT_PSEUDO.has(name)) {
      expectSameCompile({ input, level2Script: `set ${alias} ${name}=${formatAttributeValue(value)}`, level1Script: textLine(), label });
      if (name === "fontSize") {
        const { style } = liftTextRunStyle({
          doc: (block.properties as { text: TextDocLike }).text,
          blockTextColor: (block.properties as { textColor?: string }).textColor,
        });
        const changedBody = textBodyLevel1(block).replaceAll(`fontSize=${style.fontSize}`, "fontSize=41px");
        expectSameCompile({
          input,
          level2Script: `set ${alias} fontSize=41`,
          level1Script: `text ${block.id} ${changedBody}`,
          label: `${label} (new value)`,
        });
      }
      continue;
    }
    if ((block.properties as Record<string, unknown>)[name] === undefined) {
      input.failures.push(`${label}: printed but not stored`);
      continue;
    }
    expectSameCompile({ input, level2Script, level1Script: storedSetScript({ block, names: [name] }), label });
    if (name === "textColor" && block.type === "text") continue;
    expectSameCompile({
      input,
      level2Script: `unset ${alias} ${name}`,
      level1Script: `unset ${block.id} ${name}`,
      label: `${label} (unset)`,
    });
  }
}

async function checkStructure({
  input,
  block,
  alias,
}: {
  input: CheckInput;
  block: Block;
  alias: string;
}): Promise<void> {
  const { doc, context } = input;
  const label = `${block.id} (${alias})`;
  expectSameCompile({ input, level2Script: `remove ${alias}`, level1Script: `remove ${block.id}`, label: `${label} remove` });
  const parent = block.parentId === null ? undefined : doc[block.parentId];
  if (parent !== undefined && parent.id !== ROOT_BLOCK_ID) {
    const parentAlias = context.aliases.aliasById.get(parent.id) ?? parent.id;
    expectSameCompile({
      input,
      level2Script: `move ${alias} into=${parentAlias} at=0`,
      level1Script: `move ${block.id} into=${parent.id} at=0`,
      label: `${label} move`,
    });
  }
  const sibling =
    block.type === "section"
      ? "<section><spacer height=8 /></section>"
      : block.type === "row"
        ? "<row><column><spacer height=8 /></column></row>"
        : block.type === "column"
          ? "<column><spacer height=8 /></column>"
          : "<spacer height=8 />";
  expectSameCompile({
    input,
    level2Script: `insert after=${alias} ${sibling}`,
    level1Script: `insert after=${block.id} ${sibling}`,
    label: `${label} insert`,
  });
  if (block.type === "text") {
    const line = input.lineByAlias.get(alias) ?? "";
    const level2Inner = /^<(?:h[1-3]|p|text)\b[^>]*>([\s\S]*)<\/(?:h[1-3]|p|text)>$/.exec(line);
    const isSingleNode = /^<(h[1-3]|p)\b/.exec(line);
    if (level2Inner !== null) {
      const body = isSingleNode === null ? level2Inner[1]! : `<${isSingleNode[1]}>${level2Inner[1]!}</${isSingleNode[1]}>`;
      expectSameCompile({
        input,
        level2Script: `text ${alias} ${body}`,
        level1Script: `text ${block.id} ${textBodyLevel1(block)}`,
        label: `${label} text`,
      });
    }
  }
  /*
    Replacing a section with its own level 2 markup (which holds every
    block under it) lands on the same rendered email as replacing it with
    its level 1 markup.
  */
  if (block.type === "section") {
    const level2 = compileEditScriptLevel2({
      doc,
      script: `replace ${alias} ${blockToMarkupLevel2(doc, block.id)}`,
      context,
    });
    const level1 = compileEditScript({ doc, script: `replace ${block.id} ${blockToMarkup(doc, block.id)}` });
    if (!level2.isOk || !level1.isOk) {
      input.failures.push(`${label} replace: ${level2.isOk ? "" : level2.error.message} ${level1.isOk ? "" : level1.error.message}`);
    } else if ((await renderToHTML(level2.doc)) !== (await renderToHTML(level1.doc))) {
      input.failures.push(`${label} replace: the emails differ`);
    }
  }
}

async function checkParseBack(input: CheckInput & { markup: string }): Promise<void> {
  const { doc, context, markup, failures } = input;
  let parsed: EmailDocument;
  try {
    parsed = fromMarkupLevel2({ markup, context });
  } catch (error) {
    failures.push(`parse back threw: ${(error as Error).message}`);
    return;
  }
  const storedIds = Object.keys(doc).sort();
  const parsedIds = Object.keys(parsed).sort();
  if (JSON.stringify(storedIds) !== JSON.stringify(parsedIds)) {
    failures.push(`parse back: block ids differ (${storedIds.length} stored, ${parsedIds.length} parsed)`);
    return;
  }
  for (const block of Object.values(doc)) {
    const twin = parsed[block.id]!;
    if (twin.type !== block.type || JSON.stringify(twin.childrenIds) !== JSON.stringify(block.childrenIds)) {
      failures.push(`parse back: ${block.id} changed type or children`);
    }
    if (block.id === ROOT_BLOCK_ID) continue;
    const stored = block.properties as Record<string, unknown>;
    const back = twin.properties as Record<string, unknown>;
    for (const [name, value] of Object.entries(stored)) {
      if (back[name] === undefined) continue;
      const isPadding = (PADDING_NAMES as readonly string[]).includes(name);
      if (!isPadding && JSON.stringify(normalize(back[name])) !== JSON.stringify(normalize(value))) {
        failures.push(`parse back: ${block.id}.${name} was ${JSON.stringify(value)}, came back ${JSON.stringify(back[name])}`);
      }
    }
    for (const name of Object.keys(back)) {
      const isPadding = (PADDING_NAMES as readonly string[]).includes(name);
      if (stored[name] === undefined && !isPadding) failures.push(`parse back: ${block.id}.${name} appeared`);
    }
  }
  const storedHtml = await renderToHTML(doc);
  const parsedHtml = await renderToHTML(parsed);
  if (storedHtml !== parsedHtml) {
    let index = 0;
    while (index < storedHtml.length && storedHtml[index] === parsedHtml[index]) index += 1;
    failures.push(
      `parse back: the rendered email differs at ${index}: stored …${storedHtml.slice(Math.max(0, index - 120), index + 80)}… parsed …${parsedHtml.slice(Math.max(0, index - 120), index + 80)}…`,
    );
  }
}

export async function verifyMarkupLevel2(doc: EmailDocument): Promise<string[]> {
  const { markup, context } = toMarkupLevel2(doc);
  const failures: string[] = [];
  const lineByAlias = new Map<string, string>();
  for (const line of markup.split("\n")) {
    const match = /^<[a-z0-9]+ id=(\S+?)[\s>/]/.exec(line);
    if (match !== null) lineByAlias.set(match[1]!, line);
  }
  const input: CheckInput = { doc, context, failures, lineByAlias, renderContexts: buildRenderContexts(doc) };
  await checkParseBack({ ...input, markup });
  for (const block of Object.values(doc)) {
    if (block.id === ROOT_BLOCK_ID) continue;
    const alias = context.aliases.aliasById.get(block.id) ?? block.id;
    /*
      A gutter's spacer is written inside its column's tag.
    */
    const parent = block.parentId === null ? undefined : doc[block.parentId];
    const isGutterSpacer = parent !== undefined && getGutterSpacerId({ doc, block: parent }) === block.id;
    if (!isGutterSpacer) checkBlockAttributes({ input, block, alias });
    await checkStructure({ input, block, alias });
  }
  expectSameCompile({
    input,
    level2Script: "theme font=Georgia headingColor=#111111",
    level1Script:
      "theme heading1FontFamily=Georgia heading2FontFamily=Georgia heading3FontFamily=Georgia paragraphFontFamily=Georgia buttonFontFamily=Georgia heading1TextColor=#111111 heading2TextColor=#111111 heading3TextColor=#111111",
    label: "theme groups",
  });
  return failures;
}
