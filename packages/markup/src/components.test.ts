import {
  expandComponentInstances,
  getComponentInstance,
  getComponents,
  renderToHTML,
  type EmailDocument,
} from "@flock/email-sdk";
import { describe, expect, test } from "vitest";
import {
  EDIT_GRAMMAR,
  EDIT_GRAMMAR_LEVEL_2,
  buildMarkupLevel2Context,
  compileEditScript,
  compileEditScriptLevel2,
  fromMarkup,
  fromMarkupLevel2,
  getEditGrammar,
  toMarkup,
  toMarkupLevel2,
} from "./index";

/*
  Component instances in markup: a three-card email written out in full,
  and the same email as one component and three instances, built through
  the edit script the way a model would.
*/

function card({ key, name, line, src }: { key: string; name: string; line: string; src: string }): string {
  return `<section id=sec_${key} paddingTop=24 innerBackgroundColor=#fdf6ec>
    <image id=img_${key} src="${src}" alt="${name}" width=560 borderRadius=12 />
    <text id=txt_${key} textAlign=center><h3>${name}</h3><p>${line}</p></text>
    <button id=btn_${key} href="https://example.com/shop/${key}" backgroundColor=#1f6f5c>Shop now</button>
  </section>`;
}

const CARDS = [
  { key: "p001", name: "House blend", line: "Chocolate and toasted nuts.", src: "https://example.com/house.jpg" },
  { key: "p002", name: "Decaf", line: "All of the taste, none of the buzz.", src: "https://example.com/decaf.jpg" },
  { key: "p003", name: "Cold brew", line: "Steeped for 18 hours.", src: "https://example.com/cold.jpg" },
];

const LONGHAND = fromMarkup(`<email paragraphTextColor=#222222>
  <section id=sec_head><text id=txt_head><h1>New this week</h1></text></section>
  ${CARDS.map(card).join("\n  ")}
</email>`);

function run(doc: EmailDocument, script: string): EmailDocument {
  const result = compileEditScript({ doc, script });
  if (!result.isOk) throw new Error(`${result.error.source}: ${result.error.message}`);
  return result.doc;
}

function runError(doc: EmailDocument, script: string): string {
  const result = compileEditScript({ doc, script });
  if (result.isOk) throw new Error("expected the script to fail");
  return result.error.message;
}

function useFor({ key, name, line, src }: (typeof CARDS)[number]): string {
  return `replace sec_${key} <use id=sec_${key} component=cmp_card img_p001.src="${src}" img_p001.alt="${name}" btn_p001.href="https://example.com/shop/${key}"><text ref=txt_p001><h3>${name}</h3><p>${line}</p></text></use>`;
}

const WITH_INSTANCES = run(
  LONGHAND,
  [`component sec_p001 id=cmp_card name="Product card"`, ...CARDS.slice(1).map(useFor)].join("\n"),
);

function expandedValues({ doc, type, name }: { doc: EmailDocument; type: string; name: string }): unknown[] {
  return Object.values(expandComponentInstances(doc))
    .filter((block) => block.type === type)
    .map((block) => (block.properties as Record<string, unknown>)[name]);
}

