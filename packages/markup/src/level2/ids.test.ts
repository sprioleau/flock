import { describe, expect, it } from "vitest";
import { createDemoDocument, parseBlockId, type EmailDocument } from "@flock/email-sdk";
import { compileEditScript } from "../edit-script";
import { buildIdAliases, resolveAliasReference } from "./aliases";
import { translateLevel2Script } from "./translate";
import { buildMarkupLevel2Context, toMarkupLevel2 } from "./view";

/*
  Ids at level 2, as the real-model bench found the model writing them:
  short ids glued to a level 1 prefix (sec_s607), and short-looking ids on
  blocks it inserts (g821), which the level 1 compiler rejects.
*/

const doc = createDemoDocument();
const context = buildMarkupLevel2Context(doc);

function firstOfType(source: EmailDocument, type: string): string {
  const block = Object.values(source).find((candidate) => candidate.type === type);
  if (block === undefined) throw new Error(`No ${type} block.`);
  return block.id;
}

function aliasOf(id: string): string {
  const alias = context.aliases.aliasById.get(id);
  if (alias === undefined) throw new Error(`No alias for ${id}.`);
  return alias;
}

function compileLevel2(script: string, newIdsByWritten?: Map<string, string>) {
  const translated = translateLevel2Script({ doc, script, context, newIdsByWritten });
  expect(translated.problems).toEqual([]);
  return { translated, compiled: compileEditScript({ doc, script: translated.script }) };
}

describe("resolveAliasReference", () => {
  const sectionId = firstOfType(doc, "section");
  const sectionAlias = aliasOf(sectionId);

  it("resolves a short id, a short id behind its level 1 prefix and a stored id", () => {
    expect(resolveAliasReference({ aliases: context.aliases, ref: sectionAlias, doc })).toBe(sectionId);
    expect(resolveAliasReference({ aliases: context.aliases, ref: `sec_${sectionAlias}`, doc })).toBe(sectionId);
    expect(resolveAliasReference({ aliases: context.aliases, ref: sectionId, doc })).toBe(sectionId);
  });

  it("does not resolve a short id behind another type's prefix, or an unknown id", () => {
    expect(resolveAliasReference({ aliases: context.aliases, ref: `img_${sectionAlias}`, doc })).toBeUndefined();
    expect(resolveAliasReference({ aliases: context.aliases, ref: "s000x", doc })).toBeUndefined();
  });
});

describe("level 2 ids the model writes", () => {
  it("accepts a short id glued to its level 1 prefix in an edit line", () => {
    const sectionId = firstOfType(doc, "section");
    const { compiled } = compileLevel2(`set sec_${aliasOf(sectionId)} innerBackgroundColor=#123456`);
    expect(compiled.isOk).toBe(true);
    if (!compiled.isOk) return;
    expect((compiled.doc[sectionId]!.properties as Record<string, unknown>).innerBackgroundColor).toBe("#123456");
  });

  it("rewrites short ids on inserted blocks so the level 1 compiler accepts them", () => {
    const sectionId = firstOfType(doc, "section");
    const script = `insert into=${aliasOf(sectionId)} <spacer id=g821 height=48 /><row id=r821><column id=c821 widthPercent=50><text id=t821><p>Tree Runner</p></text></column><column id=c822 widthPercent=50 gutter=g822 /></row>`;
    const { compiled } = compileLevel2(script);
    expect(compiled.isOk).toBe(true);
    if (!compiled.isOk) return;
    const added = Object.keys(compiled.doc).filter((id) => doc[id] === undefined);
    expect(added.length).toBeGreaterThanOrEqual(5);
    for (const id of added) expect(parseBlockId(id)).not.toBeNull();
  });

  it("lets a later line, and a later call, refer to a block by the id the model gave it", () => {
    const sectionId = firstOfType(doc, "section");
    const newIdsByWritten = new Map<string, string>();
    const { compiled } = compileLevel2(
      `insert into=${aliasOf(sectionId)} <row id=r821><column id=c821><text id=t821><p>One</p></text></column></row>\nset t821 textAlign=center`,
      newIdsByWritten,
    );
    expect(compiled.isOk).toBe(true);
    if (!compiled.isOk) return;
    const textId = newIdsByWritten.get("t821");
    expect(textId).toBeDefined();
    expect((compiled.doc[textId!]!.properties as Record<string, unknown>).textAlign).toBe("center");

    /*
      The next view shows the new block under the very id the model wrote,
      so the next turn can name it either way.
    */
    expect(buildIdAliases(compiled.doc).aliasById.get(textId!)).toBe("t821");
    expect(toMarkupLevel2(compiled.doc).markup).toContain("id=t821");

    const nextContext = buildMarkupLevel2Context(compiled.doc);
    const nextTurn = translateLevel2Script({ doc: compiled.doc, script: "set t821 textAlign=right", context: nextContext });
    const nextCompiled = compileEditScript({ doc: compiled.doc, script: nextTurn.script });
    expect(nextCompiled.isOk).toBe(true);
  });

  it("keeps a level 1 id the model wrote for a new block as it is", () => {
    const sectionId = firstOfType(doc, "section");
    const { translated, compiled } = compileLevel2(`insert into=${aliasOf(sectionId)} <spacer id=spc_ab12 height=8 />`);
    expect(translated.script).toContain("id=spc_ab12");
    expect(compiled.isOk).toBe(true);
  });
});