describe("component instances in markup", () => {
  test("the email built from instances renders exactly like the one written out in full", async () => {
    expect(Object.keys(getComponents(WITH_INSTANCES)!)).toEqual(["cmp_card"]);
    expect(["sec_p001", "sec_p002", "sec_p003"].map((id) => getComponentInstance(WITH_INSTANCES[id])?.componentId)).toEqual([
      "cmp_card",
      "cmp_card",
      "cmp_card",
    ]);
    expect(await renderToHTML(WITH_INSTANCES)).toBe(await renderToHTML(LONGHAND));
  });

  test("shows the base once and each instance as a <use> with only its overrides", () => {
    const view = toMarkup(WITH_INSTANCES);
    expect(view.match(/<component /g)).toHaveLength(1);
    expect(view).toContain(`<component id=cmp_card name="Product card">`);
    expect(view).toContain(`<use id=sec_p001 component=cmp_card />`);
    expect(view).toContain(
      `<use id=sec_p002 component=cmp_card img_p001.src="https://example.com/decaf.jpg" img_p001.alt=Decaf btn_p001.href="https://example.com/shop/p002">`,
    );
    expect(view).toContain(`<text ref=txt_p001><h3>Decaf</h3><p>All of the taste, none of the buzz.</p></text>`);
    expect(view.length).toBeLessThan(toMarkup(LONGHAND).length);
  });

  test.each([true, false])("round-trips through fromMarkup (indented: %s)", (shouldIndent) => {
    expect(fromMarkup(toMarkup(WITH_INSTANCES, { shouldIndent }))).toEqual(WITH_INSTANCES);
  });

  test("a base edit reaches every instance except where one overrides it", () => {
    const edited = run(WITH_INSTANCES, ["set sec_p002/btn_p001 label=Grab", "set cmp_card/btn_p001 label=Buy"].join("\n"));
    expect(expandedValues({ doc: edited, type: "button", name: "label" })).toEqual(["Buy", "Grab", "Buy"]);
    const cleared = run(edited, "unset sec_p002/btn_p001 label");
    expect(expandedValues({ doc: cleared, type: "button", name: "label" })).toEqual(["Buy", "Buy", "Buy"]);
  });

  test("set on an instance takes dotted child overrides and bare section overrides", () => {
    const edited = run(WITH_INSTANCES, "set sec_p003 surface=band img_p001.alt=\"Iced cold brew\"");
    const rootId = getComponents(edited)!.cmp_card!.rootId;
    expect(getComponentInstance(edited.sec_p003)!.overrides).toMatchObject({
      [rootId]: { surface: "band" },
      img_p001: { alt: "Iced cold brew" },
    });
    expect(toMarkup(edited)).toContain(`<use id=sec_p003 component=cmp_card surface=band img_p001.src=`);
  });

  test("text on an instance child overrides the words for that instance only", () => {
    const edited = run(WITH_INSTANCES, "text sec_p003/txt_p001 <h3>Nitro</h3><p>On tap.</p>");
    expect(toMarkup(edited)).toContain(`<text ref=txt_p001><h3>Nitro</h3><p>On tap.</p></text>`);
    expect(toMarkup(edited)).toContain(`<text id=txt_p001 textAlign=center><h3>House blend</h3>`);
  });

  test("insert places a new instance and detach turns one back into ordinary blocks", async () => {
    const placed = run(WITH_INSTANCES, `insert after=sec_p003 <use component=cmp_card btn_p001.label="See all" />`);
    expect(placed.root!.childrenIds).toHaveLength(5);
    const newId = placed.root!.childrenIds[4]!;
    expect(getComponentInstance(placed[newId])!.overrides).toEqual({ btn_p001: { label: "See all" } });

    const detached = run(WITH_INSTANCES, "detach sec_p002");
    expect(getComponentInstance(detached.sec_p002)).toBeUndefined();
    expect(toMarkup(detached)).toMatch(/<section id=sec_p002 paddingTop=24 innerBackgroundColor=#fdf6ec>\n {4}<image id=img_\w{4} src="https:\/\/example.com\/decaf.jpg"/);
    expect(await renderToHTML(detached)).toBe(await renderToHTML(WITH_INSTANCES));
  });

  test("explains what an instance cannot change and where a base block lives", () => {
    expect(runError(WITH_INSTANCES, "set sec_p002/img_p001 width=100")).toContain("cannot override width");
    expect(runError(WITH_INSTANCES, "set sec_p002 paddingTop=8")).toContain("cannot override paddingTop");
    expect(runError(WITH_INSTANCES, "set img_p001 alt=Beans")).toContain(
      "belongs to component cmp_card. Write cmp_card/img_p001 to change the base",
    );
    expect(runError(WITH_INSTANCES, `insert after=sec_p001 <use component=cmp_nope />`)).toContain(
      "No component has the id cmp_nope. Components: cmp_card.",
    );
    expect(runError(WITH_INSTANCES, "insert into=sec_head <use component=cmp_card />")).toContain("is a whole section");
  });

  test("a document without components compiles and reads exactly as before", () => {
    expect(runError(LONGHAND, "set sec_x/txt_y textColor=#000")).toBe("No block has the id sec_x/txt_y.");
    expect(toMarkup(LONGHAND)).not.toContain("<use");
    expect(toMarkup(LONGHAND)).not.toContain("<component");
  });
});

describe("component instances at level 2", () => {
  const { markup, context } = toMarkupLevel2(WITH_INSTANCES);
  const alias = (id: string) => context.aliases.aliasById.get(id) ?? id;

  test("shows the base once with short ids and each instance as <use> with aliased override keys", () => {
    expect(markup.match(/<component /g)).toHaveLength(1);
    expect(markup).toContain(`<use id=${alias("sec_p001")} component=cmp_card />`);
    expect(markup).toContain(`<use id=${alias("sec_p002")} component=cmp_card ${alias("img_p001")}.src=`);
    expect(markup).toContain(`<text ref=${alias("txt_p001")}><h3>Decaf</h3>`);
    expect(markup).not.toContain("img_p001");
    expect(markup.length).toBeLessThan(toMarkupLevel2(LONGHAND).markup.length);
  });

  test("parses back to the same blocks, overrides and rendered email", async () => {
    const back = fromMarkupLevel2({ markup, context });
    expect(Object.keys(back).sort()).toEqual(Object.keys(WITH_INSTANCES).sort());
    for (const id of ["sec_p001", "sec_p002", "sec_p003"]) {
      expect(getComponentInstance(back[id])).toEqual(getComponentInstance(WITH_INSTANCES[id]));
    }
    expect(Object.keys(getComponents(back)!.cmp_card!.blocks).sort()).toEqual(
      Object.keys(getComponents(WITH_INSTANCES)!.cmp_card!.blocks).sort(),
    );
    expect(await renderToHTML(back)).toBe(await renderToHTML(WITH_INSTANCES));
  });

  test.each([
    { label: "override", level2: (a: (id: string) => string) => `set ${a("sec_p002")}/${a("img_p001")} alt="Decaf beans"`, level1: "set sec_p002/img_p001 alt=\"Decaf beans\"" },
    { label: "dotted override", level2: (a: (id: string) => string) => `set ${a("sec_p002")} ${a("btn_p001")}.label=Grab surface=band`, level1: "set sec_p002 btn_p001.label=Grab surface=band" },
    { label: "text override", level2: (a: (id: string) => string) => `text ${a("sec_p003")}/${a("txt_p001")} <h3>Nitro</h3>`, level1: "text sec_p003/txt_p001 <h3>Nitro</h3>" },
    { label: "unset override", level2: (a: (id: string) => string) => `unset ${a("sec_p002")}/${a("img_p001")} alt`, level1: "unset sec_p002/img_p001 alt" },
    { label: "base edit", level2: (a: (id: string) => string) => `set cmp_card/${a("btn_p001")} label=Buy`, level1: "set cmp_card/btn_p001 label=Buy" },
    { label: "detach", level2: (a: (id: string) => string) => `detach ${a("sec_p003")}`, level1: "detach sec_p003" },
    { label: "new instance", level2: (a: (id: string) => string) => `insert after=${a("sec_p003")} <use id=sec_new1 component=cmp_card ${a("btn_p001")}.label="See all" />`, level1: `insert after=sec_p003 <use id=sec_new1 component=cmp_card btn_p001.label="See all" />` },
    { label: "new component", level2: (a: (id: string) => string) => `component ${a("sec_head")} id=cmp_head name=Header`, level1: "component sec_head id=cmp_head name=Header" },
  ])("$label compiles to the same operations as level 1", ({ level2, level1 }) => {
    const fromLevel2 = compileEditScriptLevel2({ doc: WITH_INSTANCES, script: level2(alias), context: buildMarkupLevel2Context(WITH_INSTANCES) });
    const fromLevel1 = compileEditScript({ doc: WITH_INSTANCES, script: level1 });
    if (!fromLevel1.isOk) throw new Error(fromLevel1.error.message);
    expect(fromLevel2.isOk && fromLevel2.operations).toEqual(fromLevel1.operations);
  });
});

describe("the component grammar flag", () => {
  test("off, the grammar is the untouched level 1 and level 2 text", () => {
    expect(getEditGrammar({ level: 1, isComponentInstancesEnabled: false })).toBe(EDIT_GRAMMAR);
    expect(getEditGrammar({ level: 2, isComponentInstancesEnabled: false })).toBe(EDIT_GRAMMAR_LEVEL_2);
  });

  test("on, it appends the component section after the unchanged grammar", () => {
    const level1 = getEditGrammar({ level: 1, isComponentInstancesEnabled: true });
    expect(level1.startsWith(`${EDIT_GRAMMAR}\n\n## Components`)).toBe(true);
    expect(getEditGrammar({ level: 2, isComponentInstancesEnabled: true })).toContain("set s412/i301 src=…");
  });
});
